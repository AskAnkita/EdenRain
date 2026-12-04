/*
  Puts the 3D configurator into the studio page.

  The frame is only built once the section is near the viewport: a 3D scene is a
  heavy first load and the studio page is often reached by scrolling. The poster
  over it is removed once the frame reports it has loaded, so a slow scene is
  never a blank grey box - and when the section asks for it, the poster is an
  opaque cover held a few seconds longer, because the viewer's own splash screen
  runs on inside the frame after its document has loaded.

  The embed itself is whatever URL the merchant pasted from iJewel's Embedding
  tab (ijewel3d.com/<instance>/files/<id>/embedded, or a drive URL with a tag and
  a scope). Nothing here is iJewel-specific beyond the permissions the viewer
  needs - any configurator handed to us as a URL renders the same way.

  It is a custom element rather than a <script> in the section so it re-arms every
  time the section re-renders in the theme editor.
*/
if (!customElements.get('ijewel-studio')) {
  customElements.define(
    'ijewel-studio',
    class IjewelStudio extends HTMLElement {
      connectedCallback() {
        if (this.built) return;

        this.src = this.dataset.src || '';
        if (!this.src) return;

        // Reopening a saved design. The record kept by assets/eden-design-store.js
        // holds the builder's state string, and feeding it back in as ?state=
        // rebuilds the identical 3D scene - the stone, the head, the metal, the
        // band, exactly as they were saved. The link in the saved-designs list
        // points at this page with that key on it, so the ring comes back here
        // rather than on iJewel's own domain.
        //
        // It is read here rather than in Liquid because Liquid cannot see a
        // query parameter at all, and because this is the one place the frame's
        // address is assembled.
        //
        // With no key in the address, the design this tab was last working on
        // comes back instead. The builder runs in a cross-origin frame that a
        // page change destroys, so its screen cannot be kept - but its state
        // string can, in sessionStorage, which lives as long as the tab and is
        // gone when it closes. Leaving the studio and coming back then reopens
        // the same ring rather than the default one.
        this.memoryKey = 'eden:studio:' + this.src;
        let state = null;
        try {
          state = new URL(window.location.href).searchParams.get('state');
        } catch (error) {
          /* an address we cannot parse - fall through to the remembered design */
        }
        if (!state) state = this.recall('state');
        if (state) {
          this.src += (this.src.indexOf('?') === -1 ? '?' : '&') + 'state=' + encodeURIComponent(state);
        }

        // The cover's hold is sized for a first visit, when the builder still
        // has its scene to download after it says it is ready. Back in the same
        // tab those files come from the browser's cache, so the ring paints far
        // sooner and the full hold is just a wait.
        this.returning = this.recall('seen') === '1';

        if (this.dataset.lazy === 'false' || !('IntersectionObserver' in window)) {
          this.build();
          return;
        }

        this.observer = new IntersectionObserver(
          (entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            this.observer.disconnect();
            this.build();
          },
          { rootMargin: '600px 0px' }
        );
        this.observer.observe(this);
      }

      disconnectedCallback() {
        this.observer?.disconnect();
        clearTimeout(this.keepTimer);
        if (this.listen) window.removeEventListener('message', this.listen);
      }

      // sessionStorage can be missing or refuse writes (private modes, a full
      // quota), and the studio must open either way.
      recall(name) {
        try {
          return window.sessionStorage.getItem(this.memoryKey + ':' + name);
        } catch (error) {
          return null;
        }
      }

      remember(name, value) {
        try {
          window.sessionStorage.setItem(this.memoryKey + ':' + name, value);
        } catch (error) {
          /* nothing kept - the next visit opens on a fresh design */
        }
      }

      // Asks the builder for its state string a moment after the shopper stops
      // changing things, and keeps it for this tab. The request carries an id
      // far above the ones ijewel-design.js counts from, so neither element
      // mistakes the other's reply for its own.
      keepState() {
        clearTimeout(this.keepTimer);
        this.keepTimer = setTimeout(() => {
          const frame = this.querySelector('iframe');
          if (!frame || !frame.contentWindow) return;
          this.keepId = 900000 + Math.floor(Math.random() * 90000);
          frame.contentWindow.postMessage(
            { source: 'ijewel', v: 2, id: this.keepId, method: 'getState', params: {} },
            this.dataset.origin || '*'
          );
        }, 600);
      }

      build() {
        if (this.built) return;
        this.built = true;

        const iframe = document.createElement('iframe');
        const guided = this.dataset.guidedMobile === 'true' && window.matchMedia('(max-width: 749px)').matches;

        // The builder's document arrives in a moment but the scene behind it
        // waits for a tap on its own play button, so "the frame loaded" is the
        // wrong moment to take our cover away - it uncovers the vendor's poster
        // and the vendor's logo. When the builder speaks a bridge, its own ready
        // event is the right moment, and our cover takes no clicks (the
        // stylesheet gives it pointer-events: none), so the tap that starts the
        // scene goes straight through it.
        //
        // The same bridge says when the builder's own panel is on screen, and
        // that is the only moment anything of ours may sit over it. Before the
        // tap the frame is the vendor's poster and a full-bleed render: there
        // is no price under our price patch, and the line floats on a
        // photograph. So the first word from the builder, whatever it is, marks
        // the element live and the stylesheet fades the patch in. It is
        // listened for whether or not the cover is waiting on it.
        this.waitReady = this.dataset.waitReady === 'true';
        this.listen = (event) => {
          if (this.dataset.origin && event.origin !== this.dataset.origin) return;
          const message = event.data;
          if (!message || typeof message !== 'object' || message.source !== 'ijewel') return;
          if (message.id && message.id === this.keepId) {
            if (typeof message.result === 'string' && message.result) this.remember('state', message.result);
            return;
          }
          if (message.event === 'selection:changed' || message.event === 'price:changed') this.keepState();
          if (message.event === 'ready') {
            this.remember('seen', '1');
            this.keepState();
          }
          this.setAttribute('data-live', 'true');
          this.progress(0.75, 6000);
          if (this.waitReady && message.event === 'ready') this.ready();
        };
        window.addEventListener('message', this.listen);
        if (guided) {
          this.setAttribute('data-guided', 'true');
          // Load the locally owned interface without trying to restyle a remote frame.
          if (!window.edenGuidedDocumentPromise) {
            window.edenGuidedDocumentPromise = new Promise((resolve, reject) => {
              const script = document.createElement('script');
              script.src = this.dataset.guidedDocument;
              script.onload = () => window.edenGuidedDocument ? resolve(window.edenGuidedDocument) : reject(new Error('Missing guided document'));
              script.onerror = reject;
              document.head.appendChild(script);
            });
          }
          window.edenGuidedDocumentPromise.then(html => { iframe.srcdoc = html; }).catch(() => {
            this.removeAttribute('data-guided');
            iframe.src = this.src;
          });
        } else {
          iframe.src = this.src;
        }
        iframe.title = this.dataset.title || 'Design your own jewellery';
        // The viewer asks for these: autoplay to spin the scene, xr-spatial-tracking
        // for view-in-room, camera for try-on, web-share for the share button.
        iframe.setAttribute('allow', 'autoplay; camera; fullscreen; xr-spatial-tracking; web-share');
        iframe.setAttribute('allowfullscreen', '');
        iframe.addEventListener('load', () => {
          if (guided && !iframe.srcdoc && !iframe.hasAttribute('src')) return;
          this.progress(0.5, 8000);
          if (this.waitReady) return;
          this.ready();
        });
        this.appendChild(iframe);
        this.progress(0.08, 300);
        // Creep while the builder's document is on its way.
        requestAnimationFrame(() => setTimeout(() => this.progress(0.4, 6000), 320));

        // A viewer that never fires load - a blocked frame, a slow CDN - would
        // otherwise sit behind the poster for good. Waiting on the bridge gets
        // longer rope, since it is waiting on a person to tap as well.
        this.timer = setTimeout(() => this.ready(), this.waitReady ? 45000 : 12000);
      }

      // Moves the cover's bar towards a share of its length over ms. A new
      // target starts from wherever the bar is, and a lower one is ignored, so
      // the bar only ever goes forward.
      progress(to, ms, easing) {
        const poster = this.parentElement?.querySelector('.ijw-poster');
        const track = poster?.querySelector('.ijw-poster__progress');
        const bar = track?.querySelector('.ijw-poster__progress-bar');
        if (!bar || to <= (this.pct || 0)) return;
        this.pct = to;
        bar.style.transition = `transform ${ms}ms ${easing || 'cubic-bezier(0.1, 0.7, 0.3, 1)'}`;
        bar.style.transform = `scaleX(${to})`;
        track.setAttribute('aria-valuenow', String(Math.round(to * 100)));
      }

      ready() {
        clearTimeout(this.timer);
        // The listener stays: the cover is only one of the things the bridge
        // is telling us about, and the price patch is still waiting on it.
        this.setAttribute('data-ready', 'true');

        const poster = this.parentElement?.querySelector('.ijw-poster');
        if (!poster) return;

        // Neither signal means the scene is on screen. The frame's load event
        // only says its document arrived, and the bridge's ready event comes
        // while the builder is still fetching and rendering the model - measured
        // on this studio, ready lands 2-3 seconds before the ring first paints,
        // and the gap is wider on a slow line. Uncovering on either one hands the
        // viewer its own loading screen, logo and progress bar, which is the one
        // thing the cover exists to hide. So the hold applies to both: it is the
        // rope after the signal, not instead of it. Then faded rather than cut,
        // so an early reveal is a soft one.
        let hold = parseInt(this.dataset.hold || '0', 10) || 0;
        if (this.returning) hold = Math.min(hold, 2000);
        const fade = () => {
          poster.setAttribute('data-fading', 'true');
          setTimeout(() => poster.remove(), 500);
        };

        if (hold > 0 && poster.classList.contains('ijw-poster--cover')) {
          this.progress(1, hold, 'cubic-bezier(0.4, 0, 0.6, 1)');
          setTimeout(fade, hold);
        } else {
          poster.remove();
        }
      }
    }
  );
}
