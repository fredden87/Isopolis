/** Tiny DOM helpers for the plain-DOM UI. */
export type Child = Node | string | number | null | undefined | false;

type Attrs = Record<string, unknown>;

/** Creates an element. `class`, `style` (string), `on*` handlers, `dataset` and plain attributes are supported. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') el.className = String(value);
      else if (key === 'style') el.setAttribute('style', String(value));
      else if (key === 'html') el.innerHTML = String(value);
      else if (key === 'dataset') Object.assign(el.dataset, value as Record<string, string>);
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (key in el && key !== 'list' && typeof value !== 'string') {
        (el as unknown as Record<string, unknown>)[key] = value;
      } else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
}

/** Removes all children. */
export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** 24x24 line icon from inner SVG markup (paths use stroke="currentColor" by default). */
export function icon(inner: string, size = 22): HTMLElement {
  const span = document.createElement('span');
  span.className = 'iso-icon';
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  return span;
}

/** ¤12,345 */
export function money(n: number): string {
  const v = Math.round(n);
  return (v < 0 ? '-¤' : '¤') + Math.abs(v).toLocaleString('en-US');
}
/** 12,345 */
export function int(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
/** 12.3% from a 0..1 ratio */
export function pct(ratio: number, digits = 0): string {
  return (ratio * 100).toFixed(digits) + '%';
}
/** Human label of a KeyboardEvent.code: KeyB -> B, Digit1 -> 1. */
export function keyLabel(code: string): string {
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace('Equal', '+').replace('Minus', '-').replace('Escape', 'Esc');
}
