import type { ClientCore } from '@core/client';
import { esc, h } from '@core/ui';
import { DemandModels, type DemandModel } from './contracts';

const CSS = `
.iso-rci { cursor: default; gap: 7px; }
.iso-rci-title { font: 600 10px var(--iso-mono); letter-spacing: 1px; color: var(--iso-dim); }
.iso-rci-meter { position: relative; display: flex; gap: 3px; height: 22px; padding: 0 3px; background: rgba(0,0,0,.25); border: 1px solid var(--iso-line); border-radius: 3px; }
.iso-rci-zero { position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: var(--iso-dim); opacity: .7; }
.iso-rci-col { position: relative; width: 8px; height: 100%; }
.iso-rci-bar { position: absolute; left: 0; right: 0; height: 0; border-radius: 1px; transition: height .4s ease, top .4s ease, bottom .4s ease; }
.iso-rci-col.r .iso-rci-bar { background: var(--iso-res); }
.iso-rci-col.c .iso-rci-bar { background: var(--iso-com); }
.iso-rci-col.i .iso-rci-bar { background: var(--iso-ind); }
.iso-rci-letters { display: flex; gap: 3px; font: 600 10px var(--iso-mono); }
.iso-rci-letters span { width: 8px; text-align: center; }
`;

function signed(v: number): string {
  const n = Math.round(v);
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
}

/** Registers the client part (the RCI meter in the status bar) of the demand slice. */
export function registerClient(client: ClientCore): void {
  const { ui } = client;
  ui.addStyles('demand', CSS);
  const makeCol = (cls: 'r' | 'c' | 'i'): { col: HTMLElement; bar: HTMLElement } => {
    const bar = h('div', { class: 'iso-rci-bar' });
    return { col: h('div', { class: `iso-rci-col ${cls}` }, bar), bar };
  };
  const cols = { r: makeCol('r'), c: makeCol('c'), i: makeCol('i') };
  const meter = h('div', { class: 'iso-rci-meter' }, h('div', { class: 'iso-rci-zero' }), cols.r.col, cols.c.col, cols.i.col);
  const letters = h(
    'div',
    { class: 'iso-rci-letters' },
    h('span', { style: 'color:var(--iso-res)' }, 'R'),
    h('span', { style: 'color:var(--iso-com)' }, 'C'),
    h('span', { style: 'color:var(--iso-ind)' }, 'I'),
  );
  const el = h('div', { class: 'iso-rci', 'aria-label': 'Demand', dataset: { role: 'rci' } }, h('span', { class: 'iso-rci-title' }, 'DEMAND'), meter, letters);
  ui.status.addSlot('demand', 50, el);

  let model: DemandModel = { r: 0, c: 0, i: 0, notes: [] };
  const setBar = (bar: HTMLElement, v: number): void => {
    const pct = Math.min(50, (Math.abs(v) / 100) * 50);
    bar.style.height = `${pct}%`;
    if (v >= 0) {
      bar.style.bottom = '50%';
      bar.style.top = 'auto';
    } else {
      bar.style.top = '50%';
      bar.style.bottom = 'auto';
    }
  };
  const update = (): void => {
    setBar(cols.r.bar, model.r);
    setBar(cols.c.bar, model.c);
    setBar(cols.i.bar, model.i);
    el.dataset['r'] = String(Math.round(model.r));
    el.dataset['c'] = String(Math.round(model.c));
    el.dataset['i'] = String(Math.round(model.i));
  };
  update();
  client.sim.models.on(DemandModels.Demand, (m) => {
    model = m;
    update();
  });
  ui.tooltip.attach(el, () => {
    const lines = [
      `<b>Demand</b>`,
      `<span class="note"><span style="color:var(--iso-res)">Residential ${signed(model.r)}</span> · ` +
        `<span style="color:var(--iso-com)">Commercial ${signed(model.c)}</span> · ` +
        `<span style="color:var(--iso-ind)">Industrial ${signed(model.i)}</span></span>`,
    ];
    if (model.notes.length === 0) lines.push('<span class="note">The market is balanced.</span>');
    for (const n of model.notes) lines.push(`<span class="note">• ${esc(n)}</span>`);
    return lines.join('');
  });
}
