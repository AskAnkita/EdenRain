/*
 * <ijewel-try-on> - the product's iJewel 3D model on the product page.
 *
 * Two things, both from the same model link:
 *
 * 1. The 3D tile: the model itself, live in the gallery as one more "photo"
 *    (3rd by default - the wide slot on the desktop grid). It goes into the
 *    desktop grid and into the phone carousel, with its own thumbnail there.
 *    The frame is only built once the tile scrolls into view.
 *
 * 2. "Try it on your hand": a pill that opens the model in a dialog, with the
 *    viewer stripped down to its AR button. By default it sits on the 3D tile;
 *    without one it goes on the Nth photo. The dialog's frame is built on open
 *    and thrown away on close: that is what turns the camera off again.
 *
 * The metal filter (product-metal-media.js) takes photos out and puts them
 * back, and Swiper's loop reorders slides, so everything here is re-placed
 * whenever the gallery changes rather than once. The filter also takes every
 * slide out of the carousel and puts back only its own, so the 3D slide is
 * re-added after it, through Swiper's own addSlide so loop mode keeps count.
 *
 * Merged shape products carry a different design code per variant, so the
 * block prints one model URL per variant and this follows `variant:update`.
 * A variant with no model hides the pill and the tile.
 */
if (!customElements.get('ijewel-try-on')) {
  customElements.define(
    'ijewel-try-on',
    class IjewelTryOn extends HTMLElement {
      // Frame pixels a frame runs past its box's LEFT edge (see fit). Zero:
      // a crop put the ring off centre, so the logo is covered (coverLogo).
      static LOGO_CROP = 0;

      // With the camera on, a disc over the video shows as a white blob and
      // iJewel adds a second logo top left, so a live frame is cropped
      // instead: 72 frame px off the left hides both logos, and the ring's
      // centring no longer matters over a camera picture.
      static LIVE_CROP = 72;

      // iJewel's round logo, measured (mini-viewer 0.6.47): a 40px disc,
      // centre 44px in from the left and 39px up from the bottom, in the 3D
      // view and with the camera on alike, with a soft shadow below it. The
      // cover is bigger and sits a little lower to take the shadow too.
      static LOGO = { x: 44, y: 37, size: 62 };

      // Chromium only. Safari supports `zoom` but applies it twice inside an
      // iframe: the page still lays out at the frame's own width while every
      // element in it is drawn `scale` times larger, so iJewel's stage spills
      // past the frame and the ring lands off to the right. Firefox is
      // untested. navigator.userAgentData exists only in Chromium browsers.
      static ZOOM =
        typeof CSS !== 'undefined' &&
        CSS.supports('zoom', '2') &&
        typeof navigator !== 'undefined' &&
        !!navigator.userAgentData;
      // How long after the pointer reaches iJewel's AR button a tap into the
      // frame still counts as a tap on it (placeSensor).
      static ARM_MS = 2500;

      connectedCallback() {
        this.dialog = this.querySelector('dialog');
        this.stage = this.querySelector('[data-stage]');
        this.empty = this.querySelector('[data-empty]');
        this.cover = this.querySelector('[data-cover]');
        this.pattern = this.querySelector('[data-open]');
        this.thumbTemplate = this.querySelector('template[data-viewer-thumb]');
        this.copies = [];
        this.hits = [];
        this.tiles = { grid: null, slide: null, thumb: null };
        this.urls = new Map();
        this.readMetals();
        const list = this.querySelector('[data-variant-urls]');
        if (list) {
          for (const pair of list.textContent.trim().split(/\s+/)) {
            const cut = pair.indexOf('|');
            if (cut > 0) this.urls.set(pair.slice(0, cut), pair.slice(cut + 1));
          }
        }

        this.onOpen = (event) => {
          // A photo opens the zoom dialog on click; this button must not.
          event.preventDefault();
          event.stopPropagation();
          this.open();
        };
        this.onClose = () => this.dialog.close();
        this.onClosed = () => this.teardown();
        this.onBackdrop = (event) => {
          if (event.target === this.dialog) this.dialog.close();
        };
        this.onVariant = (event) => {
          const variant = event.detail && event.detail.resource;
          if (variant && variant.id && this.urls.size) {
            const url = this.urls.get(String(variant.id));
            this.dataset.url = url || '';
            this.toggleAttribute('data-no-model', !url);
          }
          if (variant) {
            const metal = this.metalOf([variant.title, ...(variant.options || [])].join(' '));
            if (metal) this.setMetal(metal);
          }
          this.schedule();
          // The metal filter re-applies a frame after this event; go after it.
          clearTimeout(this.lateTimer);
          this.lateTimer = setTimeout(() => this.schedule(), 120);
        };

        /*
         * Once iJewel's AR camera is running, the tile has to be iJewel's own:
         * in AR the rail grows a "Flip camera" button right under our pill,
         * and the shifted frame pushes AR's bottom controls out of the tile.
         * A tap inside a cross-origin frame shows up here only as the window
         * losing focus to that frame, so that is the signal. With a mouse we
         * can also tell the tap was on the AR button (the pointer left our
         * layer through the hole); on touch there is no hover, so any tap
         * into the tile hands it over.
         */
        this.fineHover = window.matchMedia('(hover: hover) and (pointer: fine)');
        this.onBlur = () => setTimeout(() => this.handOver(), 0);
        window.addEventListener('blur', this.onBlur);

        this.pattern?.addEventListener('click', this.onOpen);
        this.querySelector('[data-close]')?.addEventListener('click', this.onClose);
        this.dialog?.addEventListener('close', this.onClosed);
        this.dialog?.addEventListener('click', this.onBackdrop);
        document.addEventListener('variant:update', this.onVariant);

        if (this.dataset.placement === 'gallery') this.watchGallery();
      }

      disconnectedCallback() {
        document.removeEventListener('variant:update', this.onVariant);
        window.removeEventListener('blur', this.onBlur);
        if (this.onPagePointer) document.removeEventListener('pointermove', this.onPagePointer);
        clearTimeout(this.lateTimer);
        clearInterval(this.focusTimer);
        this.observer?.disconnect();
        this.seen?.disconnect();
        this.resized?.disconnect();
        this.stageResized?.disconnect();
        this.copies.forEach((copy) => copy.remove());
        this.hits.forEach((hit) => hit?.remove());
        this.copies = [];
        this.hits = [];
        Object.values(this.tiles).forEach((tile) => {
          this.dropTrigger(tile);
          tile?.remove();
        });
        this.teardown();
      }

      gallery() {
        const section = this.closest('.shopify-section') || document;
        return section.querySelector('media-gallery');
      }

      // The frame took focus: if that was the AR tap, give the tile to iJewel.
      handOver() {
        const frame = document.activeElement;
        if (!frame || frame.tagName !== 'IFRAME') return;
        const touched = [this.tiles.grid, this.tiles.slide].find((tile) => tile && frame.parentElement === tile);
        // Camera on, and the tap went to iJewel's AR (off) switch: it is back
        // to the 3D view, so the "Try on" words and the 3D ring come back.
        if (touched?.live && !touched.trigger && this.fineHover.matches) {
          if (!(this.armed && performance.now() - this.armed < IjewelTryOn.ARM_MS)) return;
          this.armed = 0;
          // Focus comes on the press; moving the ring back over the button
          // now would catch the release, and iJewel acts only on the click.
          if (touched.revealing) return;
          touched.revealing = setTimeout(() => {
            touched.revealing = 0;
            if (!touched.live || !touched.isConnected) return;
            touched.live = false;
            touched.hintDone = false;
            this.schedule();
          }, 700);
          return;
        }
        // With a mouse the sensor tells an AR tap from a turn of the ring, so the
        // words stay on through turns; on touch any tap may be the AR one.
        const onAr = !this.fineHover.matches || (this.armed && performance.now() - this.armed < IjewelTryOn.ARM_MS);
        if (touched && onAr && (touched.hintEl || touched.arLabelEl)) {
          touched.hintDone = true;
          touched.hintEl?.remove();
          touched.arLabelEl?.remove();
        }
        // The trigger frame can only be reached through the pill: always the AR tap.
        const owner = [this.tiles.grid, this.tiles.slide].find((tile) => tile?.trigger?.frame === frame);
        if (owner) {
          /*
           * The frame takes focus on the press, but iJewel's button only acts
           * on the click, when the press is let go. Growing the frame to the
           * full tile at once moves the button out from under the pointer, so
           * the release lands on the ring and the camera never starts. Wait
           * for the click to finish first.
           */
          if (!owner.live && !owner.revealing) {
            const trigger = owner.trigger;
            owner.revealing = setTimeout(() => {
              owner.revealing = 0;
              if (owner.trigger !== trigger || owner.live) return;
              owner.live = true;
              this.revealTrigger(owner);
              this.schedule();
            }, 700);
          }
          return;
        }
        const i = [this.tiles.grid, this.tiles.slide].findIndex((tile) => tile && frame.parentElement === tile);
        const tile = i < 0 ? null : [this.tiles.grid, this.tiles.slide][i];
        // Over iJewel's own AR button only a mouse can tell the AR tap from a
        // drag on the ring (see placeSensor); a touch there stays iJewel's.
        const sensing = Boolean(tile?.sensorEl?.isConnected);
        if (!tile || tile.live || !(this.hits[i]?.isConnected || sensing)) return;
        if (sensing && !this.hits[i]?.isConnected && !this.fineHover.matches) return;
        if (this.fineHover.matches && !(this.armed && performance.now() - this.armed < IjewelTryOn.ARM_MS)) return;
        this.armed = 0;
        // Same as above: let the click on iJewel's button finish before the frame moves.
        if (tile.revealing) return;
        tile.revealing = setTimeout(() => {
          tile.revealing = 0;
          if (tile.live || !tile.isConnected) return;
          tile.live = true;
          this.schedule();
        }, 700);
      }

      ours(node) {
        return (
          this.copies.includes(node) ||
          this.hits.includes(node) ||
          Object.values(this.tiles).includes(node) ||
          Boolean(node.closest && node.closest('[data-ijewel-tile]'))
        );
      }

      watchGallery() {
        const gallery = this.gallery();
        if (!gallery) {
          // No gallery on this layout: fall back to showing it where it sits.
          this.dataset.placement = 'details';
          this.classList.replace('ijewel-try-on--gallery', 'ijewel-try-on--details');
          return;
        }
        this.observer = new MutationObserver((records) => {
          // Our own moves are mutations too; ignore the ones that only touch our nodes.
          const foreign = records.some((r) => {
            if (r.type === 'attributes') return !this.ours(r.target);
            return ![...r.addedNodes, ...r.removedNodes].every((n) => this.ours(n));
          });
          if (foreign) this.schedule();
        });
        this.observer.observe(gallery, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
        this.schedule();
        // The metal filter's first pass runs on DOMContentLoaded; follow it.
        if (document.readyState !== 'complete') window.addEventListener('load', () => this.schedule(), { once: true });
      }

      schedule() {
        if (this.dataset.placement !== 'gallery' || this.pending) return;
        this.pending = requestAnimationFrame(() => {
          this.pending = null;
          this.place();
        });
      }

      // The Nth photo still in the gallery, in the order the shopper sees them.
      target(items) {
        const shown = items.filter(
          (el) => !el.hidden && !el.classList.contains('swiper-slide-duplicate') && !this.ours(el)
        );
        if (!shown.length) return null;
        const at = Math.max(1, parseInt(this.dataset.mediaPosition, 10) || 2);
        return shown[Math.min(at, shown.length) - 1];
      }

      // Carousel slides in their real order (loop mode moves them around the DOM).
      static realSlides(wrapper) {
        return Array.from(wrapper.children)
          .filter((el) => el.classList.contains('swiper-slide') && !el.classList.contains('swiper-slide-duplicate'))
          .sort((a, b) => (+a.dataset.swiperSlideIndex || 0) - (+b.dataset.swiperSlideIndex || 0));
      }

      place() {
        const gallery = this.gallery();
        if (!gallery) return;
        const hide = this.hasAttribute('data-no-model') && !window.Shopify?.designMode;
        const url = this.dataset.url || '';
        const viewer = this.hasAttribute('data-viewer') && Boolean(url) && !hide;
        // A model with Try On switched off in iJewel has no AR button: no pill.
        const noTryOn = Boolean(url) && IjewelTryOn.tryOn(url, () => this.schedule()) === false;

        const grid = gallery.querySelector('.media-gallery__grid');
        const main = gallery.querySelector('.swiper-main');
        const wrapper = main?.querySelector(':scope > .swiper-wrapper');
        const thumbs = gallery.querySelector('.swiper.swiper-controls__thumbnails');
        const thumbsWrapper = thumbs?.querySelector(':scope > .swiper-wrapper');

        this.placeGridTile(grid, viewer);
        this.placeSlide('slide', main, wrapper, viewer, () => this.makeTile('swiper-slide ijewel-try-on__tile--slide'));
        this.placeSlide('thumb', thumbs, thumbsWrapper, viewer && Boolean(wrapper), () => this.makeThumb());
        if (viewer) this.refreshTiles(url);

        // The pill: on the 3D tile when there is one, otherwise on the Nth photo.
        const onViewer = viewer && this.hasAttribute('data-pill-on-viewer');
        const slides = wrapper ? IjewelTryOn.realSlides(wrapper) : [];
        const targets = onViewer
          ? [this.tiles.grid?.isConnected ? this.tiles.grid : null, this.tiles.slide?.isConnected ? this.tiles.slide : null]
          : [grid ? this.target(Array.from(grid.children)) : null, slides.length ? this.target(slides) : null];

        // On the 3D view without the cover, iJewel's own AR button is the control: no pill.
        const ownAr = onViewer && !this.hasAttribute('data-cover-ar');
        targets.forEach((host, i) => {
          let copy = this.copies[i];
          if (!host || hide || noTryOn || host.live || ownAr) {
            copy?.remove();
            return;
          }
          if (!copy) {
            copy = this.pattern.cloneNode(true);
            copy.classList.add('ijewel-try-on__pill');
            copy.style.cssText = this.getAttribute('style') || '';
            copy.addEventListener('click', this.onOpen);
            this.copies[i] = copy;
          }
          if (copy.parentElement !== host) host.appendChild(copy);
        });

        // The words over or under iJewel's AR button; with neither set there
        // is nothing to show or hide, so no catcher over the button either.
        this.arHintOn = ownAr && !hide && !noTryOn && Boolean(this.dataset.arLabel || this.dataset.arHint);
        // The catcher over the AR button also tells camera-on from 3D, which
        // swaps the logo disc for a crop (coverLogo), so it runs with no words too.
        this.arSenseOn = ownAr && !hide && !noTryOn;
        this.fitTiles(onViewer && this.hasAttribute('data-cover-ar'));
      }

      /*
       * The try-on pill in place of iJewel's own AR button.
       *
       * Nothing on our page can press a button inside iJewel's frame, so the
       * pill cannot start the camera by itself. What it can do is sit exactly
       * on top of their AR button: the frame is sized and shifted so that the
       * button lands under the pill's hand icon, the pill hides it, and a tap
       * on the hand falls through a hole to the button beneath. The words open
       * the try-on window, so no tap is wasted. The icon sits at the pill's
       * right end here (CSS): their button is 40px in from the frame's right
       * edge and the frame stays centred on the tile, so the further right the
       * target, the wider the frame and the bigger the ring.
       *
       * The numbers are iJewel's layout (mini-viewer 0.6.46), measured: below
       * 768px wide their button rail sits top right, the AR button's centre
       * 40px in from the right and 84px down, the rail around it 37 x 43.
       * At 768px and up the rail jumps to mid-height, so the frame is kept
       * under that width and scaled up to fill wide tiles instead.
       */
      fitTiles(cover) {
        const AR_RIGHT = 40;
        const AR_TOP = 84;
        const AR_RADIUS = 14;
        const RAIL_HEIGHT = 43;
        const MAX_INNER = 760;

        [this.tiles.grid, this.tiles.slide].forEach((tile, i) => {
          const frame = tile?.querySelector(':scope > iframe');
          const pill = this.copies[i];
          let hit = this.hits[i];
          const fits = cover && tile?.isConnected && frame && pill && pill.parentElement === tile && tile.clientWidth > 0;
          if (!fits) {
            if (tile && !(tile.live && tile.trigger?.revealed)) this.dropTrigger(tile);
            if (frame) {
              IjewelTryOn.fitFrame(frame, tile);
            }
            if (tile?.trigger?.revealed) IjewelTryOn.fitFrame(tile.trigger.frame, tile);
            this.placeHint(tile);
            this.placeSensor(tile);
            if (pill) {
              pill.style.minHeight = '';
              pill.classList.remove('ijewel-try-on__pill--over-ar');
            }
            hit?.remove();
            return;
          }

          if (!this.resized && 'ResizeObserver' in window) {
            this.resized = new ResizeObserver(() => this.schedule());
          }
          if (this.resized && !tile.watched) {
            this.resized.observe(tile);
            tile.watched = true;
          }

          const tw = tile.clientWidth;
          const th = tile.clientHeight;
          pill.classList.add('ijewel-try-on__pill--over-ar');

          // First pass for the scale, then grow the pill to hide the whole rail.
          const icon = pill.querySelector('.ijewel-try-on__icon') || pill;
          const box = tile.getBoundingClientRect();
          const first = icon.getBoundingClientRect();
          const cx = first.left - box.left + first.width / 2;
          const scale = Math.max(1, (2 * cx - tw) / (MAX_INNER - 2 * AR_RIGHT));
          pill.style.minHeight = `${Math.ceil(RAIL_HEIGHT * scale) + 2}px`;

          const rect = pill.getBoundingClientRect();
          const mark = icon.getBoundingClientRect();
          const px = rect.left - box.left;
          const py = rect.top - box.top;
          const cy = mark.top - box.top + mark.height / 2;

          // Centre the ring in the tile and put the AR button on (cx, cy).
          const innerW = (2 * cx - tw) / scale + 2 * AR_RIGHT;
          const innerH = (th - 2 * cy) / scale + 2 * AR_TOP;
          const left = tw / 2 - (innerW * scale) / 2;
          const top = cy - AR_TOP * scale;
          IjewelTryOn.place(frame, left, top, innerW, innerH, scale);

          // The pill only paints; this transparent twin takes the taps, with a
          // hole cut where the AR button sits so those taps reach the frame.
          if (!hit) {
            hit = document.createElement('button');
            hit.type = 'button';
            hit.className = 'ijewel-try-on__hit';
            hit.setAttribute('aria-label', pill.textContent.trim() || 'Try it on your hand');
            hit.addEventListener('click', this.onOpen);
            // Leaving our layer through the hole = heading for the AR button.
            hit.addEventListener('pointerleave', (event) => {
              const box = hit.getBoundingClientRect();
              const hole = hit.hole || { x: 0, y: 0, r: 0 };
              const near = Math.hypot(event.clientX - box.left - hole.x, event.clientY - box.top - hole.y) <= hole.r + 8;
              this.armed = near ? performance.now() : 0;
              // Already focused from an earlier drag, the frame would not take
              // focus again on the AR tap; let go of it so the tap is seen.
              const frame = document.activeElement;
              if (near && frame && frame.tagName === 'IFRAME' && frame.parentElement === hit.parentElement) frame.blur();
            });
            this.hits[i] = hit;
          }
          const r = AR_RADIUS * scale;
          const hx = cx - px;
          const hy = cy - py;
          hit.hole = { x: hx, y: hy, r };
          Object.assign(hit.style, {
            left: `${px}px`,
            top: `${py}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            clipPath: `path(evenodd, 'M0 0H${rect.width}V${rect.height}H0Z M${hx - r} ${hy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z')`,
          });
          if (hit.parentElement !== tile) tile.appendChild(hit);
          this.fitTrigger(tile, rect, px, py, innerW, AR_RIGHT, AR_TOP);
        });
      }

      /*
       * The whole pill starts the camera. Only iJewel's 24px AR button can,
       * and a visible frame cannot be stretched without stretching the ring,
       * so a second, invisible copy of the viewer sits in a box the size of
       * the pill, scaled unevenly so that its AR button fills the box: every
       * tap on the pill lands on that button. The frame is reachable only
       * there, so its taking focus (handOver) means the camera is starting,
       * and it is then shown at full size with the camera running in it.
       * Until its model has loaded the box lets taps through to the hand
       * hole and the words underneath, as before.
       */
      fitTrigger(tile, rect, px, py, innerW, arRight, arTop) {
        const src = tile.dataset.src;
        if (!src) return;
        let trigger = tile.trigger;
        if (trigger && trigger.src !== src) {
          this.dropTrigger(tile);
          trigger = null;
        }
        if (!trigger) {
          const box = document.createElement('div');
          box.className = 'ijewel-try-on__trigger';
          const frame = document.createElement('iframe');
          frame.className = 'ijewel-try-on__trigger-frame';
          frame.title = this.copies[0]?.textContent.trim() || 'Try it on your hand';
          frame.setAttribute('allow', 'camera; autoplay; fullscreen; xr-spatial-tracking; web-share');
          frame.setAttribute('allowfullscreen', '');
          frame.setAttribute('tabindex', '-1');
          frame.src = src;
          box.appendChild(frame);
          trigger = tile.trigger = { box, frame, src, ready: false, revealed: false };
          trigger.onMessage = (event) => {
            if (event.source !== frame.contentWindow) return;
            const data = event.data;
            if (data && data.source === 'ijewel' && data.event === 'model:loaded') {
              trigger.ready = true;
              box.setAttribute('data-ready', '');
            }
          };
          window.addEventListener('message', trigger.onMessage);
        }
        if (trigger.revealed) return;
        const innerH = Math.max(tile.clientHeight, 2 * arTop);
        const sx = rect.width / 22;
        const sy = rect.height / 22;
        Object.assign(trigger.box.style, {
          left: `${px}px`,
          top: `${py}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        });
        Object.assign(trigger.frame.style, {
          width: `${innerW}px`,
          height: `${innerH}px`,
          transform: `matrix(${sx}, 0, 0, ${sy}, ${rect.width / 2 - sx * (innerW - arRight)}, ${rect.height / 2 - sy * arTop})`,
        });
        if (trigger.box.parentElement !== tile) tile.appendChild(trigger.box);
      }

      revealTrigger(tile) {
        const trigger = tile.trigger;
        if (!trigger) return;
        trigger.revealed = true;
        trigger.box.removeAttribute('style');
        trigger.box.setAttribute('data-live', '');
        IjewelTryOn.fitFrame(trigger.frame, tile);
      }

      /*
       * One layout for the 3D view and the camera alike, so nothing has to
       * tell the two apart. iJewel's round logo sits in the viewer's
       * bottom-left corner, and with the camera on a second one appears top
       * left, while its zoom buttons come in at the bottom RIGHT. So the frame
       * runs LOGO_CROP of its own pixels past the box's left edge only: both
       * logos fall outside the hidden overflow and the right-hand controls
       * (AR, Flip Camera, zoom) stay whole. The frame ends at the box's right
       * and bottom edges.
       *
       * iJewel also moves its button rail from the top right to mid-height
       * once its frame is 768px wide or more, so a wider box gets a 760px
       * frame scaled up to fill it; the AR button is then 40px in from the
       * right and 84px down, times `scale`.
       */
      static fit(box) {
        const MAX_INNER = 760;
        const crop = box?.live ? IjewelTryOn.LIVE_CROP : IjewelTryOn.LOGO_CROP;
        const w = box?.clientWidth || 0;
        const h = box?.clientHeight || 0;
        const innerW = Math.min(MAX_INNER, w + crop);
        const scale = w ? w / (innerW - crop) : 1;
        return { w, h, crop, innerW, scale, innerH: h / scale };
      }

      static fitFrame(frame, box) {
        const fit = IjewelTryOn.fit(box);
        if (!fit.w || !fit.h) return;
        IjewelTryOn.place(frame, -fit.crop * fit.scale, 0, fit.innerW, fit.innerH, fit.scale);
        IjewelTryOn.coverLogo(box, fit);
      }

      /*
       * The user's call (2026-12-12): cropping the logo off the left pushed
       * the ring ~44px left of the tile's centre, so the frame now fills its
       * box and a disc in iJewel's own backdrop colour sits over the logo
       * instead. It takes no pointer events, so a drag that starts on it
       * still turns the ring. Zoom is off in the viewer, so the ring never
       * reaches that corner.
       */
      static coverLogo(box, fit) {
        let disc = box.logoCoverEl;
        if (!disc) {
          disc = document.createElement('span');
          disc.className = 'ijewel-try-on__logo-cover';
          disc.setAttribute('aria-hidden', 'true');
          box.logoCoverEl = disc;
        }
        if (disc.parentElement !== box) box.appendChild(disc);
        // Camera on: the crop hides the logos, and a disc would sit on the video.
        disc.hidden = Boolean(box.live);
        if (box.live) return;
        const { x, y, size } = IjewelTryOn.LOGO;
        const s = fit.scale;
        Object.assign(disc.style, {
          width: `${size * s}px`,
          height: `${size * s}px`,
          left: `${(x - fit.crop - size / 2) * s}px`,
          bottom: `${(y - size / 2) * s}px`,
        });
      }

      /*
       * Sizes the frame at innerW x innerH of its own pixels, enlarged by
       * `scale`, its top-left corner at (left, top) of the tile. CSS zoom, not
       * transform: a transform stretches the frame's finished picture, so
       * iJewel's canvas, drawn for a 760px frame, was blown up ~1.5x and went
       * soft on 1x screens (most Windows desktops). Under zoom the browser
       * raises the frame's devicePixelRatio instead, the viewer renders at
       * full size, and its layout width (and so its button rail) is
       * unchanged. Zoom multiplies the element's own left/top too, hence the
       * division. Transform stays as the fallback where zoom is missing.
       */
      static place(frame, left, top, innerW, innerH, scale) {
        const zoom = scale !== 1 && IjewelTryOn.ZOOM;
        Object.assign(frame.style, {
          inset: 'auto',
          left: `${zoom ? left / scale : left}px`,
          top: `${zoom ? top / scale : top}px`,
          width: `${innerW}px`,
          height: `${innerH}px`,
          zoom: zoom ? String(scale) : '',
          transform: scale === 1 || zoom ? '' : `scale(${scale})`,
          transformOrigin: '0 0',
        });
      }

      /*
       * iJewel's AR button is a bare "AR" mark that most shoppers will not
       * read as "try it on". A plain caption sits just UNDER it (never over
       * it, so the button stays iJewel's own and takes the tap), its arrow
       * pointing up at it. Not to the left: on hover iJewel shows its own
       * "Start AR" tooltip there. The caption takes no taps itself. Where the
       * button is: fit's layout, centre 40px in from the right
       * and 84px down, in a ~44px white disc, scaled.
       *
       * A tap inside the frame (the AR button, or a drag on the ring) is seen
       * only as the frame taking focus; the caption goes then for good, since
       * once the camera runs iJewel puts Flip Camera where AR was. A new model
       * (variant change) reloads the frame and brings it back.
       */
      placeHint(tile) {
        if (!tile) return;
        let hint = tile.hintEl;
        const frame = tile.querySelector(':scope > iframe');
        const text = this.dataset.arHint || '';
        const ready = this.arHintOn && frame && !tile.live && !tile.hintDone && tile.isConnected && tile.clientWidth > 0;
        this.placeArLabel(tile, ready);
        const show = ready && text;
        if (!show) {
          hint?.remove();
          return;
        }
        if (!hint) {
          hint = document.createElement('span');
          hint.className = 'ijewel-try-on__ar-hint';
          hint.setAttribute('aria-hidden', 'true');
          const words = document.createElement('span');
          const arrow = document.createElement('span');
          arrow.className = 'ijewel-try-on__ar-hint-arrow';
          arrow.textContent = '\u2191';
          hint.append(words, arrow);
          tile.hintEl = hint;
        }
        const words = hint.firstElementChild;
        if (words.textContent !== text) words.textContent = text;
        if (hint.parentElement !== tile) tile.appendChild(hint);
        const s = IjewelTryOn.fit(tile).scale;
        hint.style.top = `${(84 + 26) * s}px`;
        // Put the arrow's centre straight under the button's centre.
        hint.style.right = '0px';
        const box = hint.getBoundingClientRect();
        const mark = hint.lastElementChild.getBoundingClientRect();
        const dx = box.right - (mark.left + mark.width / 2);
        hint.style.right = `${Math.max(0, 40 * s - dx)}px`;
      }

      /*
       * Our words over iJewel's AR button ("Try on" in place of [AR], which
       * shoppers do not read as "see it on your hand"). The button lives in
       * the cross-origin frame, so it cannot be renamed; this disc is laid
       * exactly over it and takes no pointer events, so a tap on the words
       * lands on iJewel's button underneath and starts the camera. Same
       * geometry as placeHint: centre 40px in from the right, 84px down, a
       * ~44px disc, all scaled with the frame. It goes with the caption once
       * the frame takes focus, since the camera then puts Flip Camera there.
       */
      placeArLabel(tile, ready) {
        const text = this.dataset.arLabel || '';
        let label = tile.arLabelEl;
        if (!ready || !text) {
          label?.remove();
          return;
        }
        if (!label) {
          label = document.createElement('span');
          label.className = 'ijewel-try-on__ar-label';
          label.setAttribute('aria-hidden', 'true');
          tile.arLabelEl = label;
        }
        if (label.textContent !== text) label.textContent = text;
        if (label.parentElement !== tile) tile.appendChild(label);
        const s = IjewelTryOn.fit(tile).scale;
        const size = 48 * s;
        label.style.width = `${size}px`;
        label.style.height = `${size}px`;
        label.style.top = `${84 * s - size / 2}px`;
        label.style.right = `${40 * s - size / 2}px`;
        label.style.fontSize = `${10.5 * s}px`;
      }

      /*
       * Telling a tap on iJewel's AR button from any other tap in the frame
       * (a turn of the ring, zoom, Flip Camera). The frame is cross-origin,
       * so the page never sees the pointer inside it; this clear disc sits
       * exactly over the AR button and catches the pointer ARRIVING there.
       * On that first event it arms and stops taking pointer events at
       * once, so the next move and the tap go straight through to iJewel's
       * button. The frame then taking focus within ARM_MS is the AR tap. The
       * disc listens again after ARM_MS, or as soon as the pointer is back
       * on the page (which also drops the arm). A ring round the button
       * was tried first and missed fast moves, which jump right over it.
       *
       * The button, in fit's layout, is centre 40px in from the right: 84px
       * down in the 3D view (a ~44px disc), and 121px down with the camera
       * on (~30px; Flip Camera then takes its old place). All scaled.
       * Mouse only: on touch there is no hover to catch.
       */
      placeSensor(tile) {
        if (!tile) return;
        let sensor = tile.sensorEl;
        const frame = tile.querySelector(':scope > iframe');
        const show =
          this.arSenseOn &&
          this.fineHover.matches &&
          frame &&
          // An AR tap seen but the camera not confirmed on: no guessing.
          (tile.live || !tile.hintDone) &&
          tile.isConnected &&
          tile.clientWidth > 0;
        if (!show) {
          sensor?.remove();
          return;
        }
        if (!sensor) {
          sensor = document.createElement('span');
          sensor.className = 'ijewel-try-on__ar-sensor';
          sensor.setAttribute('aria-hidden', 'true');
          const arm = (event) => {
            /*
             * Taking events again, the disc is hit-tested at the last spot
             * the PAGE saw the pointer, which is stale once it moved on
             * inside the frame: Chrome then sends an enter at exactly the
             * old arming spot. Only a real move (or a press) counts.
             */
            const at = `${event.clientX},${event.clientY}`;
            if (event.type !== 'pointerdown' && at === sensor.at) return;
            sensor.at = at;
            sensor.style.pointerEvents = 'none';
            // The pointer may wander off inside the frame, where the page
            // never hears of it: listen again once the arm has run out.
            clearTimeout(sensor.rearm);
            sensor.rearm = setTimeout(() => {
              sensor.style.pointerEvents = '';
              this.armed = 0;
            }, IjewelTryOn.ARM_MS);
            this.armed = performance.now();
            // Already focused (a drag, or the camera running), the frame
            // would not take focus again on the tap: let go of it first.
            const live = tile.querySelector(':scope > iframe');
            // frame.blur() does nothing in Safari, so focus is taken back to the tile.
            if (live && document.activeElement === live) {
              live.blur();
              if (!tile.hasAttribute('tabindex')) tile.setAttribute('tabindex', '-1');
              if (document.activeElement === live) tile.focus({ preventScroll: true });
            }
            this.watchFocus(live);
          };
          sensor.addEventListener('pointerenter', arm);
          sensor.addEventListener('pointermove', arm);
          sensor.addEventListener('pointerdown', arm);
          tile.sensorEl = sensor;
        }
        if (!this.onPagePointer) {
          this.onPagePointer = (event) => {
            if (event.pointerType !== 'mouse') return;
            [this.tiles.grid, this.tiles.slide].forEach((t) => {
              const sn = t?.sensorEl;
              if (!sn || event.target === sn || sn.style.pointerEvents !== 'none') return;
              sn.style.pointerEvents = '';
              this.armed = 0;
            });
          };
          document.addEventListener('pointermove', this.onPagePointer, { passive: true });
        }
        if (sensor.parentElement !== tile) tile.appendChild(sensor);
        const s = IjewelTryOn.fit(tile).scale;
        const live = Boolean(tile.live);
        const size = (live ? 30 : 44) * s;
        // The button just moved (camera on or off): the pointer that tapped
        // it is not over its new place, so the disc listens again.
        if (sensor.live !== live) {
          sensor.live = live;
          sensor.style.pointerEvents = '';
        }
        Object.assign(sensor.style, {
          right: `${40 * s - size / 2}px`,
          top: `${(live ? 121 : 84) * s - size / 2}px`,
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: '50%',
          clipPath: '',
        });
      }

      // While armed, notice the frame taking focus even with no window blur.
      watchFocus(frame) {
        clearInterval(this.focusTimer);
        if (!frame) return;
        const until = performance.now() + IjewelTryOn.ARM_MS;
        // Only the frame TAKING focus counts: one still focused was not tapped.
        let was = document.activeElement === frame;
        this.focusTimer = setInterval(() => {
          if (!this.armed || performance.now() > until || !frame.isConnected) {
            clearInterval(this.focusTimer);
            return;
          }
          const now = document.activeElement === frame;
          const took = now && !was;
          was = now;
          if (took) {
            clearInterval(this.focusTimer);
            this.handOver();
          }
        }, 120);
      }

      dropTrigger(tile) {
        const trigger = tile?.trigger;
        // No trigger: a pending reveal is the tile's own frame going live
        // (handOver), which fitTiles' pass through here must not cancel.
        if (!trigger) return;
        if (tile.revealing) {
          clearTimeout(tile.revealing);
          tile.revealing = 0;
        }
        window.removeEventListener('message', trigger.onMessage);
        trigger.box.remove();
        tile.trigger = null;
      }

      /* ------------------------------------------------------- the 3D tile */

      makeTile(className) {
        const tile = document.createElement('div');
        tile.className = `ijewel-try-on__tile ${className}`;
        tile.setAttribute('data-ijewel-tile', '');
        tile.style.cssText = this.getAttribute('style') || '';
        if (this.cover) {
          const cover = this.cover.cloneNode(true);
          cover.removeAttribute('data-cover');
          cover.hidden = false;
          tile.appendChild(cover);
          tile.coverEl = cover;
        }
        const metals = this.makeMetalSwatches();
        if (metals) tile.appendChild(metals);
        if (!this.seen && 'IntersectionObserver' in window) {
          this.seen = new IntersectionObserver(
            (entries) => {
              entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                entry.target.seenOnce = true;
                this.refreshTiles(this.dataset.url || '');
                this.schedule();
              });
            },
            { rootMargin: '200px' }
          );
        }
        if (this.seen) this.seen.observe(tile);
        else tile.seenOnce = true;
        return tile;
      }

      /* ------------------------------------------------------- metal swatches */

      /*
       * iJewel's own Material Configurator swatches slide away on the first
       * drag of the ring, and the button that brings them back sits right
       * at the bottom, beside iJewel's logo. So the swatches are ours, in
       * the page, and always on show. A pick reaches the model through the
       * viewer's URL hash (#?Metal 01=<material id>): iJewel listens for
       * hashchange and swaps the material, and a hash-only change of an
       * iframe's src does not reload it, so the ring keeps its angle.
       * The metal chosen in the product options follows into the model too.
       */
      readMetals() {
        this.metals = [];
        this.metal = '';
        this.metalAxis = this.dataset.metalAxis || '';
        const json = this.querySelector('script[data-metals]');
        if (!json || !this.metalAxis) return;
        try {
          this.metals = JSON.parse(json.textContent).filter((metal) => metal.key && metal.id);
        } catch (error) {
          this.metals = [];
        }
        // The model opens in its first metal, so that one shows as picked until told otherwise.
        this.metal = this.metalOf(this.dataset.metalCurrent || '') || this.metals[0]?.key || '';
      }

      // "14k Rose Gold" -> rose; silver and platinum show as the white metal.
      metalOf(text) {
        const value = String(text || '').toLowerCase();
        let key = '';
        if (/rose/.test(value)) key = 'rose';
        else if (/yellow/.test(value)) key = 'yellow';
        else if (/white|silver|platinum/.test(value)) key = 'white';
        return this.metals.some((metal) => metal.key === key) ? key : '';
      }

      metalHash() {
        const metal = this.metals.find((item) => item.key === this.metal);
        if (!metal) return '';
        return `#?${encodeURIComponent(this.metalAxis)}=${encodeURIComponent(metal.id)}`;
      }

      setMetal(key) {
        if (!key || !this.metals.some((metal) => metal.key === key)) return;
        this.metal = key;
        [this.tiles.grid, this.tiles.slide].forEach((tile) => {
          if (!tile) return;
          tile.querySelectorAll('[data-metal]').forEach((button) => {
            button.setAttribute('aria-pressed', String(button.dataset.metal === key));
          });
          const frame = tile.querySelector(':scope > iframe');
          if (!frame || !tile.dataset.src || tile.dataset.metal === key) return;
          tile.dataset.metal = key;
          frame.src = tile.dataset.src + this.metalHash();
        });
        if (this.stageFrame?.isConnected && this.stageFrame.src) {
          this.stageFrame.src = this.stageFrame.src.split('#')[0] + this.metalHash();
        }
      }

      makeMetalSwatches() {
        if (!this.hasAttribute('data-metal-swatches') || this.metals.length < 2) return null;
        const row = document.createElement('div');
        row.className = 'ijewel-try-on__metals';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', this.dataset.metalsLabel || 'Metal in 3D');
        this.metals.forEach((metal) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = `ijewel-try-on__metal ijewel-try-on__metal--${metal.key}`;
          button.dataset.metal = metal.key;
          button.title = metal.label;
          button.setAttribute('aria-label', metal.label);
          button.setAttribute('aria-pressed', String(metal.key === this.metal));
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.setMetal(metal.key);
          });
          row.appendChild(button);
        });
        return row;
      }

      makeThumb() {
        const thumb = this.thumbTemplate?.content.firstElementChild?.cloneNode(true);
        if (thumb) thumb.setAttribute('data-ijewel-tile', '');
        return thumb || null;
      }

      // Builds (or rebuilds, for a new variant's model) the frame of every tile on view.
      refreshTiles(url) {
        if (!url) return;
        // Not transparent: iJewel's transparent mode leaves its page white while
        // the scene's ground still paints grey, so a turned ring showed a white
        // box over a grey band. Its own #f8f8f8 backdrop is uniform at every
        // angle; the tile is painted the same colour round the frame.
        const src = IjewelTryOn.viewerUrl(url, this.hasAttribute('data-ar-only'));
        [this.tiles.grid, this.tiles.slide].forEach((tile) => {
          if (!tile || !tile.isConnected || !tile.seenOnce || tile.dataset.src === src) return;
          tile.dataset.src = src;
          tile.dataset.metal = this.metal || '';
          tile.live = false;
          tile.hintDone = false;
          this.dropTrigger(tile);
          tile.querySelector(':scope > iframe')?.remove();
          const frame = document.createElement('iframe');
          frame.className = 'ijewel-try-on__frame';
          frame.title = this.dataset.viewerTitle || '3D view';
          frame.setAttribute('allow', 'camera; autoplay; fullscreen; xr-spatial-tracking; web-share');
          frame.setAttribute('allowfullscreen', '');
          frame.src = src + this.metalHash();
          tile.prepend(frame);
          if (tile.coverEl) this.holdCover(frame, tile.coverEl);
        });
      }

      placeGridTile(grid, show) {
        let tile = this.tiles.grid;
        if (!grid) return;
        if (!show) {
          if (tile?.isConnected) {
            tile.remove();
            Array.from(grid.children).forEach((el) => el.style.removeProperty('order'));
            this.markWide(grid);
          }
          return;
        }
        if (!tile) tile = this.tiles.grid = this.makeTile('media-gallery__grid-item');
        /*
         * Moving an iframe in the DOM reloads it, and the metal filter changes
         * which photos are on view, so the tile would be moved (and the ring
         * reloaded) on every metal swatch. Once in the grid it stays put, and
         * CSS order puts it after the Nth photo on view.
         */
        if (tile.parentElement !== grid) grid.appendChild(tile);
        const at = this.viewerAt() - 1;
        let n = 0;
        Array.from(grid.children).forEach((el) => {
          if (el === tile || this.ours(el)) return;
          el.style.order = String(2 * n);
          if (!el.hidden) n += 1;
        });
        tile.style.order = String(2 * Math.min(at, n) - 1);
        this.markWide(grid);
      }

      /*
       * The two-column grid runs every third tile full width off :nth-child,
       * which the extra tile would throw out. The metal filter already has a
       * way round that - --wide classes, with .is-metal-filtered standing the
       * positional rules down - so this uses the same switch, counting the 3D
       * tile in. The lone last tile goes full width as well, as it would
       * positionally.
       */
      markWide(grid) {
        // In the order on screen (CSS order), not the DOM's.
        const shown = Array.from(grid.children)
          .filter((el) => !el.hidden)
          .sort((a, b) => (parseFloat(a.style.order) || 0) - (parseFloat(b.style.order) || 0));
        grid.classList.toggle('is-metal-filtered', true);
        shown.forEach((el, i) => {
          const n = i + 1;
          const wide = n % 3 === 0 || (n === shown.length && n % 3 === 1 && n > 1);
          el.classList.toggle('media-gallery__grid-item--wide', wide);
        });
      }

      placeSlide(key, host, wrapper, show, make) {
        let slide = this.tiles[key];
        const swiper = host?.swiper && !host.swiper.destroyed ? host.swiper : null;
        if (!wrapper || !show) {
          if (slide?.parentElement) {
            if (swiper && slide.parentElement === wrapper) {
              const index = swiper.params.loop ? +slide.dataset.swiperSlideIndex : swiper.slides.indexOf(slide);
              if (index >= 0) swiper.removeSlide(index);
              else slide.remove();
            } else {
              slide.remove();
            }
          }
          return;
        }
        if (!slide) slide = this.tiles[key] = make();
        if (!slide || slide.parentElement === wrapper) return;
        const real = IjewelTryOn.realSlides(wrapper);
        const index = Math.min(this.viewerAt() - 1, real.length);
        if (swiper && typeof swiper.addSlide === 'function') {
          swiper.addSlide(index, slide);
          // Same index in both rows, so the thumbs module keeps them paired.
          if (swiper.thumbs?.swiper && !swiper.thumbs.swiper.destroyed) swiper.thumbs.update(true);
        } else {
          wrapper.insertBefore(slide, real[index] || null);
        }
      }

      viewerAt() {
        return Math.max(1, parseInt(this.dataset.viewerPosition, 10) || 3);
      }

      /* ------------------------------------------------------- the dialog */

      open() {
        if (!this.dialog) return;
        const url = this.dataset.url;
        this.teardown();
        if (url) {
          const frame = document.createElement('iframe');
          frame.className = 'ijewel-try-on__frame';
          frame.title = this.dataset.title || 'Try it on your hand';
          // camera is what try-on needs; the rest is what the viewer asks for.
          frame.setAttribute('allow', 'camera; autoplay; fullscreen; xr-spatial-tracking; web-share');
          frame.setAttribute('allowfullscreen', '');
          frame.src = IjewelTryOn.viewerUrl(url, this.hasAttribute('data-ar-only')) + this.metalHash();
          this.stage.appendChild(frame);
          this.stageFrame = frame;
          if (this.cover) {
            this.stage.appendChild(this.cover);
            this.holdCover(frame, this.cover);
          }
        } else if (this.empty) {
          this.stage.appendChild(this.empty);
        } else {
          return;
        }
        if (typeof this.dialog.showModal === 'function') this.dialog.showModal();
        else this.dialog.setAttribute('open', '');
        if (this.stageFrame) {
          IjewelTryOn.fitFrame(this.stageFrame, this.stage);
          if (!this.stageResized && 'ResizeObserver' in window) {
            this.stageResized = new ResizeObserver(() => {
              if (this.stageFrame?.isConnected) IjewelTryOn.fitFrame(this.stageFrame, this.stage);
            });
            this.stageResized.observe(this.stage);
          }
        }
        document.documentElement.classList.add('ijewel-try-on-open');
      }

      /*
       * The viewer cannot be told to start the camera from outside its frame
       * (no URL param or postMessage does it, checked in mini-viewer 0.6.46),
       * so the closest we get is a viewer whose only control is the AR button.
       * These flags switch off the rest of the right rail; an /embedded link
       * that already sets one keeps its own value.
       */
      /*
       * Whether the model has Try On switched on (iJewel Playground -> AR ->
       * Enable AR). iJewel's own file lookup says so, open to any origin; it is
       * undocumented, so anything but a clear "off" counts as on. Returns
       * true/false once known and undefined while asking, calling `done` then.
       */
      static tryOn(url, done) {
        const id = (url.match(/\/files\/([^/?#]+)/) || [])[1];
        if (!id) return true;
        const known = IjewelTryOn.tryOnCache || (IjewelTryOn.tryOnCache = new Map());
        if (known.has(id)) {
          const state = known.get(id);
          if (state instanceof Promise) {
            state.then(done);
            return undefined;
          }
          return state;
        }
        const ask = fetch(`https://drive-weur-1.app.ijewel3d.com/api/proxy/file-resolve?id=${encodeURIComponent(id)}`)
          .then((response) => (response.ok ? response.json() : null))
          .then((file) => !(file && file.found && !(file.config && file.config.tryonConfig && file.config.tryonConfig.enabled)))
          .catch(() => true)
          .then((state) => {
            known.set(id, state);
            return state;
          });
        known.set(id, ask);
        ask.then(done);
        return undefined;
      }

      static viewerUrl(url, arOnly, extra = {}) {
        let parsed;
        try {
          parsed = new URL(url, location.href);
        } catch (error) {
          return url;
        }
        const off = [
          'isConfigurator',
          'isQuality',
          'isPlayCameraViews',
          'isFitObject',
          'isFullScreen',
          'isRotateCamera',
          'isResetView',
          'isPlayAnimations',
          'isEnabledZoom',
          'isShare',
        ];
        if (arOnly) {
          off.forEach((flag) => {
            if (!parsed.searchParams.has(flag)) parsed.searchParams.set(flag, 'false');
          });
        }
        // iJewel's own branding switches: the round mark in the bottom-left
        // corner (isRemoveHologram) and the name beside it (isRemoveLogo).
        ['isRemoveHologram', 'isRemoveLogo', 'isRemoveLogoLink'].forEach((flag) => parsed.searchParams.set(flag, 'true'));
        Object.entries(extra).forEach(([key, value]) => parsed.searchParams.set(key, value));
        return parsed.toString();
      }

      /*
       * Our loading cover over iJewel's own splash. The frame's load event
       * comes when iJewel's page arrives, long before the ring is drawn: the
       * model, its two environment maps and the gem shaders follow, and on a
       * phone over mobile data that is many seconds more. Lifting the cover a
       * fixed time after load left a plain grey tile on phones (iJewel's own
       * loading picture is switched off), which read as "3D is broken".
       *
       * The viewer says when it is done: {source:'ijewel', event:'model:loaded'}
       * (after 'model:loading'). The cover holds until then. A viewer that
       * never says 'model:loading' within the hold after load is an older
       * build with no events, so it lifts on the old timer; and after 45s the
       * cover goes whatever happens, so a dead line never leaves it stuck.
       */
      holdCover(frame, cover) {
        const bar = cover.querySelector('[data-progress]');
        const progress = (share, ms) => {
          if (!bar) return;
          bar.style.transition = ms ? `transform ${ms}ms cubic-bezier(0.2, 0.6, 0.3, 1)` : 'none';
          bar.style.transform = `scaleX(${share})`;
        };
        clearTimeout(cover.timer);
        clearTimeout(cover.giveUp);
        if (cover.onMessage) window.removeEventListener('message', cover.onMessage);
        cover.hidden = false;
        cover.removeAttribute('data-fading');
        progress(0, 0);
        requestAnimationFrame(() => progress(0.35, 1500));

        const hold = Math.max(0, parseInt(this.dataset.loaderHold, 10) || 0);
        let loading = false;
        const lift = () => {
          window.removeEventListener('message', cover.onMessage);
          clearTimeout(cover.giveUp);
          if (cover.hasAttribute('data-fading') || cover.hidden) return;
          progress(1, 300);
          clearTimeout(cover.timer);
          cover.timer = setTimeout(() => {
            cover.setAttribute('data-fading', '');
            cover.timer = setTimeout(() => (cover.hidden = true), 450);
          }, 300);
        };
        cover.onMessage = (event) => {
          if (event.source !== frame.contentWindow) return;
          const data = event.data;
          if (!data || data.source !== 'ijewel') return;
          if (data.event === 'model:loading') {
            loading = true;
            clearTimeout(cover.timer);
            // Creep towards the end while the model downloads; it never gets there on its own.
            progress(0.9, 12000);
          } else if (data.event === 'model:loaded') {
            // One frame for the ring to paint before the cover fades.
            clearTimeout(cover.timer);
            cover.timer = setTimeout(lift, 250);
          }
        };
        window.addEventListener('message', cover.onMessage);
        frame.addEventListener(
          'load',
          () => {
            if (loading) return;
            progress(0.6, hold);
            clearTimeout(cover.timer);
            cover.timer = setTimeout(() => {
              if (!loading) lift();
            }, hold);
          },
          { once: true }
        );
        cover.giveUp = setTimeout(lift, 45000);
      }

      teardown() {
        if (this.cover) {
          clearTimeout(this.cover.timer);
          clearTimeout(this.cover.giveUp);
          if (this.cover.onMessage) window.removeEventListener('message', this.cover.onMessage);
          this.cover.hidden = true;
        }
        if (this.stage) this.stage.replaceChildren();
        this.stageFrame = null;
        document.documentElement.classList.remove('ijewel-try-on-open');
      }
    }
  );
}
