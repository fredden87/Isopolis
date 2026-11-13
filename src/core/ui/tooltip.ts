/** Hover tooltips for toolbar buttons and any element a slice attaches one to. */
export class Tooltip {
  private el: HTMLElement | null = null;

  /** Shows `html` when the pointer rests on `target`. `html` may be a function evaluated on show. */
  attach(target: HTMLElement, html: string | (() => string)): void {
    target.addEventListener('pointerenter', () => this.show(target, typeof html === 'function' ? html() : html));
    target.addEventListener('pointerleave', () => this.hide());
    target.addEventListener('pointerdown', () => this.hide());
  }

  show(anchor: HTMLElement, html: string): void {
    this.hide();
    if (!html) return;
    const el = document.createElement('div');
    el.className = 'iso-tooltip';
    el.innerHTML = html;
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const hgt = el.offsetHeight;
    let left = r.right + 8;
    let top = r.top;
    if (left + w > window.innerWidth - 4) {
      left = Math.max(4, r.left);
      top = r.top - hgt - 6;
      if (top < 4) top = r.bottom + 6;
    }
    if (top + hgt > window.innerHeight - 4) top = window.innerHeight - hgt - 4;
    el.style.left = `${left}px`;
    el.style.top = `${Math.max(4, top)}px`;
    this.el = el;
  }

  hide(): void {
    this.el?.remove();
    this.el = null;
  }
}

/** Escapes text for use inside tooltip / innerHTML markup. */
export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}
