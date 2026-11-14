/** server/build.mjs: bundles the city server into dist-server/. */
export function buildServer(opts?: { watch?: boolean }): Promise<{ dispose(): Promise<void> } | null>;
export const SERVER_BUNDLE: string;
export const WORKER_BUNDLE: string;
