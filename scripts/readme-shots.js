// The six pictures of the README (docs/readme/*.png), taken in the demo city with the crafted
// models on the `high` preset. Run inside the page by scripts/shot.mjs:
//
//   npm run shot -- --url "http://127.0.0.1:5173/?demo&quality=high&models=crafted" \
//       --eval-file scripts/readme-shots.js --out tmp/readme.png --scale 2
const client = iso.client;
const render = client.render;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
client.settings.set('autoBudget', true);
await client.sim.exec({ name: 'core.setSpeed', undoable: false, when: 'any' }, { speed: 0 });
const look = async (x, z, zoom, hour) => {
  render.camera.setZoom(zoom, true);
  render.camera.focus(x, z, render.heightAt(x, z), true);
  render.lighting.timeOfDay = hour;
  await wait(1800);
};
await look(64, 62, 28, 0.42);
await shot('docs/readme/day.png');
await look(64, 62, 28, 0.02);
await shot('docs/readme/night.png');
await look(67, 61, 56, 0.02);
await shot('docs/readme/night-close.png');
render.camera.rotate(1);
await look(64, 62, 28, 0.42);
await shot('docs/readme/rotated.png');
render.camera.rotate(-1);
await look(84, 60, 28, 0.42);
render.overlays.set('pollution');
await wait(1500);
await shot('docs/readme/overlay-pollution.png');
render.overlays.set(null);
await look(64, 62, 28, 0.42);
render.setUnderground(true);
await wait(1500);
await shot('docs/readme/underground.png');
render.setUnderground(false);
return { errors: iso.errors };
