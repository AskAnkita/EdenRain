/*
 * <pdd-selected-metal> - keeps the Style Details option rows on what the shopper has picked:
 * each row tagged data-option-index ("Metal Type", "Ring Size", ...) shows that option's
 * selected value, and the data-metal-colour row follows the metal. Labels and values are
 * printed as the builder names them: never re-cased.
 * sections/product-details-delivery.liquid tags the rows and fills them for the first paint;
 * this follows later picks from the variantChange event product-info.js publishes.
 *
 * A custom element rather than an inline script so it survives section re-renders in the
 * editor and on theme dev.
 */
if (!customElements.get('pdd-selected-metal')) {
  customElements.define(
    'pdd-selected-metal',
    class PddSelectedMetal extends HTMLElement {
      connectedCallback() {
        if (typeof subscribe !== 'function') return;
        this.unsubscribe = subscribe(PUB_SUB_EVENTS.variantChange, (event) => {
          const variant = event && event.data && event.data.variant;
          if (variant && Array.isArray(variant.options)) this.show(variant.options);
        });
      }

      disconnectedCallback() {
        if (this.unsubscribe) this.unsubscribe();
      }

      static colour(metal) {
        const m = metal.toLowerCase();
        if (m.includes('white') || m.includes('platinum')) return 'White';
        if (m.includes('yellow')) return 'Yellow';
        if (m.includes('rose')) return 'Rose';
        if (m.includes('silver') || m.includes('925')) return 'Silver';
        return '';
      }

      show(options) {
        this.querySelectorAll('tr[data-option-index]').forEach((tr) => {
          const value = options[Number(tr.dataset.optionIndex)];
          const td = tr.querySelector('td');
          if (!value || !td) return;
          td.textContent = value;
          if (/metal|material/i.test(tr.querySelector('th')?.textContent || '')) {
            const colour = PddSelectedMetal.colour(value);
            const colourCell = colour && this.querySelector('tr[data-metal-colour] td');
            if (colourCell) colourCell.textContent = colour;
          }
        });
      }
    }
  );
}
