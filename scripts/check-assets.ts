// Validates the built model assets without Blender (docs/BLENDER_ASSETS_PLAN.md step 1.10).
// Part of `npm run lint`:
//
//   npm run assets:check            validate everything, print one summary line
//   npm run assets:check -- --list  also print triangles and size per model
//
// For every src/**/render/models/*.glb it checks
//   - the file decodes with the game's reader and names itself after its path,
//   - every role is a palette role or a known slot (the reader refuses anything else),
//   - the stored hash equals the hash of its sources (isokit, build.py and the generator's
//     folder), so a file that was not rebuilt after an art change fails,
//   - nothing lies below the ground, there are no bottom faces, and the model stays inside its
//     footprint plus the overhang it declares (moving parts are built around their own joint and
//     are exempt from the first two),
//   - both levels of detail are within the triangle budget of the model's kind,
//   - landmarks use palette roles only (slots are for the families whose views fill them),
// and that the files and tools/blender/manifest.json (the list of registered generators) agree.
// It also enforces the download budget (gzip, as a web server sends the files).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { assetTriangles, decodeAsset, type MeshAsset, type MeshPrimitive } from '../src/core/render/assets';
import { ASSET_BUDGETS, DOWNLOAD_BUDGET, STARTUP_BUDGET, budgetOf } from '../src/core/render/assetBudgets';

// Each slice says in render/packs.ts which of its models load before the first frame.
const PACKS = import.meta.glob('../src/features/*/render/packs.ts', { eager: true }) as Record<string, { isStartupModel?: (file: string) => boolean }>;
function isStartupAsset(name: string): boolean {
  const [slice, file] = name.split('/') as [string, string];
  // The construction-site kit is registered by core itself and loads at start-up.
  if (slice === 'core') return file.startsWith('site_');
  return PACKS[`../src/features/${slice}/render/packs.ts`]?.isStartupModel?.(file) ?? false;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tools = join(root, 'tools', 'blender');
const problems: string[] = [];
const list = process.argv.includes('--list');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.glb') && dir.endsWith(join('render', 'models'))) out.push(p);
  }
  return out;
}

/** `<slice>/<file>` of a built file: src/features/<slice>/render/models/<file>.glb or src/core/render/models/<file>.glb. */
function nameOf(path: string): string {
  const parts = relative(join(root, 'src'), path).split(sep);
  const file = parts[parts.length - 1]!.replace(/\.glb$/, '');
  return parts[0] === 'core' ? `core/${file}` : `${parts[1]}/${file}`;
}

/** Kinds whose views pass slot colours to GeoBuilder.asset(). */
const SLOT_KINDS = ['zone12', 'zone34', 'zone5', 'lot', 'tree', 'car', 'vehicle', 'craft', 'prop', 'actor'];

const hashCache = new Map<string, string>();
/** The same digest tools/blender/build.py stores in extras.hash. */
function sourceHash(slice: string): string | null {
  const cached = hashCache.get(slice);
  if (cached) return cached;
  const folder = join(tools, 'assets', slice);
  if (!existsSync(folder)) return null;
  const py = (dir: string): string[] =>
    readdirSync(dir)
      .filter((f) => f.endsWith('.py'))
      .sort()
      .map((f) => join(dir, f));
  const files = [...py(join(tools, 'isokit')), join(tools, 'build.py'), ...py(folder)];
  const h = createHash('sha256');
  for (const file of files) {
    const data = Buffer.from(readFileSync(file).toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    h.update(`${relative(tools, file).split(sep).join('/')}\n`);
    h.update(`${data.length}\n`);
    h.update(data);
  }
  const digest = h.digest('hex').slice(0, 16);
  hashCache.set(slice, digest);
  return digest;
}

function checkGeometry(name: string, asset: MeshAsset, prim: MeshPrimitive, label: string, body: boolean): void {
  const [minX, minY, minZ, maxX, , maxZ] = prim.bounds;
  if (prim.count === 0) return;
  if (body && minY < -asset.below - 0.002) problems.push(`${name} ${label}: geometry below the ground (y = ${minY.toFixed(3)}, allowed ${-asset.below})`);
  let bottoms = 0;
  for (let t = 0; t < prim.count; t += 3) if (prim.normal[t * 3 + 1]! < -0.9) bottoms++;
  // (A moving part may keep them: a rotor turns over, so its undersides come into view.)
  if (body && bottoms > 0) problems.push(`${name} ${label}: ${bottoms} bottom face(s); models are open at the bottom`);
  if (body) {
    const limX = asset.footprint[0] / 2 + asset.overhang + 0.005;
    const limZ = asset.footprint[1] / 2 + asset.overhang + 0.005;
    if (minX < -limX || maxX > limX || minZ < -limZ || maxZ > limZ) {
      problems.push(
        `${name} ${label}: outside its footprint ${asset.footprint.join('x')} + overhang ${asset.overhang} (x ${minX.toFixed(2)}..${maxX.toFixed(2)}, z ${minZ.toFixed(2)}..${maxZ.toFixed(2)})`,
      );
    }
  }
}

const files = walk(join(root, 'src')).sort();
const seen = new Set<string>();
let raw = 0;
let zipped = 0;
let startupZipped = 0;
const rows: string[] = [];
const totals = new Map<string, { n: number; t0: number; t1: number; gz: number }>();
for (const path of files) {
  const name = nameOf(path);
  seen.add(name);
  const buf = readFileSync(path);
  let asset: MeshAsset;
  try {
    asset = decodeAsset(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  } catch (err) {
    problems.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    continue;
  }
  if (asset.name !== name) problems.push(`${name}: the file says it is "${asset.name}"`);
  const slice = name.split('/')[0]!;
  const expected = sourceHash(slice);
  if (!expected) problems.push(`${name}: no generator folder tools/blender/assets/${slice}`);
  else if (asset.hash !== expected) problems.push(`${name}: stale (built from other sources); run npm run assets:build`);
  const budget = budgetOf(asset.kind, asset.footprint);
  const t0 = assetTriangles(asset, 0);
  const t1 = assetTriangles(asset, 1);
  if (!budget) problems.push(`${name}: unknown kind "${asset.kind}" (known: ${Object.keys(ASSET_BUDGETS).join(', ')})`);
  else {
    if (t0 > budget[0]) problems.push(`${name}: lod0 has ${t0} triangles, the ${asset.kind} budget is ${budget[0]}`);
    if (t1 > budget[1]) problems.push(`${name}: lod1 has ${t1} triangles, the ${asset.kind} budget is ${budget[1]}`);
  }
  if (t1 > t0) problems.push(`${name}: lod1 (${t1}) has more triangles than lod0 (${t0})`);
  // Slots are colours the view fills in. Only the families whose views do that may use them;
  // anywhere else a slot would be drawn in the loud "missing slot" colour.
  if (!SLOT_KINDS.includes(asset.kind)) {
    const slotted = asset.roles.filter((r) => r.slot !== null || r.glowSlot !== null).map((r) => r.name);
    if (slotted.length > 0) problems.push(`${name}: a ${asset.kind} model may not use slots (${slotted.join(', ')}); use palette roles`);
  }
  if (t0 === 0) problems.push(`${name}: empty model`);
  checkGeometry(name, asset, asset.lods[0], 'lod0', true);
  checkGeometry(name, asset, asset.lods[1], 'lod1', true);
  for (const [node, pair] of Object.entries(asset.nodes)) {
    checkGeometry(name, asset, pair[0], `${node}.lod0`, false);
    checkGeometry(name, asset, pair[1], `${node}.lod1`, false);
  }
  const gz = gzipSync(buf, { level: 9 }).length;
  raw += buf.length;
  if (asset.kind !== 'reference') {
    zipped += gz;
    if (isStartupAsset(name)) startupZipped += gz;
  }
  const family = `${slice}:${asset.kind}`;
  const tot = totals.get(family) ?? { n: 0, t0: 0, t1: 0, gz: 0 };
  tot.n++;
  tot.t0 += t0;
  tot.t1 += t1;
  tot.gz += gz;
  totals.set(family, tot);
  rows.push(`${name.padEnd(34)} ${asset.kind.padEnd(9)} lod0 ${String(t0).padStart(5)}  lod1 ${String(t1).padStart(5)}  ${String(buf.length).padStart(7)} B  gzip ${String(gz).padStart(6)} B`);
}

// The manifest lists every registered generator; it is rewritten by every asset build.
const manifestPath = join(tools, 'manifest.json');
if (!existsSync(manifestPath)) problems.push('tools/blender/manifest.json is missing; run npm run assets:build');
else {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Array<{ name: string; briefSentences: number }>;
  const names = new Set(manifest.map((m) => m.name));
  for (const m of manifest) {
    if (!seen.has(m.name)) problems.push(`${m.name}: registered generator without a built file; run npm run assets:build`);
    if (!(m.briefSentences >= 3)) problems.push(`${m.name}: the generator needs a design brief (what it is, its silhouette, its identity colours)`);
  }
  for (const name of seen) if (!names.has(name)) problems.push(`${name}: built file without a registered generator`);
}
if (zipped > DOWNLOAD_BUDGET) problems.push(`Model files are ${(zipped / 1e6).toFixed(2)} MB compressed; the budget is ${(DOWNLOAD_BUDGET / 1e6).toFixed(1)} MB`);
if (startupZipped > STARTUP_BUDGET) problems.push(`Start-up models are ${(startupZipped / 1e6).toFixed(2)} MB compressed; the budget is ${(STARTUP_BUDGET / 1e6).toFixed(1)} MB`);

if (list) {
  for (const r of rows) console.log(r);
  console.log('');
  for (const [family, t] of [...totals].sort()) {
    console.log(`${family.padEnd(22)} ${String(t.n).padStart(3)} models  avg lod0 ${String(Math.round(t.t0 / t.n)).padStart(5)}  avg lod1 ${String(Math.round(t.t1 / t.n)).padStart(5)}  gzip ${(t.gz / 1024).toFixed(0)} KB`);
  }
}
if (problems.length) {
  console.error(`Asset check FAILED (${problems.length}):`);
  for (const p of problems.slice(0, 60)) console.error('  - ' + p);
  process.exit(1);
}
console.log(
  `Asset check passed: ${files.length} models, ${(raw / 1e6).toFixed(2)} MB, ${(zipped / 1e6).toFixed(2)} MB compressed (start-up ${(startupZipped / 1e6).toFixed(2)} MB).`,
);
