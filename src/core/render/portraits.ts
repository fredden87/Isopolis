/**
 * Building portraits (experiment 6.3 of docs/BLENDER_ASSETS_PLAN.md, off by default): a small
 * picture of every landmark, rendered in Blender from the same model the game draws
 * (`npm run assets:build -- --portraits`). The files are named after the structure key and are
 * only fetched when a window shows one, so they add nothing to the model download.
 */
const FILES = import.meta.glob('./portraits/*.jpg', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

/** URL of the portrait of a structure key (`power.coal`), or null when there is none. */
export function portraitUrl(key: string): string | null {
  return FILES[`./portraits/${key}.jpg`] ?? null;
}

/** Number of portraits that were built. */
export function portraitCount(): number {
  return Object.keys(FILES).length;
}
