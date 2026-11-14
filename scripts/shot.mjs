// Takes a screenshot of the running game (dev or preview server) with headless Chromium.
//
//   npm run shot -- --url "http://127.0.0.1:5173/?autostart&size=64&seed=7" --out tmp/shot.png
//
// Options:
//   --url URL        page to open (default http://127.0.0.1:5173/?autostart&size=64&seed=7)
//   --out FILE       PNG path (default tmp/shot.png)
//   --eval "JS"      async JS run in the page after the game is ready; `iso` is window.__iso
//                    (iso.client is the ClientCore) and `await shot(file)` takes an extra
//                    screenshot. Its return value is printed as JSON.
//   --eval-file F    same, read from a file
//   --wait MS        extra wait before the screenshot (default 1500)
//   --size WxH       viewport (default 1366x768)
//   --scale N        device pixel ratio (default 1; 2 doubles the detail of a close-up)
//   --clip X,Y,W,H   crop every screenshot to this rectangle (CSS pixels)
// Exit code 1 when the page logged console errors (they are printed).
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const k = args.indexOf(`--${name}`);
  return k >= 0 ? args[k + 1] : fallback;
};
const url = opt('url', 'http://127.0.0.1:5173/?autostart&size=64&seed=7');
const out = opt('out', 'tmp/shot.png');
const wait = Number(opt('wait', '1500'));
const [vw, vh] = opt('size', '1366x768').split('x').map(Number);
const scale = Number(opt('scale', '1'));
const clipArg = opt('clip', '');
const clip = clipArg ? (([x, y, width, height]) => ({ x, y, width, height }))(clipArg.split(',').map(Number)) : undefined;
let code = opt('eval', '');
const evalFile = opt('eval-file', '');
if (evalFile) code = readFileSync(evalFile, 'utf8');

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: scale });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));
// Inside --eval code, `await shot('tmp/name.png')` takes an extra screenshot at that moment.
await page.exposeFunction('__shot', async (file) => {
  await page.evaluate(() => window.__iso.client.render.renderNow());
  mkdirSync(dirname(file), { recursive: true });
  await page.screenshot({ path: file, clip, timeout: 180000 });
  console.log(`screenshot: ${file}`);
});
await page.goto(url);
await page.waitForFunction(() => window.__iso !== undefined, null, { timeout: 30000 });
await page.evaluate(() => window.__iso.ready);
// Screenshots show the finished scene: wait for the model packs that load in the background.
await page.evaluate(() => window.__iso.client.render.assets.whenIdle());
if (code) {
  const result = await page.evaluate(`(async (iso, shot) => { ${code} })(window.__iso, window.__shot)`);
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
}
await page.waitForTimeout(wait);
await page.evaluate(() => window.__iso.client.render.renderNow());
mkdirSync(dirname(out), { recursive: true });
await page.screenshot({ path: out, clip, timeout: 180000 });
await browser.close();
console.log(`screenshot: ${out}`);
if (errors.length) {
  console.error(`console errors (${errors.length}):`);
  for (const e of errors.slice(0, 20)) console.error('  ' + e);
  process.exit(1);
}
