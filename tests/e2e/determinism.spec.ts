/**
 * Cross-browser determinism (docs/MULTIPLAYER_PLAN.md step 0.6). Lockstep multiplayer runs
 * the simulation in every player's browser, so Chromium, Firefox and WebKit must compute
 * bit-identical states. The scenario's command log (produced in Node by
 * tests/soak/determinism.soak.ts) is replayed through the real worker, and the state hash at
 * every year start must equal the Node hash in the golden file.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { ScenarioGolden } from '../determinism/scenario';
import { expectNoErrors, trackErrors } from './helpers';

const golden = JSON.parse(readFileSync(new URL('./determinism.golden.json', import.meta.url), 'utf8')) as ScenarioGolden;

test.describe('determinism', () => {
  test('50 years with disasters give the golden hash every year in this browser', async ({ page, browserName }) => {
    test.setTimeout(900000);
    const errors = trackErrors(page);
    await page.goto('/sim.html');
    await page.waitForFunction(() => window.__sim !== undefined, null, { timeout: 60000 });
    await page.evaluate(() => window.__sim!.ready);
    const hashes = await page.evaluate(async (g) => {
      const sim = window.__sim!.client;
      const run = async (name: string, payload?: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }> =>
        sim.exec({ name, undoable: false, when: 'any' }, payload) as Promise<{ ok: boolean; data?: unknown; error?: string }>;
      // Ticks only advance through core.step here (the game is paused), so the replay counts them itself.
      let now = 0;
      const stepTo = async (t: number): Promise<void> => {
        if (t <= now) return;
        const r = await run('core.step', { ticks: t - now });
        if (!r.ok) throw new Error(`core.step failed: ${r.error}`);
        now = (r.data as { tick: number }).tick;
      };
      await run('core.setSpeed', { speed: 0 });
      await run('core.newGame', g.newGame);
      const out: string[] = [];
      let k = 0;
      for (let year = 0; year <= g.years; year++) {
        const target = year * 288;
        // Commands of earlier ticks, each at its own tick.
        while (k < g.log.length && g.log[k]!.tick < target) {
          await stepTo(g.log[k]!.tick);
          await run(g.log[k]!.name, g.log[k]!.payload);
          // Founding starts the clock (time-controls); the replay keeps it stopped and steps by hand.
          if (g.log[k]!.name === 'core.found') await run('core.setSpeed', { speed: 0 });
          k++;
        }
        await stepTo(target);
        out.push((await run('core.hash')).data as string);
      }
      return out;
    }, golden);
    console.log(`${browserName}: ${hashes.length} yearly hashes, last ${hashes.at(-1)}`);
    for (let y = 0; y < golden.hashes.length; y++) expect(hashes[y], `${browserName}, year ${y}`).toBe(golden.hashes[y]);
    expectNoErrors(errors);
  });
});
