// Warp speed of the real host loop, headless: the demo city in the same SimHost the worker
// runs, at speed 4 for a fixed wall time. Steadier than the browser measurement on a busy
// machine because there is no renderer competing for the CPU.
//
//   npx vite-node scripts/measure-warp-node.ts -- --seconds 10
import { readFileSync } from 'node:fs';
import { saveFromJson } from '@core/persistence';
import { CoreCommands } from '@core/sim';
import { localConnection } from '@core/worker';
import { SIM_SLICES } from '../src/app/simSlices';

const args = process.argv.slice(2);
const k = args.indexOf('--seconds');
const seconds = k >= 0 ? Number(args[k + 1]) : 10;

const conn = localConnection(SIM_SLICES, { seed: 1 });
conn.onMessage = () => undefined;
const sim = conn.sim;
sim.load(saveFromJson(readFileSync(new URL('../src/features/demo-city/demo.save.json', import.meta.url), 'utf8')));
sim.commands.executeByName('disasters.setEnabled', { kind: 'all', on: false }, 'player');
const run = (speed: number): void => {
  conn.post({ t: 'cmd', id: 1, name: CoreCommands.SetSpeed.name, payload: { speed } } as never);
};
conn.host.start();
run(4);
const t0 = performance.now();
const tick0 = sim.clock.tick;
const keep = setInterval(() => {
  if (conn.host.speed !== 4) run(4);
}, 100);
setTimeout(() => {
  clearInterval(keep);
  const rate = ((sim.clock.tick - tick0) * 1000) / (performance.now() - t0);
  conn.host.stop();
  console.log(JSON.stringify({ seconds, ticks: sim.clock.tick - tick0, ticksPerSecond: Math.round(rate) }));
  process.exit(0);
}, seconds * 1000);
