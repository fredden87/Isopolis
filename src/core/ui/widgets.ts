/** Small reusable controls and canvas charts for slice windows. */
import { h, type Child } from './dom';

/** Labelled row: `label | control`. */
export function row(label: string, ...controls: Child[]): HTMLElement {
  return h('div', { class: 'iso-row' }, h('label', null, label), h('div', { class: 'grow', style: 'display:flex;align-items:center;gap:8px' }, ...controls));
}

export function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  return h('button', { class: `iso-btn ${cls}`.trim(), onclick: onClick }, label) as HTMLButtonElement;
}

export interface SliderHandle {
  element: HTMLElement;
  input: HTMLInputElement;
  set(value: number): void;
}

/** Range slider with a live value label. `onChange` fires on release, `onInput` while dragging. */
export function slider(opts: {
  min: number;
  max: number;
  step?: number;
  value: number;
  format?: (v: number) => string;
  onInput?: (v: number) => void;
  onChange: (v: number) => void;
}): SliderHandle {
  const fmt = opts.format ?? ((v: number) => String(v));
  const label = h('span', { class: 'iso-num', style: 'min-width:46px;text-align:right' }, fmt(opts.value));
  const input = h('input', { class: 'iso-range', type: 'range', min: String(opts.min), max: String(opts.max), step: String(opts.step ?? 1) }) as HTMLInputElement;
  input.value = String(opts.value);
  input.addEventListener('input', () => {
    label.textContent = fmt(Number(input.value));
    opts.onInput?.(Number(input.value));
  });
  input.addEventListener('change', () => opts.onChange(Number(input.value)));
  return {
    element: h('div', { style: 'display:flex;align-items:center;gap:8px;flex:1' }, input, label),
    input,
    set: (v) => {
      if (document.activeElement === input) return;
      input.value = String(v);
      label.textContent = fmt(v);
    },
  };
}

export function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLLabelElement {
  const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { style: 'display:flex;align-items:center;gap:6px;cursor:pointer' }, input, label) as HTMLLabelElement;
}

export function select<T extends string | number>(options: Array<{ value: T; label: string }>, value: T, onChange: (v: T) => void): HTMLSelectElement {
  const el = h('select', { class: 'iso-select' }) as HTMLSelectElement;
  for (const o of options) {
    const opt = h('option', { value: String(o.value) }, o.label) as HTMLOptionElement;
    if (o.value === value) opt.selected = true;
    el.append(opt);
  }
  el.addEventListener('change', () => {
    const picked = options[el.selectedIndex];
    if (picked) onChange(picked.value);
  });
  return el;
}

/** Tab strip; `render` fills the content area for the chosen tab. */
export function tabs(names: string[], render: (index: number, host: HTMLElement) => void, initial = 0): HTMLElement {
  const strip = h('div', { class: 'iso-tabs' });
  const host = h('div');
  const buttons: HTMLElement[] = [];
  const pick = (k: number): void => {
    buttons.forEach((b, idx) => b.classList.toggle('active', idx === k));
    host.replaceChildren();
    render(k, host);
  };
  names.forEach((name, k) => {
    const b = h('button', { class: 'iso-tab', onclick: () => pick(k) }, name);
    buttons.push(b);
    strip.append(b);
  });
  pick(initial);
  return h('div', null, strip, host);
}

export interface Series {
  label: string;
  color: string;
  values: ArrayLike<number>;
}

/** Sizes a canvas for the device pixel ratio and returns its 2D context in CSS pixels. */
export function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return c;
}

/** Draws a multi-series line chart with a light grid and min/max labels. */
export function lineChart(canvas: HTMLCanvasElement, width: number, height: number, series: Series[], opts: { min?: number; max?: number; format?: (v: number) => string } = {}): void {
  const c = prepareCanvas(canvas, width, height);
  if (!c) return;
  const padL = 46;
  const padR = 8;
  const padT = 8;
  const padB = 16;
  c.fillStyle = '#10151d';
  c.fillRect(0, 0, width, height);
  let lo = opts.min ?? Infinity;
  let hi = opts.max ?? -Infinity;
  let n = 0;
  for (const s of series) {
    n = Math.max(n, s.values.length);
    for (let k = 0; k < s.values.length; k++) {
      const v = s.values[k] ?? 0;
      if (opts.min === undefined && v < lo) lo = v;
      if (opts.max === undefined && v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo)) lo = 0;
  if (!Number.isFinite(hi)) hi = 1;
  if (hi - lo < 1e-9) hi = lo + 1;
  const fmt = opts.format ?? ((v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0)));
  c.strokeStyle = '#263041';
  c.fillStyle = '#8b98ab';
  c.font = '10px Consolas, monospace';
  c.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const y = padT + ((height - padT - padB) * g) / 4;
    c.beginPath();
    c.moveTo(padL, y + 0.5);
    c.lineTo(width - padR, y + 0.5);
    c.stroke();
    c.fillText(fmt(hi - ((hi - lo) * g) / 4), 4, y + 3);
  }
  for (const s of series) {
    if (s.values.length < 2) continue;
    c.strokeStyle = s.color;
    c.lineWidth = 1.6;
    c.beginPath();
    for (let k = 0; k < s.values.length; k++) {
      const x = padL + ((width - padL - padR) * k) / Math.max(1, n - 1);
      const y = padT + (height - padT - padB) * (1 - ((s.values[k] ?? 0) - lo) / (hi - lo));
      if (k === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  }
}

/** Draws a vertical bar chart (histograms). */
export function barChart(canvas: HTMLCanvasElement, width: number, height: number, values: ArrayLike<number>, opts: { color?: string | ((k: number) => string); labels?: string[] } = {}): void {
  const c = prepareCanvas(canvas, width, height);
  if (!c) return;
  c.fillStyle = '#10151d';
  c.fillRect(0, 0, width, height);
  let hi = 1e-9;
  for (let k = 0; k < values.length; k++) hi = Math.max(hi, values[k] ?? 0);
  const padB = opts.labels ? 14 : 4;
  const bw = (width - 8) / Math.max(1, values.length);
  c.font = '9px Consolas, monospace';
  for (let k = 0; k < values.length; k++) {
    const v = values[k] ?? 0;
    const bh = ((height - padB - 6) * v) / hi;
    c.fillStyle = typeof opts.color === 'function' ? opts.color(k) : (opts.color ?? '#4fd1c5');
    c.fillRect(4 + k * bw + 1, height - padB - bh, Math.max(1, bw - 2), bh);
    const label = opts.labels?.[k];
    if (label) {
      c.fillStyle = '#8b98ab';
      c.fillText(label, 4 + k * bw + 1, height - 3);
    }
  }
}
