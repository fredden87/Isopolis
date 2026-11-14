// Warp speed of the real pacing path, headless: the demo city in the same SimHost the worker
// runs, driven by a SimClient (and, since multiplayer phase 1, its loopback sequencer) at speed
// 4 for a fixed wall time. Steadier than the browser measurement on a busy machine because no
// renderer competes for the CPU. Works on builds from before the sequencer too.
//
//   npx vite-node scripts/measure-warp-node.ts -- --seconds 10
import { readFileSync } from 'node:fs';
import { SimClient } from '@core/client';
import { saveFromJson } from '@core/persistence';
import { CoreCommands } from '@core/sim';
import { localConnection } from '@core/worker';
import { SIM_SLICES } from '../src/app/simSlices';

const args = process.argv.slice(2);
const k = args.indexOf('--seconds');
const seconds = k >= 0 ? Number(args[k + 1]) : 10;

interface Pacer {
  start(): void;
  close(): void;
}
const conn = localConnection(SIM_SLICES, { seed: 1 });
const sim = conn.sim;
sim.load(saveFromJson(readFileSync(new URL('../src/features/demo-city/demo.save.json', import.meta.url), 'utf8')));
sim.commands.executeByName('disasters.setEnabled', { kind: 'all', on: false }, 'player');
let session: Pacer | undefined;
try {
  const net = (await import('@core/net' as string)) as { LoopbackSession: new () => Pacer };
  session = new net.LoopbackSession();
} catch {
  session = undefined; // a build from before the sequencer: the host paces itself
}
const client = new SimClient(conn, { session } as never);
await client.ready;
if (session) session.start();
else conn.host.start();
const warp = (): void => void client.exec(CoreCommands.SetSpeed, { speed: 4 });
warp();
const t0 = performance.now();
const tick0 = sim.clock.tick;
const keep = setInterval(() => {
  if (client.state.speed !== 4) warp();
}, 100);
setTimeout(() => {
  clearInterval(keep);
  const rate = ((sim.clock.tick - tick0) * 1000) / (performance.now() - t0);
  session?.close();
  conn.host.stop();
  if (process.env.WARP_DEBUG) console.log(JSON.stringify({ state: client.state, seq: (session as unknown as { sequencer?: unknown })?.sequencer }));
  console.log(JSON.stringify({ seconds, ticks: sim.clock.tick - tick0, ticksPerSecond: Math.round(rate), paced: session ? 'sequencer' : 'host loop' }));
  process.exit(0);
}, seconds * 1000);
