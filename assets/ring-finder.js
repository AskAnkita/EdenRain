/*
  Ring Finder - the behaviour of sections/ring-finder.liquid.

  A custom element so it upgrades however its markup reaches the page: a full load, a theme-dev
  hot reload or the theme editor re-rendering the section.

  The section writes every ring as { t: title, u: url, g: shape:/style: tags, r: rows }, one row
  per shape and metal colour: [shape, metal, price in pence, photo, variant id]. A product with
  no Shape option has rows whose shape is "", and takes its shape from its tags or its title.
*/
if (!customElements.get('ring-finder')) {
  const SHAPES = ['round', 'oval', 'cushion', 'emerald', 'pear', 'princess', 'radiant', 'marquise', 'asscher', 'heart'];
  const STEPS = ['shape', 'style', 'metal', 'budget'];

  /*
    A setting is matched on the tags and the title together, because half the catalogue has no
    style: tag at all. A ring can be more than one: a pear "pave side stone solitaire" is both.
    Bezel counts as a solitaire - one stone, held in a rim.
  */
  const STYLE_WORDS = {
    solitaire: /solitaire|bezel/,
    halo: /halo/,
    'three-stone': /three[\s-]stone|trilogy|\btrio\b/,
    'side-stone': /side[\s-]stone|pav[eé]|crossover|twist|cluster|channel|vine/,
    'hidden-halo': /hidden[\s-]halo/,
    cocktail: /cocktail/,
    // Full eternity only, by its tag: a half eternity is an anniversary band and sits under Wedding bands.
    eternity: /style:eternity(?![\w-])/,
    'wedding-band': /\bband\b|anniversary/,
    'bridal-set': /bridal/,
  };

  class RingFinder extends HTMLElement {
    connectedCallback() {
      if (this.ready) return;
      this.ready = true;

      this.rings = this.read('[data-rings]', []);
      this.labels = this.read('[data-labels]', {});
      this.answers = { shape: '', style: '', metal: '', budget: '' };
      this.step = -1;
      this.money = new Intl.NumberFormat(document.documentElement.lang || 'en-GB', {
        style: 'currency',
        currency: this.dataset.currency || 'GBP',
        maximumFractionDigits: 0,
      });

      this.screens = Object.fromEntries([...this.querySelectorAll('[data-screen]')].map((el) => [el.dataset.screen, el]));
      this.quiz = this.querySelector('[data-quiz]');

      this.addEventListener('click', (event) => this.onClick(event));

      // An answer in the address is pre-selected; ?show=results opens on the results (not ?view=, which Shopify reads as a template name).
      const params = new URLSearchParams(location.search);
      STEPS.forEach((key) => {
        const value = params.get(key);
        if (value && this.optionFor(key, value)) this.answers[key] = value;
      });
      STEPS.forEach((key) => this.mark(key));
      if (params.get('show') === 'results') this.showResults(false);
    }

    read(selector, fallback) {
      try {
        return JSON.parse(this.querySelector(selector)?.textContent || '') ?? fallback;
      } catch (error) {
        console.warn('Ring finder: could not read', selector, error);
        return fallback;
      }
    }

    optionFor(key, value) {
      return this.screens[key]?.querySelector(`.erf-option[data-value="${CSS.escape(value)}"]`);
    }

    onClick(event) {
      const target = event.target.closest('button');
      if (!target || !this.contains(target)) return;

      if (target.matches('[data-start]')) return this.go(0);
      if (target.matches('[data-back]')) return this.go(this.step - 1);
      if (target.matches('[data-restart]')) {
        STEPS.forEach((key) => {
          this.answers[key] = '';
          this.mark(key);
        });
        return this.go(0);
      }
      if (target.matches('[data-edit]')) return this.go(STEPS.indexOf(target.dataset.edit));

      const step = target.closest('[data-key]');
      if (step && (target.matches('.erf-option') || target.matches('.erf-skip'))) {
        const key = step.dataset.key;
        // Pressing the chosen answer again takes it back, and the quiz stays on this question.
        if (target.matches('.erf-option') && target.getAttribute('aria-pressed') === 'true') {
          clearTimeout(this.advance);
          this.answers[key] = '';
          this.mark(key);
          return;
        }
        this.answers[key] = target.dataset.value || '';
        this.mark(key);
        // A beat on the chosen card before moving on, so the choice is seen to land.
        clearTimeout(this.advance);
        this.advance = setTimeout(() => {
          if (this.step < STEPS.length - 1) this.go(this.step + 1);
          else this.showResults(true);
        }, 220);
      }
    }

    mark(key) {
      this.screens[key]?.querySelectorAll('.erf-option').forEach((option) => {
        option.setAttribute('aria-pressed', String(option.dataset.value === this.answers[key]));
      });
    }

    show(name) {
      Object.entries(this.screens).forEach(([key, el]) => {
        el.hidden = key !== name;
      });
      this.quiz.hidden = !STEPS.includes(name);
    }

    go(index) {
      if (index < 0) {
        this.step = -1;
        this.show('intro');
        return;
      }
      this.step = index;
      const key = STEPS[index];
      this.show(key);
      this.querySelector('[data-step-number]').textContent = String(index + 1);
      this.querySelector('[data-progress-fill]').style.width = `${((index + 1) / STEPS.length) * 100}%`;
      this.focusHeading(this.screens[key]);
    }

    focusHeading(screen) {
      const heading = screen.querySelector('.erf-question');
      const top = this.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.4) this.scrollIntoView({ block: 'start', behavior: 'smooth' });
      heading?.focus({ preventScroll: true });
    }

    /* ------------------------------------------------------------ matching */

    shapesOf(ring) {
      const fromTags = ring.g.filter((tag) => tag.startsWith('shape:')).map((tag) => tag.slice(6));
      if (fromTags.length) return fromTags;
      const match = ring.t.toLowerCase().match(new RegExp(`\\b(${SHAPES.join('|')})\\b`));
      return match ? [match[1]] : [];
    }

    stylesOf(ring) {
      if (!ring.styles) {
        const text = `${ring.t} ${ring.g.join(' ')}`.toLowerCase();
        ring.styles = Object.keys(STYLE_WORDS).filter((style) => STYLE_WORDS[style].test(text));
        // Cocktail rings and bands are only ever that: their pavé, twist or vine never makes them a
        // side-stone engagement ring, and an eternity band is not also a wedding band.
        const only = ['cocktail', 'eternity', 'wedding-band'].find((style) => ring.styles.includes(style));
        if (only) ring.styles = [only];
      }
      return ring.styles;
    }

    budgetRange() {
      const option = this.answers.budget && this.optionFor('budget', this.answers.budget);
      if (!option) return null;
      return {
        min: Number(option.dataset.min) || 0,
        max: option.dataset.max === '' ? Infinity : Number(option.dataset.max),
      };
    }

    /*
      The row that stands for a ring under the given answers: its chosen shape (any, if none was
      chosen) in its chosen metal (any, if none), at the lowest price. Null when the ring is not
      made in that shape.
    */
    bestRow(ring, { shape, metal }) {
      const productShapes = this.shapesOf(ring);
      let best = null;
      ring.r.forEach((row) => {
        const [rowShape, rowMetal, price] = row;
        if (shape) {
          const shapes = rowShape ? [rowShape] : productShapes;
          if (!shapes.includes(shape)) return;
        }
        if (metal && rowMetal && rowMetal !== metal) return;
        if (!best || price < best[2]) best = row;
      });
      return best;
    }

    match({ shape, style, metal, budget }) {
      const range = budget ? this.budgetRange() : null;
      const found = [];
      this.rings.forEach((ring) => {
        if (style && !this.stylesOf(ring).includes(style)) return;
        const row = this.bestRow(ring, { shape, metal });
        if (!row) return;
        if (range && (row[2] < range.min * 1 || row[2] >= range.max)) return;
        found.push({ ring, row });
      });
      return found;
    }

    /*
      Every answer first. If that finds nothing, the answers are let go of one at a time, the
      least important first - budget, then setting, then shape - and the metal is never dropped,
      because every ring is made in every metal. Past the budget, the cheapest come first: they
      are the ones nearest to what was asked.
    */
    results() {
      const a = this.answers;
      const tries = [
        { ...a },
        { ...a, budget: '' },
        { ...a, budget: '', style: '' },
        { ...a, budget: '', style: '', shape: '' },
      ];
      for (let i = 0; i < tries.length; i += 1) {
        const found = this.match(tries[i]);
        if (found.length) {
          if (i > 0) found.sort((x, y) => x.row[2] - y.row[2]);
          return { found, relaxed: i > 0 };
        }
      }
      return { found: [], relaxed: true };
    }

    /* ------------------------------------------------------------ results */

    showResults(fromQuiz) {
      this.step = STEPS.length;
      const { found, relaxed } = this.results();

      const grid = this.querySelector('[data-grid]');
      const template = this.querySelector('template[data-card]');
      const metalName = this.labels.metal?.[this.answers.metal];
      grid.replaceChildren(
        ...found.map(({ ring, row }) => {
          const card = template.content.firstElementChild.cloneNode(true);
          const link = card.querySelector('a');
          link.href = `${ring.u}?variant=${row[4]}`;
          const img = card.querySelector('img');
          if (row[3]) {
            img.src = row[3];
            img.alt = ring.t;
          } else {
            img.remove();
          }
          card.querySelector('.erf-card__title').textContent = ring.t;
          const price = `${this.labels.from || 'From'} ${this.money.format(row[2] / 100)}`;
          card.querySelector('.erf-card__price').textContent = metalName ? `${price} ${this.labels.in || 'in'} ${metalName.toLowerCase()}` : price;
          return card;
        })
      );

      const count = this.querySelector('[data-results-count]');
      const one = count.dataset.one;
      const many = count.dataset.many.replace('[count]', String(found.length));
      count.textContent = relaxed ? count.dataset.relaxed : found.length === 1 ? one : many;

      this.drawChips();
      this.show('results');
      if (fromQuiz) this.focusHeading(this.screens.results);

      // The answers go into the address, so the page can be shared or come back to.
      const params = new URLSearchParams(location.search);
      STEPS.forEach((key) => (this.answers[key] ? params.set(key, this.answers[key]) : params.delete(key)));
      params.set('show', 'results');
      history.replaceState(history.state, '', `${location.pathname}?${params}`);
    }

    drawChips() {
      const list = this.querySelector('[data-chips]');
      list.replaceChildren(
        ...STEPS.map((key) => {
          const value = this.answers[key];
          const item = document.createElement('li');
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'erf-chip';
          button.dataset.edit = key;
          const option = value && this.optionFor(key, value);
          const skip = this.screens[key].querySelector('.erf-skip');
          button.textContent = option ? option.querySelector('.erf-option__label').textContent.trim() : skip.textContent.trim();
          if (!option) button.classList.add('erf-chip--empty');
          item.append(button);
          return item;
        })
      );
    }
  }

  customElements.define('ring-finder', RingFinder);
}
