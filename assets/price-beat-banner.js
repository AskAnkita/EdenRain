/*
  Price beat dialog - snippets/price-beat-dialog.liquid, used by sections/price-beat-banner.liquid
  and sections/finder-price-duo.liquid. Its opener is any [data-epb-open] inside the nearest
  [data-epb-scope] around the dialog.

  A custom element rather than an inline script, so it survives theme-editor hot reload.

  Send builds the WhatsApp message from the link, name and note, then:
  - no photo: opens wa.me/<number>?text=... - the chat opens with the message typed;
  - photo, on a touch device that can share files: navigator.share({ files, text }) - the
    photo travels as a real attachment with the message as its caption; the shopper picks
    WhatsApp and our chat in the share sheet (no web API can preselect the number);
  - photo, anywhere else: copies the photo to the clipboard as PNG, then the dialog says to
    paste it into the chat and offers an "Open WhatsApp" button (see copyAndOpen for why the
    chat is not opened in the same click).
*/

if (!customElements.get('price-beat-quote')) {
  class PriceBeatQuote extends HTMLElement {
    connectedCallback() {
      this.dialog = this.querySelector('dialog');
      this.form = this.querySelector('form');
      this.section = this.closest('[data-epb-scope]');
      this.opener = this.section?.querySelector('[data-epb-open]');
      this.fileInput = this.querySelector('input[type="file"]');
      this.preview = this.querySelector('.epb-upload__preview');
      this.fileName = this.querySelector('[data-epb-file-name]');
      this.hint = this.fileName?.textContent || '';
      this.error = this.querySelector('.epb-error');
      this.reopenLabel = this.querySelector('[data-epb-reopen]')?.textContent || '';

      this.onOpen = () => this.open();
      this.opener?.addEventListener('click', this.onOpen);
      this.querySelectorAll('[data-epb-close]').forEach((b) => b.addEventListener('click', () => this.dialog.close()));
      this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.dialog.close(); });
      this.fileInput?.addEventListener('change', () => this.showFile());
      this.form.addEventListener('input', () => { this.error.hidden = true; });
      this.form.addEventListener('submit', (e) => { e.preventDefault(); this.send(); });
    }

    disconnectedCallback() {
      this.opener?.removeEventListener('click', this.onOpen);
    }

    open() {
      this.step('form');
      this.dialog.showModal();
    }

    step(name) {
      this.querySelectorAll('[data-epb-step]').forEach((el) => { el.hidden = el.dataset.epbStep !== name; });
    }

    showFile() {
      const file = this.fileInput.files[0];
      if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
      if (!file) {
        this.preview.hidden = true;
        this.fileName.textContent = this.hint;
        return;
      }
      this.previewUrl = URL.createObjectURL(file);
      this.preview.src = this.previewUrl;
      this.preview.hidden = false;
      this.fileName.textContent = file.name;
    }

    message(hasPhoto) {
      const f = this.form.elements;
      const lines = [this.dataset.intro];
      const link = f.link.value.trim();
      if (link) lines.push('', link);
      if (hasPhoto && this.dataset.photoLine) lines.push('', this.dataset.photoLine);
      const name = f.name.value.trim();
      const note = f.note.value.trim();
      if (note) lines.push('', note);
      if (name) lines.push('', `- ${name}`);
      return lines.filter((l, i) => l !== undefined && !(i === 0 && !l)).join('\n');
    }

    chatUrl(text) {
      return `https://wa.me/${this.dataset.whatsapp}?text=${encodeURIComponent(text)}`;
    }

    send() {
      const link = this.form.elements.link.value.trim();
      const file = this.fileInput.files[0];
      if (!link && !file) {
        this.error.hidden = false;
        return;
      }

      const text = this.message(Boolean(file));
      const url = this.chatUrl(text);
      this.querySelector('[data-epb-reopen]').href = url;
      this.querySelector('[data-epb-done-photo]').hidden = true;
      this.querySelector('[data-epb-done-share]').hidden = true;
      this.querySelector('[data-epb-done-plain]').hidden = true;
      this.querySelector('[data-epb-done-attach]').hidden = true;
      const button = this.querySelector('[data-epb-reopen]');
      button.textContent = this.reopenLabel;

      if (!file) {
        window.open(url, '_blank', 'noopener');
        this.querySelector('[data-epb-done-plain]').hidden = false;
        this.step('done');
        return;
      }

      const touch = window.matchMedia('(pointer: coarse)').matches;
      if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
        this.querySelector('[data-epb-done-share]').hidden = false;
        this.step('done');
        navigator.share({ files: [file], text }).catch((err) => {
          // Cancelled: leave them on the instructions. Anything else: fall back to the chat.
          if (err && err.name !== 'AbortError') this.copyAndOpen(file, url);
        });
        return;
      }

      this.copyAndOpen(file, url);
    }

    // A web page cannot hand a file to wa.me, so on a computer the photo goes on the clipboard
    // for the shopper to paste. The copy must finish while this tab still has focus - opening
    // the chat in the same click moved focus to the new tab before the PNG was ready, and the
    // copy was silently refused. So: copy first, then show the done step with its own "Open
    // WhatsApp" button, whose click opens the chat. Safari needs the promise form of ClipboardItem.
    copyAndOpen(file, url) {
      let copied = Promise.resolve(false);
      try {
        if (navigator.clipboard && window.ClipboardItem) {
          copied = navigator.clipboard
            .write([new ClipboardItem({ 'image/png': toPng(file) })])
            .then(() => true, () => false);
        }
      } catch (e) { /* no clipboard: fall through to the attach-it-yourself text */ }

      const button = this.querySelector('[data-epb-reopen]');
      if (this.dataset.openLabel) button.textContent = this.dataset.openLabel;
      copied.then((ok) => {
        this.querySelector(ok ? '[data-epb-done-photo]' : '[data-epb-done-attach]').hidden = false;
        this.step('done');
        button.focus();
      });
    }
  }

  // The clipboard only takes PNG, so a JPEG or HEIC screenshot is redrawn first.
  function toPng(file) {
    if (file.type === 'image/png') return Promise.resolve(file);
    return new Promise((resolve, reject) => {
      const img = new Image();
      const src = URL.createObjectURL(file);
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        URL.revokeObjectURL(src);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png');
      };
      img.onerror = reject;
      img.src = src;
    });
  }

  customElements.define('price-beat-quote', PriceBeatQuote);
}
