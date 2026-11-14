/** Vitest global setup: bundles the city server (dist-server/) once before the tests run. */
import { buildServer } from '../../server/build.mjs';

export default async function setup(): Promise<void> {
  await buildServer();
}
