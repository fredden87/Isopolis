import { expect, type Page } from '@playwright/test';

export const SHOTS = 'docs/screenshots';

export interface Errors {
  list: string[];
}

/** Collects console errors and page errors; `expectNoErrors` asserts there were none. */
export function trackErrors(page: Page): Errors {
  const errors: Errors = { list: [] };
  page.on('console', (m) => {
    if (m.type() === 'error') errors.list.push(m.text());
  });
  page.on('pageerror', (e) => errors.list.push(String(e)));
  return errors;
}

export function expectNoErrors(errors: Errors): void {
  expect(errors.list, `console errors:\n${errors.list.join('\n')}`).toEqual([]);
}

/** Opens the game and waits until the client is ready. */
export async function open(page: Page, query = '?autostart&size=64&seed=7&flat&quality=low'): Promise<void> {
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__iso !== undefined, null, { timeout: 60000 });
  await page.evaluate(() => window.__iso!.ready);
}

/** Runs a simulation command by name and returns its result. */
export async function exec<T = unknown>(page: Page, name: string, payload?: unknown): Promise<{ ok: boolean; data?: T; error?: string }> {
  return page.evaluate(([n, p]) => window.__iso!.client.sim.exec({ name: n as string, undoable: false, when: 'any' }, p) as Promise<{ ok: boolean; data?: unknown; error?: string }>, [
    name,
    payload,
  ] as const) as Promise<{ ok: boolean; data?: T; error?: string }>;
}

/** Advances the simulation by whole months, regardless of the speed setting. */
export async function stepMonths(page: Page, months: number): Promise<void> {
  const r = await exec(page, 'core.step', { ticks: months * 24 });
  expect(r.ok).toBe(true);
}

export async function hash(page: Page): Promise<string> {
  const r = await exec<string>(page, 'core.hash');
  expect(r.ok).toBe(true);
  return r.data!;
}

/** Viewport pixel of the centre of a tile, after letting the camera settle. */
export async function tilePx(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([tx, ty]) => {
      const c = window.__iso!.client;
      const p = c.render.tileCenter(c.world.idx(tx!, ty!));
      const s = c.render.camera.project(p);
      const r = c.ui.canvas.getBoundingClientRect();
      return { x: r.left + s.x, y: r.top + s.y };
    },
    [x, y] as const,
  );
}

/** Centres the camera on a tile at a zoom level (pixels per tile unit) without animation. */
export async function lookAt(page: Page, x: number, y: number, zoom = 28): Promise<void> {
  await page.evaluate(
    ([tx, ty, z]) => {
      const c = window.__iso!.client;
      c.render.camera.setZoom(z!, true);
      c.render.camera.focus(tx! + 0.5, ty! + 0.5, c.render.heightAt(tx! + 0.5, ty! + 0.5), true);
    },
    [x, y, zoom] as const,
  );
  await page.waitForTimeout(250);
}

/** Drags the mouse from one tile to another with the active tool. */
export async function dragTiles(page: Page, x0: number, y0: number, x1: number, y1: number): Promise<void> {
  const a = await tilePx(page, x0, y0);
  const b = await tilePx(page, x1, y1);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

export async function clickTile(page: Page, x: number, y: number): Promise<void> {
  const p = await tilePx(page, x, y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(150);
}

/** Opens a top menu and clicks one of its items. */
export async function menu(page: Page, menuId: string, itemId: string): Promise<void> {
  await page.click(`.iso-menu-title[data-menu="${menuId}"]`);
  await page.click(`.iso-menu-pop [data-item="${itemId}"]`);
}

/** Selects a toolbar tool through its group button and flyout. */
export async function pickTool(page: Page, group: string, tool: string): Promise<void> {
  await page.click(`.iso-tool-btn[data-group="${group}"]`);
  const item = page.locator(`.iso-flyout [data-tool="${tool}"]`);
  if (await item.count()) await item.click();
  await expect.poll(() => page.evaluate(() => window.__iso!.client.ui.tools.active?.id ?? null)).toBe(tool);
}

export async function state(page: Page): Promise<{ tick: number; year: number; month: number; funds: number; founded: boolean; name: string; speed: number; size: number }> {
  return page.evaluate(() => ({ ...window.__iso!.client.sim.state }));
}

export async function structureKeys(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const s of window.__iso!.client.world.structures.values()) out[s.key] = (out[s.key] ?? 0) + 1;
    return out;
  });
}

/** Renders pending geometry and saves a screenshot under docs/screenshots. */
export async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(400);
  await page.evaluate(() => window.__iso!.client.render.renderNow());
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
