/*
 * <about-drawer> - the "Product Details" row in the product info column and the panel it
 * slides in from the right (blocks/product-about-drawer.liquid). The panel is a modal
 * <dialog>, so focus, Esc and the page behind are handled by the browser; this only adds
 * the slide: open -> showModal() then .is-open on the next frame; close -> drop .is-open,
 * wait for the slide to finish, then close().
 *
 * A custom element rather than an inline script so it survives section re-renders in the
 * editor and on theme dev.
 */
if (!customElements.get('about-drawer')) {
  customElements.define(
    'about-drawer',
    class AboutDrawer extends HTMLElement {
      connectedCallback() {
        this.dialog = this.querySelector('dialog');
        this.opener = this.querySelector('[data-about-open]');
        if (!this.dialog || !this.opener) return;

        this.onOpen = () => this.open();
        this.opener.addEventListener('click', this.onOpen);

        this.dialog.addEventListener('click', (event) => {
          // A click on the backdrop lands on the dialog itself, outside the panel.
          if (event.target === this.dialog || event.target.closest('[data-about-close]')) this.close();
        });
        this.dialog.addEventListener('cancel', (event) => {
          event.preventDefault();
          this.close();
        });
      }

      disconnectedCallback() {
        if (this.opener) this.opener.removeEventListener('click', this.onOpen);
        document.documentElement.classList.remove('about-drawer-open');
      }

      open() {
        if (this.dialog.open) return;
        // showModal() puts the dialog in the top layer, clear of the sticky column's stacking.
        this.dialog.showModal();
        document.documentElement.classList.add('about-drawer-open');
        this.opener.setAttribute('aria-expanded', 'true');
        requestAnimationFrame(() => requestAnimationFrame(() => this.dialog.classList.add('is-open')));
      }

      close() {
        if (!this.dialog.open || this.closing) return;
        this.closing = true;
        this.dialog.classList.remove('is-open');
        const panel = this.dialog.querySelector('.about-drawer__panel');
        const done = () => {
          clearTimeout(timer);
          if (panel) panel.removeEventListener('transitionend', onEnd);
          this.dialog.close();
          this.closing = false;
          document.documentElement.classList.remove('about-drawer-open');
          this.opener.setAttribute('aria-expanded', 'false');
          this.opener.focus({ preventScroll: true });
        };
        const onEnd = (event) => {
          if (event.target === panel && event.propertyName === 'transform') done();
        };
        if (panel) panel.addEventListener('transitionend', onEnd);
        const timer = setTimeout(done, 700);
      }
    }
  );
}
