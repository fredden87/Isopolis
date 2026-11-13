// Builds the pre-built demo city save (src/features/demo-city/demo.save.json) by running the
// scripted mayor on the fixed demo seed. Run with `npm run demo:build` whenever simulation
// rules change; the game falls back to building the city live if the file cannot be loaded.
import { writeFileSync } from 'node:fs';
import { saveToJson } from '../src/core/persistence/codec';
import { createSim } from '../src/core/worker/bootstrap';
import { SIM_SLICES } from '../src/app/simSlices';
import { buildDemoCity } from '../src/features/demo-city/sim/build';

const sim = createSim(SIM_SLICES);
const t0 = Date.now();
const result = buildDemoCity(sim);
const save = sim.save();
const text = saveToJson(save);
const out = new URL('../src/features/demo-city/demo.save.json', import.meta.url);
writeFileSync(out, text);
const failures = result.log.filter((l) => l.includes('failed'));
console.log(
  `Demo city: ${result.population.toLocaleString('en-US')} residents after ${Math.round(result.months / 12)} years, ` +
    `${sim.structures.count} structures, funds ${sim.treasury.funds}, ${(text.length / 1024).toFixed(0)} KB, ${Date.now() - t0} ms`,
);
for (const line of result.log.filter((l) => l.includes('project'))) console.log('  ' + line);
if (failures.length) {
  console.log(`  ${failures.length} command(s) were refused:`);
  for (const line of failures.slice(0, 20)) console.log('    ' + line);
}
