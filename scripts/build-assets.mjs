// Builds the crafted model assets with Blender (docs/BLENDER_ASSETS_PLAN.md).
//
//   npm run assets:build                      build every model whose sources changed
//   npm run assets:build -- --only zoning/r1  only models whose name starts with the prefix
//   npm run assets:build -- --force           rebuild even when the stored hash matches
//   npm run assets:build -- --sheets          also render the contact sheets (docs/screenshots/assets)
//   npm run assets:build -- --portraits       also write a portrait of every landmark (experiment 6.3,
//                                             src/core/render/portraits); renders the same strips as --sheets
//   npm run assets:build -- --detail          also regenerate the detail texture (experiment 6.1)
//   npm run assets:build -- --jobs 8          number of Blender processes (default: CPU count - 2)
//   npm run assets:build -- --list            print the registered models
//
// Needs Blender 4.3 on the PATH (or BLENDER=/path/to/blender). Nothing else in the project does:
// the built .glb files are committed, and `npm run assets:check` validates them without Blender.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const values = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));
const blender = process.env.BLENDER ?? 'blender';
const script = join(root, 'tools', 'blender', 'build.py');
const sheetsTmp = join(root, 'tmp', 'sheets');
const sheetsOut = join(root, 'docs', 'screenshots', 'assets');

const probe = spawnSync(blender, ['--version'], { encoding: 'utf8' });
if (probe.error || probe.status !== 0) {
  console.error(`Blender was not found (tried "${blender}"). Install Blender 4.3 or set BLENDER=/path/to/blender.`);
  process.exit(1);
}
const version = /Blender (\d+\.\d+)/.exec(probe.stdout)?.[1] ?? '?';
if (version !== '4.3') console.warn(`Warning: the assets were made with Blender 4.3; this is ${version}.`);

// The contact sheets use the real palette.
const pal = spawnSync('npx', ['vite-node', join(root, 'scripts', 'export-palette.ts')], { cwd: root, stdio: 'inherit' });
if (pal.status !== 0) process.exit(pal.status ?? 1);

const base = ['-b', '--python-exit-code', '1', '-P', script, '--', '--root', root];
for (const p of values('only')) base.push('--only', p);
if (flag('force')) base.push('--force');
const strips = flag('sheets') || flag('portraits');
if (strips) base.push('--sheets', sheetsTmp);

function run(extra) {
  return new Promise((done) => {
    const child = spawn(blender, [...base, ...extra], { cwd: root });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('close', (code) => done({ code, out, err }));
  });
}

if (flag('list')) {
  const r = await run(['--list']);
  const line = r.out.split('\n').find((l) => l.startsWith('ISOKIT-LIST '));
  if (!line) {
    console.error(r.out + r.err);
    process.exit(1);
  }
  for (const m of JSON.parse(line.slice(12))) console.log(`${m.name.padEnd(34)} ${m.kind.padEnd(9)} ${m.footprint.join('x')}  ${m.brief}`);
  process.exit(0);
}

if (strips) {
  rmSync(sheetsTmp, { recursive: true, force: true });
  mkdirSync(sheetsTmp, { recursive: true });
}
const jobs = Math.max(1, Number(values('jobs')[0] ?? Math.max(1, cpus().length - 2)));
const started = Date.now();
const results = await Promise.all(Array.from({ length: jobs }, (_, k) => run(['--shard', `${k}/${jobs}`])));
let built = 0;
let failed = false;
for (const r of results) {
  for (const line of r.out.split('\n')) {
    if (line.startsWith('ISOKIT-BUILT')) {
      built++;
      if (!flag('quiet')) console.log(line.slice(13));
    } else if (line.startsWith('ISOKIT-FAILED')) {
      console.error(line);
    }
  }
  if (r.code !== 0) {
    failed = true;
    const tail = (r.out + r.err).split('\n').filter((l) => !l.startsWith('Fra:') && l.trim()).slice(-25);
    console.error(tail.join('\n'));
  }
}
console.log(`assets: ${built} model(s) built in ${((Date.now() - started) / 1000).toFixed(1)} s`);
if (failed) process.exit(1);

let registered = [];
/** Sentences of a design brief: what the model is, its silhouette, its identity colours. */
function briefSentences(brief) {
  return String(brief ?? '')
    .split(/\.(?:\s|$)/)
    .filter((part) => part.trim().length > 0).length;
}

// The manifest lists every registered generator and the size of its design brief. `npm run assets:check`
// compares it with the built files, so a generator without a file (or the reverse) fails lint.
{
  const r = await run(['--list']);
  const line = r.out.split('\n').find((l) => l.startsWith('ISOKIT-LIST '));
  if (!line) {
    console.error(r.out + r.err);
    process.exit(1);
  }
  registered = JSON.parse(line.slice(12));
  if (values('only').length === 0) {
    // One line per model: name, kind, footprint and how many sentences its design brief has. The
    // briefs themselves live in the generators (`npm run assets:build -- --list` prints them).
    const lines = registered.map((m) => JSON.stringify({ name: m.name, kind: m.kind, footprint: m.footprint, briefSentences: briefSentences(m.brief) }));
    writeFileSync(join(root, 'tools', 'blender', 'manifest.json'), `[\n${lines.join(',\n')}\n]\n`);
  }
}

if (flag('detail')) {
  // Experiment 6.1: the detail texture is made by a Blender script too.
  const out = join(root, 'src', 'core', 'render', 'textures', 'detail.png');
  mkdirSync(dirname(out), { recursive: true });
  const r = spawnSync(blender, ['-b', '-P', join(root, 'tools', 'blender', 'detail_texture.py'), '--', '--out', out], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.includes('ISOKIT-DETAIL')) {
    console.error(r.stdout + r.stderr);
    process.exit(1);
  }
  console.log(`detail texture: ${out}`);
}

if (flag('portraits')) {
  // Experiment 6.3: the first day view of each landmark's strip, squared and scaled down. The
  // file is named after the structure's key (`power/coal` -> `power.coal.jpg`).
  const out = join(root, 'src', 'core', 'render', 'portraits');
  mkdirSync(out, { recursive: true });
  let count = 0;
  for (const m of registered) {
    if (m.kind !== 'landmark' && m.kind !== 'hero') continue;
    const strip = join(sheetsTmp, `${m.name.replace('/', '__')}.day.png`);
    if (!existsSync(strip)) continue;
    const r = spawnSync('convert', [strip, '-crop', '25%x100%+0+0', '+repage', '-gravity', 'center', '-crop', '1:1', '+repage', '-resize', '128x128', '-strip', '-quality', '82', join(out, `${m.name.replace('/', '.')}.jpg`)]);
    if (r.status !== 0) {
      console.error(String(r.stderr));
      process.exit(1);
    }
    count++;
  }
  console.log(`portraits: ${count} written to ${out}`);
}

if (flag('sheets')) {
  // One image per family: the strips of its models stacked, each labelled with the model name.
  mkdirSync(sheetsOut, { recursive: true });
  const strips = readdirSync(sheetsTmp).filter((f) => f.endsWith('.day.png')).sort();
  const families = new Map();
  for (const f of strips) {
    const name = f.slice(0, -8);
    const [slice, file] = name.split('__');
    const family = familyOf(slice, file);
    if (!families.has(family)) families.set(family, []);
    families.get(family).push(name);
  }
  for (const [family, names] of families) {
    const rows = [];
    for (const name of names) {
      const row = join(sheetsTmp, `${name}.row.png`);
      const r = spawnSync('convert', [join(sheetsTmp, `${name}.day.png`), join(sheetsTmp, `${name}.night.png`), '+append', '-gravity', 'NorthWest', '-fill', 'white', '-undercolor', '#00000090', '-pointsize', '15', '-annotate', '+6+4', ` ${name.replace('__', '/')} `, row]);
      if (r.status !== 0) {
        console.error(String(r.stderr));
        process.exit(1);
      }
      rows.push(row);
    }
    const out = join(sheetsOut, `sheet-${family}.jpg`);
    const r = spawnSync('convert', [...rows, '-append', '-quality', '86', out]);
    if (r.status !== 0) {
      console.error(String(r.stderr));
      process.exit(1);
    }
    console.log(`sheet: ${out} (${names.length} models)`);
  }
}

/** Contact-sheet family of a model: zone buildings by class, stage group and era, others by slice. */
function familyOf(slice, file) {
  const zone = /^([rci])(\d)_(\d)_(\d)$/.exec(file);
  if (slice === 'zoning' && zone) return `zoning-${zone[1]}-era${zone[4]}-${Number(zone[2]) <= 2 ? 'low' : 'high'}`;
  if (slice === 'zoning') return 'zoning-lots';
  return existsSync(join(root, 'src', 'features', slice)) || slice === 'core' ? slice : 'misc';
}
