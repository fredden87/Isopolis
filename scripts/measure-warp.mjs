/* global setInterval, clearInterval, setTimeout, performance */
// Measures simulation speed at Warp in the real game (worker ticks per second, from the
// worker's own Perf read model; valid on machines without a GPU, unlike frame rates).
//
//   node scripts/measure-warp.mjs --url "http://127.0.0.1:4173/?demo&quality=low" --seconds 20
//
// Prints the median and the mean of the one-second samples the worker publishes.
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const k = args.indexOf(`--${name}`);
  return k >= 0 ? args[k + 1] : fallback;
};
const url = opt('url', 'http://127.0.0.1:4173/?demo&quality=low');
const seconds = Number(opt('seconds', '20'));

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
await page.goto(url);
await page.waitForFunction(() => window.__iso !== undefined, null, { timeout: 60000 });
await page.evaluate(() => window.__iso.ready);
const samples = await page.evaluate(async (secs) => {
  const c = window.__iso.client;
  const out = [];
  let last = null;
  c.sim.models.on({ key: 'core.perf' }, (p) => {
    if (p !== last) out.push(p.ticksPerSecond);
    last = p;
  });
  await c.sim.exec({ name: 'disasters.setEnabled', undoable: false, when: 'any', net: 'replicated' }, { kind: 'all', on: false });
  // The budget recall may still pause the game: switch Warp back on.
  const keep = setInterval(() => c.sim.state.speed !== 4 && c.setSpeed(4), 200);
  c.setSpeed(4);
  await new Promise((r) => setTimeout(r, 3000));
  out.length = 0;
  const t0 = performance.now();
  const tick0 = c.sim.state.tick;
  await new Promise((r) => setTimeout(r, secs * 1000));
  const rate = ((c.sim.state.tick - tick0) * 1000) / (performance.now() - t0);
  clearInterval(keep);
  c.setSpeed(0);
  return { samples: out, tick: c.sim.state.tick, rate };
}, seconds);
await browser.close();
const s = [...samples.samples].sort((a, b) => a - b);
const median = s.length ? s[Math.floor(s.length / 2)] : 0;
const mean = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0;
console.log(JSON.stringify({ url, samples: s.length, median: Math.round(median), mean: Math.round(mean), tick: samples.tick, ticksPerSecond: Math.round(samples.rate) }));
