/**
 * Disasters menu (trigger each kind, per-kind switches), Options > Random disasters, the
 * Emergency toolbar group (send fire crews and police) and the disaster sounds (SPEC 4.4, 23).
 */
import type { ClientCore } from '@core/client';
import { noise, tone } from '@core/audio';
import { type PointerInfo, type Tool } from '@core/ui';
import { DISASTER_INFO, ICONS } from '../config';
import { DISASTER_KINDS, DisastersCommands, DisastersEvents, DisastersModels, type DisasterKind, type DisastersModel } from '../contracts';

function registerSounds(client: ClientCore): void {
  const audio = client.audio;
  audio.register('siren', (c, o, t) => {
    for (let k = 0; k < 4; k++) tone(c, o, t, { freq: k % 2 ? 620 : 860, dur: 0.22, gain: 0.08, type: 'triangle', delay: k * 0.22 });
  });
  audio.register('stomp', (c, o, t) => {
    tone(c, o, t, { freq: 62, slideTo: 38, dur: 0.35, gain: 0.32, type: 'sine' });
    noise(c, o, t, { dur: 0.25, gain: 0.12, cutoff: 260, cutoffTo: 60 });
  });
  audio.register('roar', (c, o, t) => {
    tone(c, o, t, { freq: 140, slideTo: 70, dur: 1.4, gain: 0.22, type: 'sawtooth' });
    tone(c, o, t, { freq: 95, slideTo: 48, dur: 1.6, gain: 0.18, type: 'square', delay: 0.05 });
    noise(c, o, t, { dur: 1.2, gain: 0.08, cutoff: 500, cutoffTo: 120 });
  });
  audio.register('wind', (c, o, t) => {
    noise(c, o, t, { dur: 2.4, gain: 0.3, cutoff: 900, cutoffTo: 240 });
    tone(c, o, t, { freq: 180, slideTo: 320, dur: 2.2, gain: 0.04, type: 'sine' });
  });
  audio.register('beam', (c, o, t) => {
    tone(c, o, t, { freq: 1800, slideTo: 220, dur: 0.8, gain: 0.12, type: 'sawtooth' });
    noise(c, o, t, { dur: 0.6, gain: 0.2, cutoff: 3000, cutoffTo: 200, delay: 0.1 });
  });
  const startSound: Partial<Record<DisasterKind, string>> = {
    tornado: 'wind',
    cyclone: 'wind',
    mossback: 'roar',
    meltdown: 'explosion',
    airCrash: 'explosion',
  };
  client.sim.events.on(DisastersEvents.Started, ({ kind }) => {
    const s = startSound[kind];
    if (s) client.audio.play(s);
  });
}

/** Registers the menus, the Emergency group and the sounds. */
export function registerDisasterUi(client: ClientCore): void {
  const { ui, render, sim } = client;
  registerSounds(client);
  let model: DisastersModel | null = null;
  sim.models.on(DisastersModels.State, (m) => {
    model = m;
  });

  const foundedOrWarn = (): boolean => {
    if (sim.state.founded) return true;
    ui.toast('Found the city first', 'warn');
    client.audio.play('error');
    return false;
  };

  const trigger = (kind: DisasterKind, tile?: number): void => {
    void client.run(DisastersCommands.Trigger, tile === undefined ? { kind } : { kind, tile }).then((r) => {
      if (r.ok) render.focusTile(r.data.tile);
    });
  };

  // Targeted kinds: the player clicks the site.
  const targetTool = (kind: DisasterKind): Tool => {
    const info = DISASTER_INFO[kind];
    return client.pointTool({
      id: `disasters.target.${kind}`,
      label: `${info.blurb} · Esc cancels`,
      commit: (p: PointerInfo) => {
        if (!p.tile) return;
        trigger(kind, p.tile.i);
        ui.tools.set(null);
      },
    });
  };

  DISASTER_KINDS.forEach((kind, k) => {
    const info = DISASTER_INFO[kind];
    ui.menu.add('disasters', {
      id: `trigger-${kind}`,
      label: info.name,
      order: 10 + k,
      hint: info.targeted ? 'pick site' : '',
      action: () => {
        if (!foundedOrWarn()) return;
        if (info.targeted) {
          ui.tools.set(targetTool(kind));
          ui.toast(`${info.blurb}.`, 'info');
        } else trigger(kind);
      },
    });
  });
  const setEnabled = (kind: DisasterKind | 'all', on: boolean): void => {
    void client.run(DisastersCommands.SetEnabled, { kind, on }, { sound: 'click' });
  };
  ui.menu.add('disasters', {
    id: 'random-all',
    label: 'Random disasters',
    order: 100,
    separator: true,
    checked: () => model?.enabled ?? true,
    action: () => setEnabled('all', !(model?.enabled ?? true)),
  });
  DISASTER_KINDS.forEach((kind, k) => {
    ui.menu.add('disasters', {
      id: `allow-${kind}`,
      label: `Allow: ${DISASTER_INFO[kind].name}`,
      order: 101 + k,
      checked: () => model?.kinds[kind] ?? true,
      enabled: () => model?.enabled ?? true,
      action: () => setEnabled(kind, !(model?.kinds[kind] ?? true)),
    });
  });
  ui.menu.add('options', {
    id: 'randomDisasters',
    label: 'Random disasters',
    order: 70,
    separator: true,
    checked: () => model?.enabled ?? true,
    action: () => setEnabled('all', !(model?.enabled ?? true)),
  });

  // Emergency toolbar group.
  ui.toolbar.addGroup({ id: 'emergency', label: 'Emergency', icon: ICONS.emergency, order: 120 });
  const dispatchTool = (unit: 'fire' | 'police'): Tool => {
    const noun = unit === 'fire' ? 'fire crew' : 'police unit';
    const base = client.pointTool({
      id: `emergency.${unit}`,
      commit: (p) => {
        if (!p.tile) return;
        void client.run(DisastersCommands.Dispatch, { unit, tile: p.tile.i }, { sound: 'siren' }).then((r) => {
          if (r.ok) ui.toast(`${r.data.units} ${noun}${r.data.units === 1 ? '' : 's'} on the scene`, 'info');
        });
      },
    });
    return {
      ...base,
      onHover: (p) => {
        base.onHover?.(p);
        if (!p.tile) {
          ui.tools.setLabel(null);
          return;
        }
        const max = model?.available[unit] ?? 0;
        const out = model?.units.filter((u) => u.unit === unit).length ?? 0;
        const active = (model?.active.length ?? 0) > 0;
        const text = max === 0 ? `No working ${unit === 'fire' ? 'fire' : 'police'} station` : !active ? 'No emergency right now' : `Send a ${noun} · ${out}/${max} out`;
        ui.tools.setLabel(text, max > 0 && active, p.clientX, p.clientY);
      },
    };
  };
  const fireTool = dispatchTool('fire');
  const policeTool = dispatchTool('police');
  ui.toolbar.addTool({
    id: fireTool.id,
    group: 'emergency',
    label: 'Send fire crew',
    icon: ICONS.fireCrew,
    order: 0,
    cost: 'Free',
    blurb: 'Click a fire to send a crew from a working fire station. Crews fight fires within 2 tiles.',
    select: () => ui.tools.set(fireTool),
  });
  ui.toolbar.addTool({
    id: policeTool.id,
    group: 'emergency',
    label: 'Send police',
    icon: ICONS.police,
    order: 1,
    cost: 'Free',
    blurb: 'Click a riot to send a unit from a working police station. Police calm riots within 3 tiles.',
    select: () => ui.tools.set(policeTool),
  });
}
