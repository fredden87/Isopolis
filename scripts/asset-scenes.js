// Before/after scenes of the crafted models (docs/BLENDER_ASSETS_PLAN.md, "How each phase is
// verified"). Run inside the demo city by scripts/shot.mjs, once per model set:
//
//   npm run shot -- --url "http://127.0.0.1:5173/?demo&quality=high&models=classic" \
//       --eval-file scripts/asset-scenes.js --out tmp/scene.png
//   npm run shot -- --url "http://127.0.0.1:5173/?demo&quality=high&models=crafted" \
//       --eval-file scripts/asset-scenes.js --out tmp/scene.png
//
// It writes tmp/scenes/<before|after>-<scene>-<day|night>-<quality>.png: the same three views of
// the demo city (downtown, industry, coast) by day and by night. `classic` is "before", `crafted`
// "after". Append `&scenes=downtown,coast` to the URL to take only some of them.
const client = iso.client;
const render = client.render;
const params = new URLSearchParams(location.search);
const set = params.get('models') === 'classic' ? 'before' : 'after';
const quality = params.get('quality') ?? 'high';
const wanted = (params.get('scenes') ?? 'downtown,industry,coast').split(',');
const SCENES = {
  // Tile the camera looks at, and the zoom in pixels per tile.
  downtown: { x: 67, z: 61, zoom: 40 },
  industry: { x: 88, z: 60, zoom: 40 },
  coast: { x: 108, z: 68, zoom: 28 },
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
client.settings.set('autoBudget', true);
await client.sim.exec({ name: 'core.setSpeed', undoable: false, when: 'any' }, { speed: 0 });
const taken = [];
for (const name of wanted) {
  const scene = SCENES[name];
  if (!scene) continue;
  render.camera.setZoom(scene.zoom, true);
  render.camera.focus(scene.x, scene.z, render.heightAt(scene.x, scene.z), true);
  for (const [time, hour] of [['day', 0.42], ['night', 0.02]]) {
    render.lighting.timeOfDay = hour;
    await wait(1500);
    const file = `tmp/scenes/${set}-${name}-${time}-${quality}.png`;
    await shot(file);
    taken.push(file);
  }
}
return { taken, instanced: render.pools.cost(), frame: { triangles: render.stats.triangles, drawCalls: render.stats.drawCalls }, errors: iso.errors };
