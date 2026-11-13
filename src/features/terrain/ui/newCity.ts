/**
 * The New City dialog (SPEC 3): name, size, start year, difficulty, seed and the generator
 * sliders. Every change regenerates the real map behind the dialog; Found city starts the game.
 * While the city is unfounded a banner explains terrain-edit mode and offers to found it.
 */
import type { ClientCore } from '@core/client';
import { CoreCommands, DIFFICULTIES, START_YEARS } from '@core/sim';
import { checkbox, h, money, row, select, slider, type DialogHandle } from '@core/ui';
import { DEFAULT_SEA_LEVEL, SEA_LEVEL_MAX, SEA_LEVEL_MIN } from '../config';
import { DEFAULT_TERRAIN, TerrainCommands } from '../contracts';

interface CityParams {
  name: string;
  size: number;
  startYear: number;
  difficulty: number;
  seed: number;
  hills: number;
  water: number;
  trees: number;
  coast: boolean;
  river: boolean;
  sea: number;
}

const CSS = `
.iso-modal-backdrop:has(.tn-newcity) { background: rgba(6,9,14,.12); justify-content: flex-end; padding-right: 28px; }
.tn-newcity .iso-row > label { flex-basis: 30%; }
.tn-newcity .tn-seed { width: 110px; }
.tn-newcity .tn-hint { margin: 8px 0 0; font-size: 12px; }
.tn-newcity .tn-checks { display: flex; gap: 18px; }
.tn-newcity .tn-busy { color: var(--iso-accent-2); font: 11px var(--iso-mono); min-height: 14px; }
.tn-banner { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 7px 10px 7px 14px; background: rgba(30,37,48,.95); border: 1px solid var(--iso-accent); border-radius: 6px; box-shadow: 0 6px 20px rgba(0,0,0,.45); z-index: 18; white-space: nowrap; }
.tn-banner b { color: var(--iso-accent); }
`;

const randomSeed = (): number => 1 + Math.floor(Math.random() * 999999);

/** Registers File > New City…, the start-up dialog and the terrain-edit banner. */
export function installNewCity(client: ClientCore): void {
  const { ui, sim } = client;
  ui.addStyles('terrain-newcity', CSS);
  const p: CityParams = {
    name: 'Isopolis',
    size: 128,
    startYear: 2000,
    difficulty: 1,
    seed: 1,
    hills: DEFAULT_TERRAIN.hills,
    water: DEFAULT_TERRAIN.water,
    trees: DEFAULT_TERRAIN.trees,
    coast: DEFAULT_TERRAIN.coast,
    river: DEFAULT_TERRAIN.river,
    sea: DEFAULT_SEA_LEVEL,
  };
  const mapKey = (): string => JSON.stringify([p.size, p.seed, p.startYear, p.difficulty, p.hills, p.water, p.trees, p.coast, p.river]);
  let shownKey = '';
  let dialog: DialogHandle | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let pending = 0;
  const busy = h('div', { class: 'tn-busy' });
  const setBusy = (delta: number): void => {
    pending += delta;
    busy.textContent = pending > 0 ? 'Generating the landscape…' : '';
  };

  /** Runs simulation work one call after the other, so quick slider moves never interleave. */
  const enqueue = (job: () => Promise<unknown>): Promise<unknown> => {
    setBusy(1);
    queue = queue.then(job, job).finally(() => setBusy(-1));
    return queue;
  };

  const generate = (): Promise<unknown> =>
    enqueue(async () => {
      const key = mapKey();
      if (key === shownKey) return;
      const r = await client.run(CoreCommands.NewGame, {
        size: p.size,
        seed: p.seed,
        name: p.name,
        startYear: p.startYear,
        difficulty: p.difficulty,
        terrain: { hills: p.hills, water: p.water, trees: p.trees, coast: p.coast, river: p.river },
      });
      if (!r.ok) return;
      shownKey = key;
      if (p.sea !== sim.state.seaLevel) await client.run(TerrainCommands.SetSeaLevel, { level: p.sea }, { silent: true });
    });

  const applySea = (): Promise<unknown> =>
    enqueue(async () => {
      if (p.sea !== sim.state.seaLevel) await client.run(TerrainCommands.SetSeaLevel, { level: p.sea });
    });

  const found = async (): Promise<void> => {
    await generate();
    await applySea();
    const name = p.name.trim() || 'Isopolis';
    if (name !== sim.state.name) await client.run(CoreCommands.Rename, { name });
    const r = await client.run(CoreCommands.Found, undefined);
    if (!r.ok) return;
    dialog?.close();
    client.audio.play('coin');
    ui.toast(`Welcome to ${name}! The clock is running.`, 'good', 3600);
  };

  const syncFromState = (): void => {
    const s = sim.state;
    p.name = s.name;
    if ([64, 128, 256].includes(s.size)) p.size = s.size;
    p.seed = s.seed;
    p.difficulty = s.difficulty;
    p.startYear = (START_YEARS as readonly number[]).includes(s.year) ? s.year : p.startYear;
    p.sea = s.seaLevel;
  };

  const openDialog = (fresh: boolean): void => {
    if (dialog) return;
    if (fresh) {
      p.seed = randomSeed();
      p.name = 'New Isopolis';
    } else {
      syncFromState();
      // The start-up map was generated from the defaults with the state's seed.
      shownKey = mapKey();
    }
    let seedInput: HTMLInputElement;
    const regenOnChange = (): void => void generate();
    const sliders = (['hills', 'water', 'trees'] as const).map((key) =>
      row(
        key === 'hills' ? 'Hills' : key === 'water' ? 'Water' : 'Trees',
        slider({
          min: 0,
          max: 100,
          step: 5,
          value: Math.round(p[key] * 100),
          format: (v) => `${v}%`,
          onChange: (v) => {
            p[key] = v / 100;
            regenOnChange();
          },
        }).element,
      ),
    );
    const sea = slider({
      min: SEA_LEVEL_MIN,
      max: SEA_LEVEL_MAX,
      value: p.sea,
      format: (v) => `${v * 15} m`,
      onChange: (v) => {
        p.sea = v;
        void applySea();
      },
    });
    const body = h(
      'div',
      { class: 'tn-newcity-body' },
      row(
        'City name',
        h('input', {
          class: 'iso-input grow',
          value: p.name,
          maxlength: 32,
          oninput: (ev: Event) => {
            p.name = (ev.target as HTMLInputElement).value;
          },
        }),
      ),
      row(
        'Map size',
        select(
          [
            { value: 64, label: 'Small · 64 × 64' },
            { value: 128, label: 'Medium · 128 × 128' },
            { value: 256, label: 'Large · 256 × 256' },
          ],
          p.size,
          (v) => {
            p.size = v;
            regenOnChange();
          },
        ),
      ),
      row(
        'Start year',
        select(
          START_YEARS.map((y) => ({ value: y as number, label: String(y) })),
          p.startYear,
          (v) => {
            p.startYear = v;
            regenOnChange();
          },
        ),
      ),
      row(
        'Difficulty',
        select(
          DIFFICULTIES.map((d) => ({
            value: d.id as number,
            label: `${d.name} · ${money(d.funds)}${d.loan ? ` + ${money(d.loan)} bond` : ''}`,
          })),
          p.difficulty,
          (v) => {
            p.difficulty = v;
            regenOnChange();
          },
        ),
      ),
      h('div', { class: 'iso-h' }, 'Landscape'),
      row(
        'Seed',
        (seedInput = h('input', {
          class: 'iso-input tn-seed',
          type: 'number',
          value: String(p.seed),
          onchange: (ev: Event) => {
            const v = Math.floor(Number((ev.target as HTMLInputElement).value));
            if (Number.isFinite(v) && v > 0) {
              p.seed = v;
              regenOnChange();
            }
          },
        }) as HTMLInputElement),
        h(
          'button',
          {
            class: 'iso-btn small',
            title: 'A new random landscape',
            onclick: () => {
              p.seed = randomSeed();
              seedInput.value = String(p.seed);
              regenOnChange();
            },
          },
          'Random',
        ),
      ),
      ...sliders,
      row(
        'Features',
        h(
          'div',
          { class: 'tn-checks' },
          checkbox('Coastline', p.coast, (v) => {
            p.coast = v;
            regenOnChange();
          }),
          checkbox('River', p.river, (v) => {
            p.river = v;
            regenOnChange();
          }),
        ),
      ),
      row('Sea level', sea.element),
      busy,
      h('p', { class: 'iso-muted tn-hint' }, 'The map behind this window updates as you change the settings. Landscaping is free until you found the city.'),
    );
    dialog = ui.dialogs.modal({
      title: 'New City',
      body,
      width: 470,
      dismissable: false,
      onClose: () => {
        dialog = null;
        refreshBanner();
      },
      buttons: [
        { label: 'Edit terrain first' },
        {
          label: 'Regenerate',
          action: () => {
            p.seed = randomSeed();
            seedInput.value = String(p.seed);
            void generate();
            return false;
          },
        },
        {
          label: 'Found city',
          primary: true,
          action: () => {
            void found();
            return false;
          },
        },
      ],
    });
    dialog.element.classList.add('tn-newcity');
    refreshBanner();
    if (fresh) void generate();
  };

  const requestNewCity = (): void => {
    if (!sim.state.founded) {
      openDialog(false);
      return;
    }
    void ui.dialogs.confirm('Start a new city?', 'The current city will be replaced. Anything you have not saved is lost.', 'New city', true).then((yes) => {
      if (yes) openDialog(true);
    });
  };

  ui.menu.add('file', { id: 'newCity', label: 'New City…', order: 10, action: requestNewCity });

  // Terrain-edit banner.
  const banner = h(
    'div',
    { class: 'tn-banner', dataset: { role: 'terrain-edit' } },
    h('span', null, h('b', null, 'Terrain editing'), ' · landscaping is free until the city is founded'),
    h('button', { class: 'iso-btn small', onclick: () => openDialog(false) }, 'New City…'),
    h(
      'button',
      {
        class: 'iso-btn small primary',
        onclick: () => {
          void client.run(CoreCommands.Found, undefined).then((r) => {
            if (r.ok) {
              client.audio.play('coin');
              ui.toast(`Welcome to ${sim.state.name}! The clock is running.`, 'good', 3600);
            }
          });
        },
      },
      'Found city',
    ),
  );
  banner.style.display = 'none';
  ui.main.append(banner);
  const refreshBanner = (): void => {
    banner.style.display = !sim.state.founded && sim.state.size > 0 && !dialog ? '' : 'none';
  };
  sim.onState(refreshBanner);
  sim.onSnapshot(refreshBanner);

  void sim.ready.then(() => {
    refreshBanner();
    if (!client.boot.skipIntro && !sim.state.founded) openDialog(false);
  });
}
