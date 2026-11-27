// Document Picture-in-Picture controller for floating ChessWay.ai Text Coach Panel

export function isDocumentPiPSupported() {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}

export class FloatingCoachPiP {
  constructor({ panelEl, homeParentEl, onStateChange }) {
    this.panelEl = panelEl;
    this.homeParentEl = homeParentEl;
    this.onStateChange = onStateChange;
    this.pipWindow = null;
  }

  get isOpen() {
    return Boolean(this.pipWindow && !this.pipWindow.closed);
  }

  async toggle() {
    if (this.isOpen) {
      this.close();
      return false;
    }
    return this.open();
  }

  async open() {
    if (!isDocumentPiPSupported()) {
      throw new Error('Browser ini belum mendukung Document Picture-in-Picture (gunakan Chrome/Edge terbaru).');
    }

    const pipWin = await window.documentPictureInPicture.requestWindow({
      width: 390,
      height: 660,
    });

    // Copy active stylesheets into the PiP window so the design stays crisp and identical
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const cssRules = Array.from(sheet.cssRules)
          .map((rule) => rule.cssText)
          .join('\n');
        const style = pipWin.document.createElement('style');
        style.textContent = cssRules;
        pipWin.document.head.appendChild(style);
      } catch {
        if (sheet.href) {
          const link = pipWin.document.createElement('link');
          link.rel = 'stylesheet';
          link.href = sheet.href;
          pipWin.document.head.appendChild(link);
        }
      }
    }

    pipWin.document.title = 'ChessWay.ai — Coach Panel';
    const favicon = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
    if (favicon) {
      const pipFav = pipWin.document.createElement('link');
      pipFav.rel = 'icon';
      pipFav.type = 'image/svg+xml';
      pipFav.href = favicon.href;
      pipWin.document.head.appendChild(pipFav);
    }
    pipWin.document.body.className = 'pip-body';
    pipWin.document.body.appendChild(this.panelEl);

    this.pipWindow = pipWin;
    this.onStateChange?.(true, pipWin);

    pipWin.addEventListener('pagehide', () => {
      this.#restorePanel();
    });

    return true;
  }

  close() {
    if (this.pipWindow && !this.pipWindow.closed) {
      this.pipWindow.close();
    }
    this.#restorePanel();
  }

  #restorePanel() {
    if (this.panelEl.parentElement !== this.homeParentEl) {
      this.homeParentEl.appendChild(this.panelEl);
    }
    this.pipWindow = null;
    this.onStateChange?.(false);
  }
}
