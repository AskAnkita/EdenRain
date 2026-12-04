/*
 * <ijewel-try-on> - "Try it on your hand" on the product page.
 *
 * Opens the product's iJewel model in a dialog. The iframe is built on open and
 * thrown away on close: that is what turns the camera off again, and it keeps
 * a heavy 3D viewer off the page for everyone who never presses the button.
 *
 * Placement "gallery": the block's button is copied onto the Nth photo of the
 * product gallery - once into the desktop grid, once into the phone carousel.
 * The metal filter (product-metal-media.js) takes photos out and puts them back,
 * and Swiper's loop reorders slides, so the copies are re-placed whenever the
 * gallery changes rather than once.
 *
 * Merged shape products carry a different design code per variant, so the
 * block prints one model URL per variant and this follows `variant:update`.
 * A variant with no model hides the button.
 */
if (!customElements.get('ijewel-try-on')) {
  customElements.define(
    'ijewel-try-on',
    class IjewelTryOn extends HTMLElement {
      connectedCallback() {
        this.dialog = this.querySelector('dialog');
        this.stage = this.querySelector('[data-stage]');
        this.empty = this.querySelector('[data-empty]');
        this.pattern = this.querySelector('[data-open]');
        this.copies = [];
        this.urls = new Map();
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
          if (!variant || !variant.id || !this.urls.size) return;
          const url = this.urls.get(String(variant.id));
          this.dataset.url = url || '';
          this.toggleAttribute('data-no-model', !url);
          this.schedule();
        };

        this.pattern?.addEventListener('click', this.onOpen);
        this.querySelector('[data-close]')?.addEventListener('click', this.onClose);
        this.dialog?.addEventListener('close', this.onClosed);
        this.dialog?.addEventListener('click', this.onBackdrop);
        document.addEventListener('variant:update', this.onVariant);

        if (this.dataset.placement === 'gallery') this.watchGallery();
      }

      disconnectedCallback() {
        document.removeEventListener('variant:update', this.onVariant);
        this.observer?.disconnect();
        this.copies.forEach((copy) => copy.remove());
        this.copies = [];
        this.teardown();
      }

      gallery() {
        const section = this.closest('.shopify-section') || document;
        return section.querySelector('media-gallery');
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
          // Our own moves are mutations too; ignore the ones that only touch the copies.
          const foreign = records.some(
            (r) => ![...r.addedNodes, ...r.removedNodes].every((n) => this.copies.includes(n))
          );
          if (foreign) this.schedule();
        });
        this.observer.observe(gallery, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
        this.schedule();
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
        const shown = items.filter((el) => !el.hidden && !el.classList.contains('swiper-slide-duplicate'));
        if (!shown.length) return null;
        const at = Math.max(1, parseInt(this.dataset.mediaPosition, 10) || 2);
        return shown[Math.min(at, shown.length) - 1];
      }

      place() {
        const gallery = this.gallery();
        if (!gallery) return;
        const hide = this.hasAttribute('data-no-model') && !window.Shopify?.designMode;

        const grid = gallery.querySelector('.media-gallery__grid');
        const slides = Array.from(gallery.querySelectorAll('.swiper-main .swiper-wrapper > .swiper-slide')).sort(
          (a, b) => (+a.dataset.swiperSlideIndex || 0) - (+b.dataset.swiperSlideIndex || 0)
        );
        const targets = [
          grid ? this.target(Array.from(grid.children)) : null,
          slides.length ? this.target(slides) : null,
        ];

        targets.forEach((host, i) => {
          let copy = this.copies[i];
          if (!host || hide) {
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
      }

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
          frame.src = url;
          this.stage.appendChild(frame);
        } else if (this.empty) {
          this.stage.appendChild(this.empty);
        } else {
          return;
        }
        if (typeof this.dialog.showModal === 'function') this.dialog.showModal();
        else this.dialog.setAttribute('open', '');
        document.documentElement.classList.add('ijewel-try-on-open');
      }

      teardown() {
        if (this.stage) this.stage.replaceChildren();
        document.documentElement.classList.remove('ijewel-try-on-open');
      }
    }
  );
}
