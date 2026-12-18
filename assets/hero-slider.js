/*
  <hero-slider>: shows one hero block at a time out of the ones in sections/hero-slider.liquid.

  The slides are whatever the blocks render, less the <style> and <script> each one puts next
  to its hero. They are stacked in one grid cell by the section's CSS; this only decides which
  one is current, moves on by itself, and answers arrows, markers, swipes and the keyboard.
  In the theme editor, selecting a slide's block shows that slide and holds it there.
*/
(() => {
  if (customElements.get('hero-slider')) return;

  class HeroSlider extends HTMLElement {
    connectedCallback() {
      this.track = this.querySelector('[data-slider-track]');
      if (!this.track) return;
      this.slides = Array.from(this.track.children).filter(
        (el) => el.tagName !== 'STYLE' && el.tagName !== 'SCRIPT'
      );
      this.dots = Array.from(this.querySelectorAll('[data-slider-dot]'));
      this.index = 0;
      this.paused = false;
      this.held = false;

      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.autoplay = this.dataset.autoplay === 'true' && !reduced && !window.Shopify?.designMode;
      this.interval = Number(this.dataset.interval) || 6000;

      this.slides.forEach((slide, i) => {
        slide.setAttribute('role', 'group');
        slide.setAttribute('aria-roledescription', 'slide');
        slide.setAttribute('aria-label', `${i + 1} of ${this.slides.length}`);
      });

      this.querySelector('[data-slider-prev]')?.addEventListener('click', () => this.step(-1, true));
      this.querySelector('[data-slider-next]')?.addEventListener('click', () => this.step(1, true));
      this.dots.forEach((dot) =>
        dot.addEventListener('click', () => this.go(Number(dot.dataset.sliderDot), true))
      );

      this.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') this.step(-1, true);
        if (e.key === 'ArrowRight') this.step(1, true);
      });

      if (this.dataset.pauseOnHover === 'true') {
        this.addEventListener('mouseenter', () => this.pause(true));
        this.addEventListener('mouseleave', () => this.pause(false));
      }
      // Held while someone is tabbing through it, but not after a mouse click on a marker,
      // which also leaves focus behind and would otherwise stop the slides for good.
      this.addEventListener('focusin', (e) => {
        if (e.target.matches(':focus-visible')) this.pause(true);
      });
      this.addEventListener('focusout', () => this.pause(false));
      document.addEventListener('visibilitychange', () => this.pause(document.hidden));

      this.bindSwipe();
      this.bindEditor();

      this.go(0);
      this.classList.add('is-ready');
      this.restart();
    }

    disconnectedCallback() {
      clearInterval(this.timer);
    }

    step(delta, byHand) {
      const n = this.slides.length;
      this.go((this.index + delta + n) % n, byHand);
    }

    go(i, byHand) {
      if (!this.slides.length) return;
      this.index = i;
      this.slides.forEach((slide, k) => {
        const active = k === i;
        slide.classList.toggle('is-active', active);
        slide.dataset.slidePos = active ? 'current' : k < i ? 'before' : 'after';
        slide.toggleAttribute('inert', !active);
        slide.setAttribute('aria-hidden', String(!active));
      });
      this.dots.forEach((dot, k) => dot.setAttribute('aria-current', String(k === i)));
      if (byHand) this.restart();
    }

    pause(on) {
      this.paused = on;
    }

    restart() {
      clearInterval(this.timer);
      if (!this.autoplay || this.slides.length < 2) return;
      this.timer = setInterval(() => {
        if (!this.paused && !this.held) this.step(1);
      }, this.interval);
    }

    bindSwipe() {
      let x0 = null;
      let y0 = null;
      this.track.addEventListener('touchstart', (e) => {
        x0 = e.touches[0].clientX;
        y0 = e.touches[0].clientY;
      }, { passive: true });
      this.track.addEventListener('touchend', (e) => {
        if (x0 === null) return;
        const dx = e.changedTouches[0].clientX - x0;
        const dy = e.changedTouches[0].clientY - y0;
        x0 = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) this.step(dx < 0 ? 1 : -1, true);
      }, { passive: true });
    }

    bindEditor() {
      if (!window.Shopify?.designMode) return;
      const sectionId = this.id.replace('HeroSlider-', '');
      document.addEventListener('shopify:block:select', (e) => {
        if (e.detail.sectionId !== sectionId) return;
        const i = this.slides.findIndex((s) => s.contains(e.target) || s === e.target);
        if (i > -1) {
          this.held = true;
          this.go(i);
        }
      });
      document.addEventListener('shopify:block:deselect', (e) => {
        if (e.detail.sectionId === sectionId) this.held = false;
      });
    }
  }

  customElements.define('hero-slider', HeroSlider);
})();
