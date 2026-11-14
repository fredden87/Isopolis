// Scene counters of the demo city for the budgets of docs/BLENDER_ASSETS_PLAN.md. Run inside the
// page by scripts/shot.mjs, once per model set and quality preset:
//
//   npm run shot -- --url "http://127.0.0.1:5173/?demo&quality=low&models=crafted" \
//       --eval-file scripts/asset-measure.js --out tmp/measure.png
//
// It reports, at the far, default and close zoom: the triangles held by the instance pools at
// the level of detail the zoom selects, and the triangles and draw calls of one frame; then the
// forest (coast) and traffic (downtown) scenes, and the time to rebuild the tree and network
// chunk layers of the whole map. Counts are exact on any machine; the rebuild times are CPU work
// and comparable between the two model sets on the same machine. Frame rates are not reported.
const client = iso.client;
const render = client.render;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
client.settings.set('autoBudget', true);
await client.sim.exec({ name: 'core.setSpeed', undoable: false, when: 'any' }, { speed: 0 });
render.lighting.timeOfDay = 0.42;
const out = { models: render.assets.mode, quality: render.quality, lods: [], zoom: {}, scenes: {}, rebuildMs: {} };
const frame = () => ({ instanced: render.pools.cost().triangles, frame: render.stats.triangles, drawCalls: render.stats.drawCalls, lod: [...render.pools.lod] });
render.camera.focus(64, 64, render.heightAt(64, 64), true);
for (const zoom of [14, 28, 56]) {
  render.camera.setZoom(zoom, true);
  await wait(1200);
  out.zoom[zoom] = frame();
}
for (const [name, x, z, zoom] of [['forest', 108, 68, 28], ['traffic', 67, 61, 40]]) {
  render.camera.setZoom(zoom, true);
  render.camera.focus(x, z, render.heightAt(x, z), true);
  await wait(1200);
  out.scenes[name] = frame();
}
for (const layer of ['terrain.trees', 'transport.networks']) {
  const times = [];
  for (let k = 0; k < 3; k++) {
    render.chunks.invalidate(layer);
    const t0 = performance.now();
    render.chunks.flush();
    times.push(performance.now() - t0);
  }
  out.rebuildMs[layer] = Math.round(times.sort((a, b) => a - b)[1]);
}
out.pools = render.pools.cost();
out.errors = iso.errors;
return JSON.stringify(out);
