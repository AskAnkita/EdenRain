/*
  Eden cart columns: on the two-column cart page, the shorter column holds
  still while the longer one keeps scrolling, so neither side runs out into
  empty white space.

  Both columns are position: sticky. Each one's `top` is
      min(gap below the header, viewport height - its own height - gap)
  so a column shorter than the screen pins under the header, and a column
  taller than the screen scrolls until its bottom is in view and pins there.
  Whichever column is taller sets the row height, so it simply scrolls.

  A custom element rather than an inline script, so it survives the theme
  editor's hot reload and the cart's section re-renders.
*/
class EdenCartColumns extends HTMLElement {
  connectedCallback() {
    this.root = this.closest('#main-cart') || document;
    this.wide = window.matchMedia('(min-width: 1200px)');
    this.update = this.update.bind(this);
    this.queue = () => {
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(this.update);
    };

    this.resizeObserver = new ResizeObserver(this.queue);
    this.mutationObserver = new MutationObserver(() => {
      this.observeColumns();
      this.queue();
    });
    this.mutationObserver.observe(this.root, { childList: true, subtree: true });

    window.addEventListener('scroll', this.queue, { passive: true });
    window.addEventListener('resize', this.queue);
    this.wide.addEventListener('change', this.queue);

    this.observeColumns();
    this.queue();
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.mutationObserver.disconnect();
    window.removeEventListener('scroll', this.queue);
    window.removeEventListener('resize', this.queue);
    this.wide.removeEventListener('change', this.queue);
  }

  columns() {
    return [...this.root.querySelectorAll('.cart-page__items, .cart-page__summary')];
  }

  observeColumns() {
    this.resizeObserver.disconnect();
    for (const column of this.columns()) this.resizeObserver.observe(column);
  }

  /* The header slides back in on scroll-up; keep the pinned column below it. */
  headerOffset() {
    const header = document.querySelector('header-component');
    if (!header) return 0;
    const { bottom } = header.getBoundingClientRect();
    return bottom > 0 ? bottom : 0;
  }

  update() {
    const columns = this.columns();
    if (!this.wide.matches) {
      for (const column of columns) column.style.removeProperty('--eden-sticky-top');
      return;
    }

    const gap = 24;
    const top = this.headerOffset() + gap;
    for (const column of columns) {
      const fitted = window.innerHeight - column.offsetHeight - gap;
      column.style.setProperty('--eden-sticky-top', `${Math.min(top, fitted)}px`);
    }
  }
}

if (!customElements.get('eden-cart-columns')) {
  customElements.define('eden-cart-columns', EdenCartColumns);
}
