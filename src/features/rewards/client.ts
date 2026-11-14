import type { ClientCore } from '@core/client';
import { S_BURNING, S_DISABLED, type Structure } from '@core/grid';
import { anchoredEffects, assetUrls, type Emitter } from '@core/render';
import { REWARD_STRUCTURES } from './config';
import { REWARD_DEFS } from './contracts';
import { REWARD_EFFECTS, REWARD_MODELS } from './render/models';

/** SPEC 4.1: the arcologies slice registers the same group (addGroup is idempotent). */
const LANDMARKS_GROUP = { id: 'landmarks', label: 'Landmarks', icon: '<path d="M12 2l3 6 6 1-4.5 4 1 6-5.5-3-5.5 3 1-6L3 9l6-1z"/>', order: 530 };

const ICONS: Record<string, string> = {
  [REWARD_DEFS.lodge]: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/><path d="M16 6V3h2v5"/>',
  [REWARD_DEFS.hall]: '<path d="M3 21h18M4 18h16M5 18V11M9 18V11M15 18V11M19 18V11M3 11h18L12 4z"/>',
  [REWARD_DEFS.monument]: '<path d="M10 21l1-16 1-2 1 2 1 16z"/><path d="M7 21h10"/>',
  [REWARD_DEFS.otter]: '<path d="M3 18c2-2 4 2 6 0s4 2 6 0 4 2 6 0"/><circle cx="12" cy="8" r="3"/><path d="M9 14c0-2 1.5-3 3-3s3 1 3 3"/><path d="M12 2v2"/>',
  [REWARD_DEFS.plaza]: '<circle cx="12" cy="14" r="6"/><path d="M9 3l3 5 3-5"/><path d="M12 11l1 2h2l-1.5 1.5.5 2-2-1-2 1 .5-2L9 13h2z"/>',
};

function registerEffects(client: ClientCore): void {
  const { render, world } = client;
  const live = new Map<number, Emitter[]>();
  const drop = (id: number): void => {
    for (const e of live.get(id) ?? []) render.particles.removeEmitter(e);
    live.delete(id);
  };
  const attach = (s: Structure): void => {
    drop(s.id);
    const table = REWARD_EFFECTS[s.key];
    if (!table || s.state & (S_DISABLED | S_BURNING)) return;
    // A crafted model carries the positions of its chimney and jets as anchors.
    const list = anchoredEffects(table, render.assets.get(rewardAsset(s.key)));
    const base = render.structures.baseY(s);
    const cx = s.x + s.w / 2;
    const cz = s.y + s.h / 2;
    live.set(
      s.id,
      list.map((fx) => render.particles.addEmitter({ x: cx + fx.x, y: base + fx.y, z: cz + fx.z, kind: fx.kind, rate: fx.rate, radius: fx.radius })),
    );
  };
  const rebuild = (): void => {
    for (const id of [...live.keys()]) drop(id);
    for (const s of world.structures.values()) attach(s);
  };
  world.onReset(rebuild);
  render.assets.onChange((change) => {
    if (change.pools.some((p) => 'rewards.'.startsWith(p))) rebuild();
  });
  world.onStructures((patch) => {
    for (const id of patch.del) drop(id);
    for (const s of patch.add) attach(s);
    for (const s of patch.chg) if (s.key.startsWith('rewards.')) attach(s);
  });
}

/** Built models of this slice (tools/blender/assets/rewards), by file. */
const MODEL_FILES = import.meta.glob('./render/models/*.glb', { query: '?gz', import: 'default', eager: true });

/** Name of the crafted model of a reward building: `rewards/<name>`. */
function rewardAsset(key: string): string {
  return `rewards/${key.slice('rewards.'.length)}`;
}

/** Registers the client part (rendering, tools, windows) of the rewards slice. */
export function registerClient(client: ClientCore): void {
  const { render, ui, world } = client;
  world.defs.define(REWARD_STRUCTURES);
  // Crafted models (`rewards/<name>`), loaded in the background: rewards come late in a city's life.
  render.assets.register({ id: 'rewards', urls: assetUrls('rewards', MODEL_FILES), pools: ['rewards.'] });
  render.structures.register('rewards.', (s) => {
    const build = REWARD_MODELS[s.key];
    if (!build) return null;
    return { key: s.key, hero: true, build: (g) => g.assetOr(render.assets.get(rewardAsset(s.key)), { lit: 0.7, seed: 3 }, () => build(g)) };
  });
  registerEffects(client);
  ui.toolbar.addGroup(LANDMARKS_GROUP);
  REWARD_STRUCTURES.forEach((def, k) => client.addStructureTool('landmarks', def.key, { order: k * 10, icon: ICONS[def.key] }));
}
