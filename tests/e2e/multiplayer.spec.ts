/**
 * Two players on the city server (docs/MULTIPLAYER_SERVER_PLAN.md step 4.6), against the real
 * `vite preview` (playwright.config.ts starts it with the server inside, cities in a fresh
 * temporary directory). Pages in two browser contexts, as two browsers would be: one hosts its city
 * on the server from the Multiplayer menu, the other opens the invite link; both build and chat;
 * the second closes its tab and reopens the link (back as the same player). Once over WebRTC (the
 * default) and once with `?mptransport=ws`. Plus a static host without the server.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { exec, expectNoErrors, menu, open, shot, trackErrors, type Errors } from './helpers';

const row = (x0: number, x1: number, y: number): number[] => Array.from({ length: x1 - x0 + 1 }, (_, k) => y * 64 + x0 + k);

interface Mp {
  status: string;
  player: number;
  color: string;
  role: string;
  transport: string;
  online: number;
}

function mp(page: Page): Promise<Mp | null> {
  return page.evaluate(() => {
    const s = window.__iso?.multiplayer?.session;
    if (!s) return null;
    return { status: s.status, player: s.player, color: s.color, role: s.role, transport: s.transportKind, online: s.roster.filter((r) => r.online).length };
  });
}

/** Hosts the page's city on the server through the Multiplayer menu; returns the invite link. */
async function hostOnServer(page: Page): Promise<string> {
  await menu(page, 'multiplayer', 'server');
  await expect(page.locator('[data-mp-server="reachable"]')).toBeVisible({ timeout: 15000 });
  await page.locator('.iso-modal-name, .iso-modal input.iso-input').first().fill('Mira');
  await page.getByRole('button', { name: 'Host this city on the server' }).click();
  const input = page.locator('input.mp-link');
  await expect(input).toBeVisible({ timeout: 30000 });
  const link = await input.inputValue();
  await page.getByRole('button', { name: 'Close' }).click();
  return link;
}

async function openLink(browser: Browser, link: string, name: string, extra = ''): Promise<{ page: Page; errors: Errors; close(): Promise<void>; reopen(): Promise<Page> }> {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const go = async (): Promise<Page> => {
    const page = await context.newPage();
    const url = new URL(link);
    await page.goto(`/${url.search}&quality=low&name=${name}${extra}`);
    await page.waitForFunction(() => window.__iso !== undefined, null, { timeout: 60000 });
    await page.evaluate(() => window.__iso!.ready);
    await page.waitForFunction(() => window.__iso!.multiplayer!.session?.status === 'joined', null, { timeout: 30000 });
    return page;
  };
  let page = await go();
  const errors = trackErrors(page);
  return {
    get page() {
      return page;
    },
    errors,
    close: () => context.close(),
    reopen: async () => {
      // As a user closes a tab: the page's unload handlers run.
      await page.close({ runBeforeUnload: true });
      await page.waitForEvent('close');
      page = await go();
      return page;
    },
  };
}

function cases(transport: 'WebRTC' | 'WebSocket', extra: string): void {
  test(`host a city, join it with the invite link, build from both pages, chat, close and reopen a tab (${transport})`, async ({ page, browser }) => {
    const errors = trackErrors(page);
    await open(page, `?autostart&size=64&seed=7&flat&quality=low${extra}`);
    await exec(page, 'core.setSpeed', { speed: 0 });
    // Something built in single player goes onto the server with the city.
    expect((await exec(page, 'transport.build', { kind: 'road', tiles: row(5, 40, 20) })).ok).toBe(true);
    const link = await hostOnServer(page);
    expect(link).toMatch(/[?&]city=[0-9a-f]{32}$/);
    await expect.poll(async () => (await mp(page))?.status).toBe('joined');
    const host = (await mp(page))!;
    expect(host.role).toBe('owner');
    expect(host.transport).toBe(transport);
    expect(await page.evaluate(() => window.__iso!.client.world.surface.data[20 * 64 + 10])).not.toBe(0);

    const guest = await openLink(browser, link, 'Ola', extra);
    const g = (await mp(guest.page))!;
    expect(g.role).toBe('builder');
    expect(g.transport).toBe(transport);
    expect(await guest.page.evaluate(() => window.__iso!.client.world.surface.data[20 * 64 + 10])).not.toBe(0);
    await expect.poll(async () => (await mp(page))?.online).toBe(2);
    await expect(page.locator('.mp-badge[data-transport]')).toContainText(transport);

    // Both build; each page shows the other's work (nothing is simulated in the pages).
    expect((await exec(guest.page, 'transport.build', { kind: 'road', tiles: row(5, 40, 30) })).ok).toBe(true);
    expect((await exec(page, 'zoning.zone', { zone: 1, tiles: [...row(6, 30, 21), ...row(6, 30, 22)] })).ok).toBe(true);
    expect((await exec(guest.page, 'core.placeStructure', { key: 'power.coal', x: 42, y: 21 })).ok).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__iso!.client.world.surface.data[30 * 64 + 20])).not.toBe(0);
    await expect.poll(() => guest.page.evaluate(() => window.__iso!.client.world.layers.get('zoning.zone')?.data[21 * 64 + 10] ?? 0)).toBe(1);
    await expect.poll(() => page.evaluate(() => [...window.__iso!.client.world.structures.values()].some((s) => s.key === 'power.coal'))).toBe(true);
    if (transport === 'WebRTC') {
      await shot(page, '19-multiplayer-host');
      await shot(guest.page, '20-multiplayer-guest');
    }

    // Chat, through the chat window on the guest's page.
    await guest.page.keyboard.press('Enter');
    const chat = guest.page.locator('.mp-chat-input');
    await expect(chat).toBeVisible();
    await chat.fill('Hello from Ola');
    await chat.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__iso!.multiplayer!.chatLog.map((m) => m.text))).toContain('Hello from Ola');

    // The guest closes the tab and opens the link again: the same player, colour and role.
    const reopened = await guest.reopen();
    const again = (await mp(reopened))!;
    expect(again.player).toBe(g.player);
    expect(again.color).toBe(g.color);
    expect(again.role).toBe('builder');
    await expect.poll(async () => (await mp(page))?.online).toBe(2);
    expect(await reopened.evaluate(() => window.__iso!.client.world.surface.data[30 * 64 + 20])).not.toBe(0);
    expect((await exec(reopened, 'core.undo', undefined)).ok, 'the reopened page can undo its own last build').toBe(true);

    expectNoErrors(errors);
    expectNoErrors(guest.errors);
    await guest.close();
  });
}

test.describe('city server', () => {
  cases('WebRTC', '');
  cases('WebSocket', '&mptransport=ws');

  test('a static host without the server plays single player and says the city server is unreachable', async ({ page }) => {
    const errors = trackErrors(page);
    // As a static host answers: the game's files, and nothing at /mp.
    await page.route('**/mp/**', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<h1>Not found</h1>' }));
    await open(page);
    expect((await exec(page, 'transport.build', { kind: 'road', tiles: row(5, 20, 10) })).ok).toBe(true);
    await menu(page, 'multiplayer', 'server');
    await expect(page.locator('[data-mp-server="unreachable"]')).toContainText('unreachable');
    await expect(page.getByRole('button', { name: 'Join the shared city' })).toBeDisabled();
    // The browser reports the 404 of the health check itself; nothing else may fail.
    errors.list = errors.list.filter((e) => !/status of 404/.test(e));
    expectNoErrors(errors);
  });
});
