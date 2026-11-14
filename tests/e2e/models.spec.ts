/**
 * End-to-end tests of the crafted models (docs/BLENDER_ASSETS_PLAN.md): the two model sets, the
 * switch between them while playing, the fallback for a missing file and the levels of detail.
 */
import { expect, test, type Page } from '@playwright/test';
import { clickTile, expectNoErrors, lookAt, menu, open, trackErrors } from './helpers';

interface Cost {
  triangles: number;
  instances: number;
  pools: number;
  models: number;
}

/** A model file: `x.glb-<hash>.gz` in the production build the tests run against, `x.glb` on a dev server. */
const MODEL_URL = /\.glb(-[\w-]+\.gz)?$/;

/** Scene cost of the instanced models once every pack has loaded and one frame was drawn. */
async function cost(page: Page, prefix = ''): Promise<Cost> {
  return page.evaluate(async (p) => {
    const r = window.__iso!.client.render;
    await r.assets.whenIdle();
    r.renderNow();
    return r.pools.cost(p);
  }, prefix);
}

test.describe('crafted models', () => {
  test('the Options menu switches between crafted and classic models while playing', async ({ page }) => {
    const errors = trackErrors(page);
    // The gallery holds every model, so the two sets always differ there.
    await open(page, '?gallery&quality=high&models=crafted');
    const crafted = await cost(page);
    expect(await page.evaluate(() => window.__iso!.client.render.assets.size)).toBeGreaterThan(0);
    await menu(page, 'options', 'models-classic');
    await expect.poll(() => page.evaluate(() => window.__iso!.client.render.assets.mode)).toBe('classic');
    const classic = await cost(page);
    // The same structures in the same pools, drawn from other geometry.
    expect(classic.instances).toBe(crafted.instances);
    expect(classic.pools).toBe(crafted.pools);
    expect(classic.triangles).not.toBe(crafted.triangles);
    await menu(page, 'options', 'models-crafted');
    await expect.poll(() => page.evaluate(() => window.__iso!.client.render.assets.mode)).toBe('crafted');
    expect(await cost(page)).toEqual(crafted);
    // A page opened with ?models=classic draws exactly what the switch produced.
    await open(page, '?gallery&quality=high&models=classic');
    expect(await cost(page)).toEqual(classic);
    // In a running city the switch keeps every instance and logs nothing.
    // (Zone buildings only: traffic comes and goes while the city runs.)
    await open(page, '?demo&quality=medium&models=crafted');
    const city = await cost(page, 'zb:');
    await menu(page, 'options', 'models-classic');
    await expect.poll(() => page.evaluate(() => window.__iso!.client.render.assets.mode)).toBe('classic');
    const classicCity = await cost(page, 'zb:');
    expect(classicCity.instances).toBe(city.instances);
    expect(classicCity.pools).toBe(city.pools);
    expect(classicCity.triangles).not.toBe(city.triangles);
    await menu(page, 'options', 'models-crafted');
    expect(await cost(page, 'zb:')).toEqual(city);
    expectNoErrors(errors);
  });

  test('missing model files fall back to the procedural models with a warning, not an error', async ({ page }) => {
    const errors = trackErrors(page);
    const warnings: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'warning') warnings.push(m.text());
    });
    await open(page, '?demo&quality=medium&models=classic');
    const classic = await cost(page);
    let blocked = 0;
    await page.route(MODEL_URL, (route) => {
      blocked++;
      return route.fulfill({ status: 404, body: 'gone' });
    });
    await open(page, '?demo&quality=medium&models=crafted');
    const fallback = await cost(page);
    expect(blocked).toBeGreaterThan(0);
    expect(warnings.filter((w) => w.includes('using the procedural model')).length).toBe(blocked);
    // Without any file the crafted city is the classic city: no hole anywhere.
    expect(fallback).toEqual(classic);
    // A 404 is logged by the browser as a failed resource; nothing else may be an error.
    expect(errors.list.filter((e) => !e.includes('404'))).toEqual([]);
  });

  test('the models are downloaded compressed, inside the download budget', async ({ page }) => {
    const errors = trackErrors(page);
    // What crosses the network for every model file (the encoded body size).
    const sizes = new Map<string, Promise<number>>();
    page.on('response', (response) => {
      const url = response.url();
      if (!MODEL_URL.test(url) || !response.ok()) return;
      sizes.set(url, response.request().sizes().then((s) => s.responseBodySize));
    });
    await open(page, '?demo&quality=medium&models=crafted');
    const store = await page.evaluate(async () => {
      const assets = window.__iso!.client.render.assets;
      await assets.whenIdle();
      const absolute = (url: string): string => new URL(url, location.href).href;
      const urls = assets.urls();
      return { models: assets.size, startup: urls.startup.map(absolute), rest: urls.rest.map(absolute) };
    });
    // Every model arrived, each as its own gzip file of the production build.
    expect(store.models).toBeGreaterThan(280);
    expect(sizes.size).toBe(store.models);
    expect([...sizes.keys()].every((url) => url.endsWith('.gz'))).toBe(true);
    const wire = async (urls: string[]): Promise<number> => {
      let sum = 0;
      for (const url of new Set(urls)) sum += (await sizes.get(url)) ?? Number.NaN;
      return sum;
    };
    const startup = await wire(store.startup);
    const total = startup + (await wire(store.rest));
    console.log(`models on the wire: ${store.models} files, ${(total / 1e6).toFixed(2)} MB in all, ${(startup / 1e6).toFixed(2)} MB before the first frame`);
    // Budgets of docs/BLENDER_ASSETS_PLAN.md: 2.5 MB in all, 1 MB before the first frame.
    expect(startup).toBeGreaterThan(100_000);
    expect(startup).toBeLessThanOrEqual(1_000_000);
    expect(total).toBeGreaterThan(startup);
    expect(total).toBeLessThanOrEqual(2_500_000);
    expectNoErrors(errors);
  });

  test('the demo city stays inside the scene budgets on every preset and zoom level', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = trackErrors(page);
    // Limits of docs/BLENDER_ASSETS_PLAN.md ("Budgets"): triangles held by the instanced models.
    const limits = { low: 225_000, medium: 300_000, high: 450_000 } as const;
    const measure = async (): Promise<Array<Cost & { zonePools: number }>> => {
      const out: Array<Cost & { zonePools: number }> = [];
      for (const zoom of [14, 28, 56]) {
        await page.evaluate((z) => window.__iso!.client.render.camera.setZoom(z, true), zoom);
        // Two frames: one for the zoom to pick the level of detail, one to draw with it.
        await page.evaluate(() => window.__iso!.client.render.renderNow());
        // Traffic comes and goes, so the pool count is taken from the zone buildings.
        out.push({ ...(await cost(page)), zonePools: (await cost(page, 'zb:')).pools });
      }
      return out;
    };
    await open(page, '?demo&quality=low&models=classic');
    const before = await measure();
    for (const quality of ['low', 'medium', 'high'] as const) {
      await open(page, `?demo&quality=${quality}&models=crafted`);
      const after = await measure();
      for (const c of after) {
        expect(c.triangles, `${quality}: instanced triangles`).toBeLessThanOrEqual(limits[quality]);
        // One primitive per model under the same keys: no new instance pools, so no new draw calls.
        expect(c.zonePools, `${quality}: instance pools`).toBeLessThanOrEqual(before[0]!.zonePools);
      }
      // The lowest preset never draws more than the procedural city did.
      if (quality === 'low') for (let k = 0; k < after.length; k++) expect(after[k]!.triangles).toBeLessThanOrEqual(before[k]!.triangles);
      // The far zoom level draws the far models on every preset.
      if (quality !== 'low') expect(await page.evaluate(() => [...window.__iso!.client.render.pools.lod])).not.toEqual([1, 1]);
      await page.evaluate(() => window.__iso!.client.render.camera.setZoom(14, true));
      await expect.poll(() => page.evaluate(() => [...window.__iso!.client.render.pools.lod])).toEqual([1, 1]);
    }
    expectNoErrors(errors);
  });

  test('low quality always draws the far models; high draws near models from the normal zoom', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?gallery&quality=low&models=crafted');
    const low = await cost(page);
    expect(await page.evaluate(() => [...window.__iso!.client.render.pools.lod])).toEqual([1, 1]);
    await page.evaluate(() => window.__iso!.client.settings.set('quality', 'high'));
    await expect.poll(() => page.evaluate(() => [...window.__iso!.client.render.pools.lod])).toEqual([0, 0]);
    const high = await cost(page);
    expect(high.instances).toBe(low.instances);
    expect(high.triangles).toBeGreaterThan(low.triangles);
    // Zooming out to the far level switches back to the far models.
    await page.evaluate(() => window.__iso!.client.render.camera.setZoom(14, true));
    await expect.poll(() => page.evaluate(() => [...window.__iso!.client.render.pools.lod])).toEqual([1, 1]);
    expect((await cost(page)).triangles).toBe(low.triangles);
    expectNoErrors(errors);
  });

  test('the gallery shows every model in both sets', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?gallery&quality=low');
    const info = await page.evaluate(async () => {
      const iso = window.__iso!;
      await iso.client.render.assets.whenIdle();
      iso.client.render.renderNow();
      return { groups: Object.keys(iso.gallery!.groups), zone: iso.client.render.pools.cost('zb:') };
    });
    expect(info.groups).toEqual(expect.arrayContaining(['zoning.r.0', 'zoning.c.1', 'zoning.i.2', 'services', 'power', 'arcologies']));
    expect(info.zone.instances).toBe(180);
    // The shelf (trees, vehicles, street furniture: models that are not structures) follows the model set.
    const shelf = (): Promise<boolean> => page.evaluate(() => 'shelf' in window.__iso!.gallery!.groups);
    expect(await shelf()).toBe(true);
    await page.evaluate(() => window.__iso!.client.settings.set('models', 'classic'));
    const classic = await cost(page, 'zb:');
    expect(classic.instances).toBe(180);
    expect(await shelf()).toBe(false);
    await page.evaluate(() => window.__iso!.client.settings.set('models', 'crafted'));
    expect(await shelf()).toBe(true);
    // Opened in the classic set, the shelf appears when the player switches to the crafted one.
    await open(page, '?gallery&quality=low&models=classic');
    await page.evaluate(() => window.__iso!.client.render.assets.whenIdle());
    expect(await shelf()).toBe(false);
    await page.evaluate(() => window.__iso!.client.settings.set('models', 'crafted'));
    expect(await shelf()).toBe(true);
    expectNoErrors(errors);
  });

  test('the experiments are off by default and switch on and off while playing', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '?demo&quality=high&models=crafted');
    const state = (): Promise<{ detail: boolean; bevels: boolean; attribute: boolean; define: boolean; portraits: boolean }> =>
      page.evaluate(async () => {
        const c = window.__iso!.client;
        await c.render.assets.whenIdle();
        c.render.renderNow();
        let attribute = false;
        c.render.pools.group.traverse((o) => {
          const geo = (o as { geometry?: { getAttribute(name: string): unknown } }).geometry;
          if (geo?.getAttribute('detail')) attribute = true;
        });
        return {
          detail: c.render.detailTextureEnabled,
          bevels: c.render.smoothBevelsEnabled,
          attribute,
          define: c.render.cityMaterial.defines?.['CITY_DETAIL'] !== undefined,
          portraits: c.settings.get('portraits'),
        };
      });
    expect(await state()).toEqual({ detail: false, bevels: false, attribute: false, define: false, portraits: false });
    // Zone buildings only: traffic comes and goes while the city runs.
    const plain = await cost(page, 'zb:');
    // 6.1 and 6.2 change shading only: the same triangles in the same pools.
    await menu(page, 'options', 'detailTexture');
    await menu(page, 'options', 'smoothBevels');
    expect(await state()).toEqual({ detail: true, bevels: true, attribute: true, define: true, portraits: false });
    expect(await cost(page, 'zb:')).toEqual(plain);
    await page.waitForTimeout(500);
    // 6.3: the query window shows the Blender portrait of a landmark, and none for a zone building.
    const tiles = await page.evaluate(() => {
      const w = window.__iso!.client.world;
      const first = (key: string): [number, number] => {
        for (const s of w.structures.values()) if (s.key === key) return [s.x, s.y];
        return [-1, -1];
      };
      return { hospital: first('services.hospital'), home: first('zoning.res') };
    });
    await page.keyboard.press('KeyI');
    const inspect = async (tile: [number, number]): Promise<void> => {
      await lookAt(page, tile[0], tile[1]);
      await clickTile(page, tile[0], tile[1]);
    };
    await inspect(tiles.hospital);
    await expect(page.locator('.iso-query-title')).toBeVisible();
    await expect(page.locator('.iso-query-portrait')).toHaveCount(0);
    await menu(page, 'options', 'portraits');
    await inspect(tiles.hospital);
    const portrait = page.locator('.iso-query-portrait');
    await expect(portrait).toBeVisible();
    await expect.poll(() => portrait.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(128);
    await inspect(tiles.home);
    await expect(page.locator('.iso-query-title')).toBeVisible();
    await expect(page.locator('.iso-query-portrait')).toHaveCount(0);
    // Off again: the city is drawn exactly as before.
    await menu(page, 'options', 'detailTexture');
    await menu(page, 'options', 'smoothBevels');
    await menu(page, 'options', 'portraits');
    expect(await state()).toEqual({ detail: false, bevels: false, attribute: false, define: false, portraits: false });
    expect(await cost(page, 'zb:')).toEqual(plain);
    expectNoErrors(errors);
  });
});
