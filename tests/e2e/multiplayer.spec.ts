/**
 * Two players in two pages (docs/MULTIPLAYER_PLAN.md steps 2.9 and phase 3). The pages share a
 * browser context and talk over a BroadcastChannel transport (`&transport=local`), so the test
 * needs no internet; the sessions, the sequencer and both simulations are the real ones.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { exec, expectNoErrors, hash, lookAt, menu, open, shot, state, tilePx, trackErrors, type Errors } from './helpers';

async function hostGame(page: Page): Promise<string> {
  await open(page, '?autostart&size=64&seed=7&flat&quality=low');
  await exec(page, 'core.setSpeed', { speed: 0 });
  return page.evaluate(() => window.__iso!.multiplayer!.host({ name: 'Mira', transport: 'local' }));
}

async function joinGame(context: BrowserContext, link: string, name: string): Promise<{ page: Page; errors: Errors }> {
  const page = await context.newPage();
  const errors = trackErrors(page);
  const url = new URL(link);
  url.searchParams.set('quality', 'low');
  url.searchParams.set('name', name);
  await page.goto(`/${url.search}${url.hash}`);
  await page.waitForFunction(() => window.__iso !== undefined, null, { timeout: 60000 });
  await page.evaluate(() => window.__iso!.ready);
  await page.waitForFunction(() => window.__iso!.multiplayer!.session?.status === 'joined', null, { timeout: 30000 });
  return { page, errors };
}

/** Pauses on the host and waits until every page shows the host's tick. */
async function settle(host: Page, guests: Page[]): Promise<number> {
  await exec(host, 'core.setSpeed', { speed: 0 });
  await host.waitForTimeout(300);
  const tick = (await state(host)).tick;
  for (const g of guests) await expect.poll(async () => (await state(g)).tick, { timeout: 30000 }).toBe(tick);
  await host.waitForTimeout(300);
  return tick;
}

const row = (x0: number, x1: number, y: number): number[] => Array.from({ length: x1 - x0 + 1 }, (_, k) => y * 64 + x0 + k);

test.describe('multiplayer', () => {
  test('a guest joins with the invite link, both build, and the hashes match after 24 months', async ({ page, context }) => {
    const errors = trackErrors(page);
    const link = await hostGame(page);
    expect(link).toContain('join=');
    expect(link).toContain('transport=local');
    const guest = await joinGame(context, link, 'Ola');
    expect(await hash(guest.page)).toBe(await hash(page));
    // Both players build: roads, zones and a plant from both pages, while the game runs.
    expect((await exec(page, 'transport.build', { kind: 'road', tiles: row(5, 40, 20) })).ok).toBe(true);
    expect((await exec(guest.page, 'transport.build', { kind: 'road', tiles: row(5, 40, 30) })).ok).toBe(true);
    await exec(page, 'core.setSpeed', { speed: 3 });
    expect((await exec(guest.page, 'zoning.zone', { zone: 1, tiles: [...row(6, 30, 21), ...row(6, 30, 22)] })).ok).toBe(true);
    expect((await exec(page, 'core.placeStructure', { key: 'power.coal', x: 42, y: 21 })).ok).toBe(true);
    expect((await exec(guest.page, 'power.line', { tiles: row(31, 41, 22) })).ok).toBe(true);
    // The other player's building shows up on each page.
    await expect.poll(() => guest.page.evaluate(() => [...window.__iso!.client.world.structures.values()].some((s) => s.key === 'power.coal'))).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__iso!.client.world.surface.data[30 * 64 + 20])).not.toBe(0);
    const players = await page.evaluate(() => window.__iso!.multiplayer!.session!.roster.map((r) => `${r.name}:${r.color}`));
    expect(players).toHaveLength(2);
    // 24 months, run by the host's sequencer for everyone.
    const t0 = await settle(page, [guest.page]);
    expect((await exec(page, 'core.step', { ticks: 24 * 24 })).ok).toBe(true);
    const t1 = await settle(page, [guest.page]);
    expect(t1).toBeGreaterThanOrEqual(t0 + 24 * 24);
    expect(await hash(guest.page)).toBe(await hash(page));
    expect((await state(guest.page)).funds).toBe((await state(page)).funds);
    expectNoErrors(errors);
    expectNoErrors(guest.errors);
  });

  test('a second guest joins late into a running game and stays in step', async ({ page, context }) => {
    const errors = trackErrors(page);
    const link = await hostGame(page);
    const first = await joinGame(context, link, 'Ola');
    // Sprint: at Warp the young city goes broke within seconds and the council's recall pauses it.
    await exec(page, 'core.setSpeed', { speed: 3 });
    for (let k = 0; k < 4; k++) {
      await exec(first.page, 'transport.build', { kind: 'road', tiles: row(4, 50, 6 + k * 5) });
      await page.waitForTimeout(150);
    }
    const before = (await state(page)).tick;
    const late = await joinGame(context, link, 'Sam');
    // The host did not stop for the join.
    expect((await state(page)).speed).toBe(3);
    expect((await state(page)).tick).toBeGreaterThan(before);
    await exec(late.page, 'transport.build', { kind: 'road', tiles: row(4, 50, 50) });
    await page.waitForTimeout(500);
    await settle(page, [first.page, late.page]);
    const h = await hash(page);
    expect(await hash(first.page)).toBe(h);
    expect(await hash(late.page)).toBe(h);
    expectNoErrors(errors);
    expectNoErrors(first.errors);
    expectNoErrors(late.errors);
  });

  test('a forced divergence is detected and resynced automatically within one month', async ({ page, context }) => {
    const errors = trackErrors(page);
    const link = await hostGame(page);
    const guest = await joinGame(context, link, 'Ola');
    await guest.page.evaluate(() => {
      const w = window as unknown as { __resyncs: string[]; __resyncAt: number[] };
      w.__resyncs = [];
      w.__resyncAt = [];
      window.__iso!.multiplayer!.session!.on((e) => {
        if (e.type !== 'resynced') return;
        w.__resyncs.push(e.reason);
        w.__resyncAt.push(e.tick);
      });
    });
    expect((await exec(guest.page, 'core.debugDesync', { funds: 7777 })).ok).toBe(true);
    expect(await hash(guest.page)).not.toBe(await hash(page));
    const start = (await state(page)).tick;
    await exec(page, 'core.setSpeed', { speed: 3 });
    await expect.poll(() => guest.page.evaluate(() => (window as unknown as { __resyncs: string[] }).__resyncs.length), { timeout: 30000 }).toBeGreaterThan(0);
    // Detected at the first month start after the divergence; the snapshot is taken when the report
    // arrives (a few ticks of travel at Sprint).
    const found = await guest.page.evaluate(() => (window as unknown as { __resyncAt: number[] }).__resyncAt[0]!);
    expect(found - start).toBeLessThanOrEqual(24 + 8);
    await settle(page, [guest.page]);
    expect(await hash(guest.page)).toBe(await hash(page));
    expect(await guest.page.evaluate(() => (window as unknown as { __resyncs: string[] }).__resyncs[0])).toBe('desync');
    expectNoErrors(errors);
    expectNoErrors(guest.errors);
  });

  test('a guest whose tab is closed comes back with the same player in under 5 s', async ({ page, context }) => {
    const errors = trackErrors(page);
    const link = await hostGame(page);
    const guest = await joinGame(context, link, 'Ola');
    const id = await guest.page.evaluate(() => window.__iso!.multiplayer!.session!.player);
    await guest.page.close();
    await expect.poll(() => page.evaluate((pid) => window.__iso!.multiplayer!.session!.roster.find((r) => r.id === pid)?.online, id), { timeout: 15000 }).toBe(false);
    const t0 = Date.now();
    const back = await joinGame(context, link, 'Ola');
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(await back.page.evaluate(() => window.__iso!.multiplayer!.session!.player)).toBe(id);
    expect(await hash(back.page)).toBe(await hash(page));
    expectNoErrors(errors);
    expectNoErrors(back.errors);
  });

  test('the host loads a saved city into the live session and the guest follows', async ({ page, context }) => {
    const errors = trackErrors(page);
    const link = await hostGame(page);
    const guest = await joinGame(context, link, 'Ola');
    await exec(page, 'transport.build', { kind: 'road', tiles: row(3, 60, 12) });
    expect(await page.evaluate(() => window.__iso!.client.saveTo('shared'))).toBe(true);
    await exec(guest.page, 'transport.build', { kind: 'road', tiles: row(3, 60, 40) });
    await settle(page, [guest.page]);
    expect(await page.evaluate(() => window.__iso!.client.loadFrom('shared'))).toBe(true);
    await expect.poll(() => guest.page.evaluate(() => window.__iso!.client.world.surface.data[40 * 64 + 10]), { timeout: 15000 }).toBe(0);
    await settle(page, [guest.page]);
    expect(await hash(guest.page)).toBe(await hash(page));
    // A guest cannot replace the shared city, but can keep a copy of it.
    expect((await exec(guest.page, 'core.newGame', { size: 64 })).ok).toBe(false);
    expect((await exec(guest.page, 'core.save')).ok).toBe(true);
    expectNoErrors(errors);
    expectNoErrors(guest.errors);
  });

  test('co-op features in the game: players with colours, cursors, chat, roles, speed rules and named notices', async ({ page, context }) => {
    const errors = trackErrors(page);
    const link = await hostGame(page);
    const guest = await joinGame(context, link, 'Ola');
    // Players window with both players and their colours.
    await menu(page, 'multiplayer', 'players');
    await expect(page.locator('.mp-player')).toHaveCount(2);
    await expect(page.locator('.mp-player[data-player="1"] .mp-name')).toHaveText('Ola');
    const colours = await page.locator('.mp-player .mp-dot').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.background));
    expect(new Set(colours).size).toBe(2);
    await expect(page.locator('.mp-badge')).toContainText('Hosting');
    await expect(guest.page.locator('.mp-badge')).toContainText('Connected');
    // The guest's cursor shows on the host's map with their name.
    await lookAt(guest.page, 30, 30);
    await lookAt(page, 30, 30);
    const p = await tilePx(guest.page, 30, 30);
    await guest.page.mouse.move(p.x, p.y);
    await guest.page.mouse.move(p.x + 4, p.y + 2);
    await expect(page.locator('.mp-cursor[data-player="1"]')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.mp-cursor[data-player="1"] .mp-cursor-label')).toContainText('Ola');
    // Chat, outside the simulation.
    await menu(guest.page, 'multiplayer', 'chat');
    await guest.page.fill('.mp-chat-input', 'Hello from Ola');
    await guest.page.press('.mp-chat-input', 'Enter');
    await expect.poll(() => page.evaluate(() => window.__iso!.multiplayer!.chatLog.map((m) => m.text))).toContain('Hello from Ola');
    // A building by the guest makes a notice that names them.
    expect((await exec(guest.page, 'core.placeStructure', { key: 'services.police', x: 30, y: 30 })).ok).toBe(true);
    await expect(page.locator('.iso-ticker-text')).toContainText('Ola opened the', { timeout: 10000 });
    await shot(page, '19-multiplayer-host');
    await shot(guest.page, '20-multiplayer-guest');
    // Speed: the host decides by default; the room can open it up.
    expect((await exec(guest.page, 'core.setSpeed', { speed: 2 })).ok).toBe(false);
    await page.selectOption('[data-mp-option="speed"]', 'anyone');
    await expect.poll(() => guest.page.evaluate(() => window.__iso!.multiplayer!.session!.options.speed)).toBe('anyone');
    expect((await exec(guest.page, 'core.setSpeed', { speed: 2 })).ok).toBe(true);
    await expect.poll(async () => (await state(page)).speed).toBe(2);
    // Roles: the host makes the guest a viewer, who can then not build.
    await page.selectOption('[data-mp-role="1"]', 'viewer');
    await expect.poll(() => guest.page.evaluate(() => window.__iso!.multiplayer!.session!.role)).toBe('viewer');
    expect(await exec(guest.page, 'transport.build', { kind: 'road', tiles: row(2, 9, 2) })).toEqual({ ok: false, error: 'Viewers cannot change the city' });
    await settle(page, [guest.page]);
    expect(await hash(guest.page)).toBe(await hash(page));
    expectNoErrors(errors);
    expectNoErrors(guest.errors);
  });
});
