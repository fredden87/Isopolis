/**
 * End-to-end tests against the production build (`npm run test:e2e` builds and serves it).
 * They drive the real UI with the mouse and keyboard and check the simulation's answers.
 */
import { expect, test } from '@playwright/test';
import { clickTile, dragTiles, exec, expectNoErrors, hash, lookAt, menu, open, pickTool, shot, state, stepMonths, structureKeys, trackErrors } from './helpers';

test.describe('Isopolis', () => {
  test('a new city is set up in the New City dialog and founded', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?quality=low');
    const dialog = page.locator('.iso-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('New City');
    expect((await state(page)).founded).toBe(false);
    await dialog.locator('input.iso-input').first().fill('Brackwater');
    const before = await hash(page);
    await dialog.getByRole('button', { name: 'Regenerate' }).click();
    await expect.poll(() => hash(page)).not.toBe(before);
    await shot(page, '01-new-city-dialog');
    await dialog.getByRole('button', { name: 'Found city' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await state(page)).founded).toBe(true);
    const s = await state(page);
    expect(s.name).toBe('Brackwater');
    expect(s.funds).toBeGreaterThan(0);
    await expect(page.locator('.iso-statusbar')).toContainText('Brackwater');
    // The clock runs after founding.
    await expect.poll(async () => (await state(page)).tick, { timeout: 15000 }).toBeGreaterThan(0);
    expectNoErrors(errors);
  });

  test('roads, a plant, power lines and zones are built with the mouse and a town grows', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page);
    await page.keyboard.press('Space'); // pause while building
    await lookAt(page, 30, 30, 28);
    const funds0 = (await state(page)).funds;

    // Road with the hotkey and a drag.
    await page.keyboard.press('KeyR');
    await dragTiles(page, 22, 30, 40, 30);
    const surface = (x: number, y: number): Promise<number> =>
      page.evaluate(([tx, ty]) => window.__iso!.client.world.surface.data[window.__iso!.client.world.idx(tx!, ty!)]!, [x, y] as const);
    expect(await surface(30, 30)).toBe(10);
    expect((await state(page)).funds).toBeLessThan(funds0);

    // Undo and redo the road.
    await page.keyboard.press('Control+KeyZ');
    await expect.poll(() => surface(30, 30)).toBe(0);
    expect((await state(page)).funds).toBe(funds0);
    await dragTiles(page, 22, 30, 40, 30);
    expect(await surface(30, 30)).toBe(10);

    // A coal plant from the toolbar flyout.
    await pickTool(page, 'power', 'power.coal');
    await clickTile(page, 24, 25);
    await expect.poll(async () => (await structureKeys(page))['power.coal'] ?? 0).toBe(1);

    // Zones: residential north of the road, commercial and industrial south of it.
    await page.keyboard.press('KeyZ');
    await dragTiles(page, 28, 27, 39, 29);
    await page.keyboard.press('KeyX');
    await dragTiles(page, 28, 31, 32, 33);
    await page.keyboard.press('KeyC');
    await dragTiles(page, 33, 31, 39, 33);
    const zoneAt = (x: number, y: number): Promise<number> =>
      page.evaluate(([tx, ty]) => window.__iso!.client.world.layer('zoning.zone').data[window.__iso!.client.world.idx(tx!, ty!)]!, [x, y] as const);
    expect(await zoneAt(30, 28)).toBe(1);
    expect(await zoneAt(30, 32)).toBe(3);
    expect(await zoneAt(36, 32)).toBe(5);

    // Power line from the plant into the residential zone and across the road.
    // The plant covers tiles 23-26 x 24-27; the zone starts at x = 28.
    await page.keyboard.press('KeyL');
    await dragTiles(page, 27, 27, 28, 27);
    await dragTiles(page, 28, 29, 28, 31);
    await page.keyboard.press('Escape');
    await expect(page.locator('.iso-status-slot[data-slot="date"]')).not.toContainText('not founded');
    await shot(page, '02-first-town-built');

    await stepMonths(page, 18);
    // January passed: the budget review opened by itself (auto-budget is off by default).
    const review = page.locator('.iso-window[data-window="budget"]');
    await expect(review).toBeVisible();
    await review.locator('.iso-window-close').click();
    await expect.poll(async () => (await structureKeys(page))['zoning.res'] ?? 0).toBeGreaterThan(5);
    const keys = await structureKeys(page);
    expect(keys['zoning.com'] ?? 0).toBeGreaterThan(0);
    expect(keys['zoning.ind'] ?? 0).toBeGreaterThan(0);
    await expect(page.locator('.iso-status-slot[data-slot="pop"]')).not.toHaveText(/^\s*0\s*$/);
    await shot(page, '03-town-grown');

    // The Inspect tool reports on a tile.
    await page.keyboard.press('KeyI');
    await clickTile(page, 25, 26);
    await expect(page.locator('.iso-window[data-window="query"]')).toContainText('Coal Plant');
    expectNoErrors(errors);
  });

  test('the budget window changes taxes and ordinances', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page);
    await menu(page, 'windows', 'budget');
    const win = page.locator('.iso-window[data-window="budget"]');
    await expect(win).toBeVisible();
    const slider = win.locator('[data-tax="r"] input[type=range]');
    await slider.focus();
    for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
    await slider.dispatchEvent('change');
    const taxes = (): Promise<number> =>
      page.evaluate(() => (window.__iso!.client.sim.models as unknown as { values: Map<string, { taxes: { r: number } }> }).values.get('budget.state')!.taxes.r);
    await expect.poll(taxes).toBe(10);
    const ordinance = win.locator('[data-ordinance="watchGroups"] input[type=checkbox]');
    await ordinance.check();
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window.__iso!.client.sim.models as unknown as { values: Map<string, { ordinances: Array<{ key: string; on: boolean }> }> }).values
            .get('budget.state')!
            .ordinances.find((o) => o.key === 'watchGroups')!.on,
        ),
      )
      .toBe(true);
    await shot(page, '04-budget-window');
    // The window is draggable and closable.
    await win.locator('.iso-window-close').click();
    await expect(win).toBeHidden();
    expectNoErrors(errors);
  });

  test('a fire can be started from the Disasters menu and burns buildings', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?demo&quality=low');
    await page.evaluate(() => {
      window.__iso!.client.ui.windows.closeAll();
      window.__iso!.client.ui.dialogs.closeAll();
    });
    const centre = await page.evaluate(() => {
      // A residential building near the middle of the city.
      const c = window.__iso!.client;
      let best = { x: 64, y: 64, d: 1e9 };
      for (const s of c.world.structures.values()) {
        if (s.key !== 'zoning.res') continue;
        const d = Math.abs(s.x - 64) + Math.abs(s.y - 62);
        if (d < best.d) best = { x: s.x, y: s.y, d };
      }
      return best;
    });
    await lookAt(page, centre.x, centre.y, 56);
    await menu(page, 'disasters', 'trigger-fire');
    await clickTile(page, centre.x, centre.y);
    const burning = (): Promise<number> =>
      page.evaluate(() => {
        let n = 0;
        for (const v of window.__iso!.client.world.layer('disasters.fire').data) if (v > 0) n++;
        return n;
      });
    await expect.poll(burning, { timeout: 15000 }).toBeGreaterThan(0);
    await exec(page, 'core.setSpeed', { speed: 2 });
    await page.waitForTimeout(2500);
    await shot(page, '10-disaster-fire');
    expect(await burning()).toBeGreaterThan(0);
    await expect(page.locator('.iso-ticker')).toContainText(/fire/i);
    expectNoErrors(errors);
  });

  test('save, reload the page, load: the city is identical; export and import too', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page);
    await exec(page, 'transport.build', { kind: 'road', tiles: Array.from({ length: 20 }, (_, k) => 30 * 64 + 20 + k) });
    await exec(page, 'core.placeStructure', { key: 'power.coal', x: 22, y: 24 });
    await exec(page, 'zoning.zone', { zone: 1, tiles: [28 * 64 + 26, 28 * 64 + 27, 29 * 64 + 26, 29 * 64 + 27] });
    await exec(page, 'core.setSpeed', { speed: 0 });
    await stepMonths(page, 7);
    const before = await hash(page);
    const stateBefore = await state(page);

    await menu(page, 'file', 'saveAs');
    const prompt = page.locator('.iso-modal');
    await prompt.locator('input').fill('E2E slot');
    await prompt.getByRole('button', { name: 'OK' }).click();
    await expect(page.locator('.iso-toast')).toContainText('Saved');

    const exported = await page.evaluate(() => window.__iso!.client.exportJson());
    expect(exported!.length).toBeGreaterThan(1000);

    await page.reload();
    await page.waitForFunction(() => window.__iso !== undefined);
    await page.evaluate(() => window.__iso!.ready);
    await exec(page, 'core.setSpeed', { speed: 0 });
    expect(await hash(page)).not.toBe(before);
    await menu(page, 'file', 'load');
    const row = page.locator('.iso-modal [data-slot="E2E slot"]');
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Load' }).click();
    await expect.poll(() => hash(page)).toBe(before);
    const stateAfter = await state(page);
    expect(stateAfter.tick).toBe(stateBefore.tick);
    expect(stateAfter.funds).toBe(stateBefore.funds);
    expect((await structureKeys(page))['power.coal']).toBe(1);

    // Import of the exported JSON into a fresh city gives the same state again.
    await exec(page, 'core.newGame', { size: 64, seed: 99 });
    expect(await hash(page)).not.toBe(before);
    expect(await page.evaluate((text) => window.__iso!.client.importJson(text!), exported)).toBe(true);
    expect(await hash(page)).toBe(before);
    // A broken file is refused without damage.
    expect(await page.evaluate(() => window.__iso!.client.importJson('{"format":"nope"}'))).toBe(false);
    expect(await hash(page)).toBe(before);
    // So is a well-formed save whose content is damaged: the running city survives.
    const damaged = await page.evaluate((text) => {
      const save = JSON.parse(text!) as { core: { structures: { list: Array<{ x: number }> } } };
      save.core.structures.list[0]!.x = 9999;
      return window.__iso!.client.importJson(JSON.stringify(save));
    }, exported);
    expect(damaged).toBe(false);
    expect(await hash(page)).toBe(before);
    expect((await structureKeys(page))['power.coal']).toBe(1);

    // A new city does not inherit the save slot: Ctrl+S asks for a name instead of overwriting "E2E slot".
    expect(await page.evaluate(() => window.__iso!.client.loadFrom('E2E slot'))).toBe(true);
    expect(await page.evaluate(() => window.__iso!.client.currentSlot)).toBe('E2E slot');
    await exec(page, 'core.newGame', { size: 64, seed: 5 });
    await expect.poll(() => page.evaluate(() => window.__iso!.client.currentSlot)).toBeNull();
    await page.evaluate(() => window.__iso!.client.ui.dialogs.closeAll());
    await page.locator('.iso-canvas').click({ position: { x: 700, y: 300 }, button: 'right' });
    await page.keyboard.press('Control+KeyS');
    const saveAs = page.locator('.iso-modal');
    await expect(saveAs).toContainText('Save city as');
    await saveAs.getByRole('button', { name: 'Cancel' }).click();
    const slot = await page.evaluate(async () => (await window.__iso!.client.saves.read('E2E slot'))!.core.tick);
    expect(slot).toBe(stateBefore.tick);
    expectNoErrors(errors);
  });

  test('autosave writes a slot every in-game year', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page);
    await exec(page, 'core.setSpeed', { speed: 0 });
    await stepMonths(page, 12);
    await expect
      .poll(async () => (await page.evaluate(() => window.__iso!.client.saves.list())).map((s) => s.slot), { timeout: 15000 })
      .toContain('Autosave');
    expectNoErrors(errors);
  });

  test('the demo city loads; rotation, zoom, overlays, underground and night all render', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?autostart&size=64&seed=7&quality=high');
    await menu(page, 'file', 'demo');
    await page.locator('.iso-modal').getByRole('button', { name: 'Load demo' }).click();
    await expect.poll(async () => (await state(page)).name, { timeout: 60000 }).toBe('Larkspur Bay');
    const residents = await page.evaluate(() => {
      let n = 0;
      for (const s of window.__iso!.client.world.structures.values()) if (s.key !== 'services.prison') n += s.pop;
      return n;
    });
    expect(residents).toBeGreaterThanOrEqual(30000);
    expect(residents).toBeLessThanOrEqual(50000);
    await page.evaluate(() => {
      const c = window.__iso!.client;
      c.ui.windows.closeAll();
      c.ui.dialogs.closeAll();
      c.settings.set('dayNight', false);
      // The city keeps running through this test. Without this the January budget review can open
      // in the middle of the view, cover the screenshots and take the mouse wheel events below.
      c.settings.set('autoBudget', true);
    });
    await lookAt(page, 64, 62, 14);
    await shot(page, '05-demo-city-overview');
    await lookAt(page, 64, 62, 28);
    await shot(page, '06-demo-city-day');
    await lookAt(page, 64, 62, 56);
    await shot(page, '07-demo-city-close');

    // Rotate with the keyboard: four quarter turns come back to the start.
    const rotation = (): Promise<number> => page.evaluate(() => window.__iso!.client.render.camera.rotation);
    expect(await rotation()).toBe(0);
    await page.keyboard.press('KeyE');
    expect(await rotation()).toBe(1);
    await page.waitForTimeout(700);
    await shot(page, '08-demo-city-rotated');
    for (let k = 0; k < 3; k++) await page.keyboard.press('KeyE');
    expect(await rotation()).toBe(0);
    await page.keyboard.press('KeyQ');
    expect(await rotation()).toBe(3);
    await page.keyboard.press('KeyE');

    // Zoom: keys step between the three levels, the wheel too.
    const zoomLevel = (): Promise<number> => page.evaluate(() => window.__iso!.client.render.camera.zoomLevel);
    await page.keyboard.press('Minus');
    expect(await zoomLevel()).toBe(1);
    await page.keyboard.press('Minus');
    expect(await zoomLevel()).toBe(0);
    await page.keyboard.press('Equal');
    expect(await zoomLevel()).toBe(1);
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, -120);
    expect(await zoomLevel()).toBe(2);
    await page.mouse.wheel(0, 120);
    expect(await zoomLevel()).toBe(1);

    // Overlays with their legends.
    await lookAt(page, 64, 62, 28);
    for (const id of ['power', 'water', 'traffic', 'pollution', 'crime', 'landValue', 'zones', 'density', 'police', 'fire', 'health', 'education']) {
      await page.evaluate((o) => window.__iso!.client.render.overlays.set(o), id);
      await expect(page.locator('.iso-legend')).toBeVisible();
      if (['power', 'traffic', 'pollution', 'zones', 'police'].includes(id)) {
        await page.waitForTimeout(500);
        await shot(page, `11-overlay-${id}`);
      }
    }
    await page.evaluate(() => window.__iso!.client.render.overlays.set(null));
    await expect(page.locator('.iso-legend')).toBeHidden();

    // Underground view.
    await page.keyboard.press('KeyU');
    expect(await page.evaluate(() => window.__iso!.client.render.underground)).toBe(true);
    await shot(page, '12-underground');
    await page.keyboard.press('KeyU');

    // Night.
    await page.evaluate(() => {
      const c = window.__iso!.client;
      c.settings.set('dayNight', true);
      c.render.lighting.timeOfDay = 0.02;
    });
    await page.waitForTimeout(600);
    await shot(page, '09-demo-city-night');
    expect(await page.evaluate(() => window.__iso!.client.render.lighting.night)).toBeGreaterThan(0.8);

    // Every information window opens.
    await page.evaluate(() => window.__iso!.client.settings.set('dayNight', false));
    for (const id of ['budget', 'graphs', 'population', 'industry', 'neighbors', 'map', 'newspaper']) {
      await page.evaluate((w) => window.__iso!.client.ui.windows.open(w), id);
      await expect(page.locator(`.iso-window[data-window="${id}"]`)).toBeVisible();
    }
    await shot(page, '13-windows');
    expectNoErrors(errors);
  });

  test('every toolbar tool can be selected and used, and every disaster runs, without errors', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?autostart&size=64&seed=7&year=2060&difficulty=0&quality=low');
    await exec(page, 'core.setSpeed', { speed: 0 });
    await page.evaluate(() => window.__iso!.client.settings.set('autoBudget', true));
    await lookAt(page, 32, 32, 28);
    const tools = await page.evaluate(() => window.__iso!.client.ui.toolbar.toolIds());
    expect(tools.length).toBeGreaterThan(55);
    let used = 0;
    for (const id of tools) {
      if (id.startsWith('view.') || id.startsWith('camera.')) continue;
      const selected = await page.evaluate((t) => window.__iso!.client.ui.toolbar.selectTool(t), id);
      if (!selected) continue; // locked (needs residents or a milestone)
      const active = await page.evaluate(() => window.__iso!.client.ui.tools.active?.id ?? null);
      if (active === null) continue; // an action button (opens a window)
      // Hover, click and drag somewhere new each time.
      const x = 14 + ((used * 7) % 36);
      const y = 14 + ((used * 11) % 36);
      const p = await page.evaluate(
        ([tx, ty]) => {
          const c = window.__iso!.client;
          const v = c.render.camera.project(c.render.tileCenter(c.world.idx(tx!, ty!)));
          const r = c.ui.canvas.getBoundingClientRect();
          return { x: r.left + v.x, y: r.top + v.y };
        },
        [x, y] as const,
      );
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(p.x + 40, p.y + 20, { steps: 3 });
      await page.mouse.up();
      used++;
    }
    expect(used).toBeGreaterThan(40);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__iso!.client.ui.windows.closeAll());
    await shot(page, '15-after-using-every-tool');

    // A small powered town so the disasters have something to act on.
    await exec(page, 'core.newGame', { size: 64, seed: 7, startYear: 2060, difficulty: 0, terrain: { flat: true } });
    await exec(page, 'core.found');
    await exec(page, 'core.setSpeed', { speed: 0 });
    const row = (x0: number, x1: number, y: number): number[] => Array.from({ length: x1 - x0 + 1 }, (_, k) => y * 64 + x0 + k);
    await exec(page, 'transport.build', { kind: 'road', tiles: row(10, 50, 30) });
    // Bonds pay for the expensive plants.
    for (let k = 0; k < 6; k++) expect((await exec(page, 'budget.issueBond')).ok).toBe(true);
    const must = async (name: string, payload: unknown): Promise<void> => {
      const r = await exec(page, name, payload);
      expect(r.ok, `${name} ${JSON.stringify(payload)}: ${r.error ?? ''}`).toBe(true);
    };
    const zone = (x: number, y: number, w: number, h: number): number[] => {
      const out: number[] = [];
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) out.push(yy * 64 + xx);
      return out;
    };
    // Plant (12-15 x 24-27) -> line -> fire station -> police station -> line -> housing (x >= 30).
    await must('core.placeStructure', { key: 'power.nuclear', x: 12, y: 24 });
    await must('power.line', { tiles: row(16, 23, 27) });
    await must('core.placeStructure', { key: 'services.fire', x: 24, y: 27 });
    await must('core.placeStructure', { key: 'services.police', x: 26, y: 27 });
    await must('power.line', { tiles: row(28, 29, 27) });
    await must('zoning.zone', { zone: 2, tiles: zone(30, 26, 16, 4) });
    // South of the road: the airport (30-35 x 32-35) and industry, powered across the road at x = 36.
    await must('core.placeStructure', { key: 'ports.airport', x: 30, y: 32 });
    await must('zoning.zone', { zone: 6, tiles: zone(38, 31, 10, 4) });
    await must('power.line', { tiles: [29, 30, 31, 32, 33].map((y) => y * 64 + 36) });
    await must('power.line', { tiles: [33 * 64 + 37] });
    // The orbital receiver (40-43 x 20-23), joined to the housing by one line tile.
    await must('core.placeStructure', { key: 'power.orbital', x: 40, y: 21 });
    await must('power.line', { tiles: [25 * 64 + 41] });
    await stepMonths(page, 14);
    await lookAt(page, 30, 30, 28);
    // The air crash and the beam misfire need a working airport and receiver, so they come before the meltdown takes the power away.
    const kinds = ['airCrash', 'beamMisfire', 'fire', 'riot', 'tornado', 'earthquake', 'flood', 'cyclone', 'mossback', 'meltdown'];
    const started: string[] = [];
    for (const kind of kinds) {
      const r = await exec(page, 'disasters.trigger', { kind, tile: 28 * 64 + 34 });
      if (r.ok) started.push(kind);
      await exec(page, 'disasters.dispatch', { unit: 'fire', tile: 28 * 64 + 34 });
      await exec(page, 'disasters.dispatch', { unit: 'police', tile: 28 * 64 + 36 });
      await exec(page, 'core.step', { ticks: 8 });
      await page.waitForTimeout(250);
      if (kind === 'tornado') await shot(page, '16-disaster-tornado');
      if (kind === 'mossback') await shot(page, '17-disaster-mossback');
    }
    // Disasters that need nothing special must always start; the map has no coast, so flood, cyclone and Mossback may be refused.
    for (const kind of ['fire', 'tornado', 'earthquake', 'meltdown', 'beamMisfire', 'airCrash']) expect(started, `started: ${started.join(', ')}`).toContain(kind);
    await stepMonths(page, 6);
    await shot(page, '18-after-the-disasters');
    expectNoErrors(errors);
  });

  test('ten simulated years of the demo city at full speed stay responsive and error free', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?demo&quality=medium');
    await page.evaluate(() => {
      const c = window.__iso!.client;
      c.ui.windows.closeAll();
      c.ui.dialogs.closeAll();
      c.settings.set('autoBudget', true);
      c.render.resetStats();
    });
    const year0 = (await state(page)).year;
    await exec(page, 'core.setSpeed', { speed: 4 });
    await expect.poll(async () => (await state(page)).year, { timeout: 150000, intervals: [1000] }).toBeGreaterThanOrEqual(year0 + 10);
    await exec(page, 'core.setSpeed', { speed: 0 });
    const perf = await page.evaluate(() => {
      const c = window.__iso!.client;
      const model = (c.sim.models as unknown as { values: Map<string, { tickMs: number }> }).values.get('core.perf');
      return { tickMs: model?.tickMs ?? 0, fps: c.render.stats.fps, triangles: c.render.stats.triangles, drawCalls: c.render.stats.drawCalls };
    });
    console.log(`demo city at Warp speed: ${perf.tickMs.toFixed(2)} ms per tick, ${perf.fps.toFixed(1)} fps (software GL), ${perf.triangles} triangles, ${perf.drawCalls} draw calls`);
    expect(perf.tickMs).toBeLessThan(16);
    await page.evaluate(() => window.__iso!.client.ui.dialogs.closeAll());
    await shot(page, '14-demo-ten-years-later');
    expectNoErrors(errors);
  });
});
