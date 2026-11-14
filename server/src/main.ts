/**
 * Isopolis relay: a small self-hosted WebSocket server that orders the commands of shared cities
 * (docs/MULTIPLAYER_PLAN.md phase 4, docs/SELF_HOSTING.md). It never runs the simulation.
 *
 *   PORT=8787 HOST=0.0.0.0 DATA_DIR=./data node dist/server.js
 */
import { configFromEnv } from './config';
import { startRelay } from './server';

async function main(): Promise<void> {
  const cfg = configFromEnv();
  const relay = await startRelay(cfg);
  console.log(`Isopolis relay listening on ${cfg.host}:${relay.port}, rooms in ${relay.store.dir}`);
  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: writing rooms and stopping`);
    void relay.close().then(() => process.exit(0));
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
