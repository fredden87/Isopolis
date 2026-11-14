// Snapshot size and time (docs/MULTIPLAYER_PLAN.md step 3.5): what a joining player downloads
// and how long the host and the guest spend on it, for the demo city and a grown 256×256 city.
//
//   npx vite-node scripts/measure-snapshot.ts
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { encodeMessage, decodeMessage } from '@core/net';
import { saveFromJson } from '@core/persistence';
import type { SimCore } from '@core/sim';
import { createSim, SimHost } from '@core/worker';
import { Mayor, planFor } from '@features/demo-city/sim/mayor';
import { DisastersCommands } from '@features/disasters/contracts';
import { PopulationQ } from '@features/population/contracts';
import { SIM_SLICES } from '../src/app/simSlices';

function measure(label: string, sim: SimCore): void {
  const host = new SimHost(sim, () => undefined);
  const t0 = performance.now();
  const snapshot = host.snapshot();
  const t1 = performance.now();
  const text = encodeMessage({ t: 'welcome', playerId: 1, roster: [], options: { speed: 'host', finance: 'host', disasters: false }, snapshot, frame: 0, inputDelay: 0, ping: 0 });
  const t2 = performance.now();
  const gz = gzipSync(text).length;
  const t3 = performance.now();
  const msg = decodeMessage(text) as { snapshot: typeof snapshot };
  const t4 = performance.now();
  const guest = createSim(SIM_SLICES);
  guest.newGame({ size: 64, seed: 1 });
  const t5 = performance.now();
  new SimHost(guest, () => undefined).loadSnapshot(msg.snapshot, 'join');
  const t6 = performance.now();
  if (guest.hash() !== sim.hash()) throw new Error(`${label}: hash differs after the round trip`);
  console.log(
    JSON.stringify({
      city: label,
      size: sim.world.size,
      residents: sim.queries.get(PopulationQ).total(),
      structures: sim.structures.count,
      jsonMB: +(text.length / 1e6).toFixed(2),
      gzipMB: +(gz / 1e6).toFixed(2),
      snapshotMs: Math.round(t1 - t0),
      encodeMs: Math.round(t2 - t1),
      gzipMs: Math.round(t3 - t2),
      decodeMs: Math.round(t4 - t3),
      loadMs: Math.round(t6 - t5),
    }),
  );
}

const demo = createSim(SIM_SLICES);
demo.newGame({});
demo.load(saveFromJson(readFileSync(new URL('../src/features/demo-city/demo.save.json', import.meta.url), 'utf8')));
measure('demo city', demo);

const big = createSim(SIM_SLICES);
big.newGame({ size: 256, seed: 11, terrain: { flat: true }, difficulty: 0, startYear: 2000 });
big.found();
big.commands.execute(DisastersCommands.SetEnabled, { kind: 'all', on: false });
const mayor = new Mayor(big, planFor(256));
mayor.start();
for (let m = 0; m < 25 * 12; m++) {
  big.run(24);
  mayor.month();
}
measure('256×256 after 25 years', big);
