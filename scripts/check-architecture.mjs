// Architecture rules (docs/isopolis-oneshot-prompt.md section 4), enforced in `npm run lint`.
//  1. core/ never imports from features/ or app/.
//  2. A slice imports only from core/, from itself, and from other slices' contracts.ts.
//  3. Code under any sim/ folder never imports Three.js and never touches the DOM.
//  4. No utils/ or common/ dumping grounds; no top-level sim/, render/ or ui/ folders.
//  5. Determinism (docs/MULTIPLAYER_PLAN.md step 0.3): simulation code runs in every player's
//     browser in lockstep, so it may not use functions whose results differ between JavaScript
//     engines or machines: transcendental Math functions, `**`, Math.random, Date,
//     performance.now (profiling in scheduler.ts only), Intl and toLocaleString. Use the
//     helpers in core/sim/detMath.ts instead.
//  6. The city server (server/, docs/MULTIPLAYER_SERVER_PLAN.md) runs in Node: nothing it reaches,
//     directly or through src/, may be render, ui or audio code, a slice's client part, Three.js,
//     or touch the DOM.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const problems = [];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts)$/.test(name)) out.push(p);
  }
  return out;
}

function importsOf(text) {
  const out = [];
  const re = /(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function resolveImport(file, spec) {
  if (spec.startsWith('@core/')) return join(src, 'core', spec.slice(6));
  if (spec.startsWith('@features/')) return join(src, 'features', spec.slice(10));
  if (spec.startsWith('.')) return resolve(dirname(file), spec);
  return null; // package import
}

const posix = (p) => p.split(sep).join('/');

for (const forbidden of ['sim', 'render', 'ui', 'utils', 'common']) {
  if (existsSync(join(src, forbidden))) problems.push(`src/${forbidden}/ is not allowed (organize by feature slice)`);
}

for (const file of walk(src)) {
  const rel = posix(relative(src, file));
  const text = readFileSync(file, 'utf8');
  const parts = rel.split('/');
  const area = parts[0];
  const slice = area === 'features' ? parts[1] : null;
  const isSim = parts.includes('sim');
  if (/(^|\/)(utils|common|helpers|shared)\//.test(rel) && area !== 'core') {
    problems.push(`${rel}: utils/common/helpers/shared folders are not allowed in slices`);
  }
  for (const spec of importsOf(text)) {
    const target = resolveImport(file, spec);
    if (isSim && (spec === 'three' || spec.startsWith('three/'))) {
      problems.push(`${rel}: sim code imports Three.js (${spec})`);
    }
    if (!target) continue;
    const trel = posix(relative(src, target));
    const tparts = trel.split('/');
    if (area === 'core' && (tparts[0] === 'features' || tparts[0] === 'app')) {
      problems.push(`${rel}: core/ imports ${trel}`);
    }
    if (area === 'features' && tparts[0] === 'app') problems.push(`${rel}: a slice imports from app/ (${trel})`);
    if (area === 'features' && tparts[0] === 'features' && tparts[1] !== slice) {
      const leaf = tparts.slice(2).join('/').replace(/\.ts$/, '');
      if (leaf !== 'contracts') {
        problems.push(`${rel}: imports another slice's internals (${trel}); only its contracts.ts is allowed`);
      }
    }
    if (isSim) {
      // sim code may not reach into render/ or ui/ folders (they depend on Three.js / the DOM)
      if (tparts.includes('render') || tparts.includes('ui') || tparts.includes('audio')) {
        if (!(tparts[0] === 'core' && tparts[1] === 'render' && tparts[2] === 'never')) {
          problems.push(`${rel}: sim code imports client code (${trel})`);
        }
      }
    }
  }
  if (isSim && !/\.test\.ts$/.test(rel)) {
    const stripped = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    if (/\b(document|window|localStorage|indexedDB|HTMLElement|requestAnimationFrame)\b\s*[.(]/.test(stripped)) {
      problems.push(`${rel}: sim code touches the DOM`);
    }
  }
}

/** Files that run inside the deterministic simulation (and the config they import). */
function isDeterministic(rel) {
  if (/\.test\.ts$/.test(rel)) return false;
  if (/^features\/[^/]+\/sim\//.test(rel)) return true;
  if (/^features\/[^/]+\/(config|persistence)\.ts$/.test(rel)) return true;
  return /^core\/(sim|tick|grid|persistence)\//.test(rel);
}
const BANNED = [
  { re: /\bMath\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt)\b/, what: 'a transcendental Math function (use core/sim/detMath.ts)' },
  { re: /\*\*/, what: 'the ** operator (engine-dependent, like Math.pow)' },
  { re: /\bMath\.random\b/, what: 'Math.random (use sim.rng)' },
  { re: /\bDate\s*[.(]|\bnew\s+Date\b/, what: 'Date' },
  { re: /\bperformance\.now\b/, what: 'performance.now', allow: ['core/tick/scheduler.ts'] },
  { re: /\bIntl\b/, what: 'Intl' },
  { re: /\.toLocale\w*\s*\(/, what: 'toLocaleString (use formatInt from core/sim)' },
];
// IndexedDB save slots are browser storage, not simulation state (savedAt is not hashed).
const DETERMINISM_EXEMPT = new Set(['core/persistence/slots.ts']);
/** Resolves an import to a source file under src/, or null. */
function sourceFile(file, spec) {
  const target = resolveImport(file, spec);
  if (!target) return null;
  for (const candidate of [target, `${target}.ts`, join(target, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}
// Everything simulation code imports runs in the simulation too: follow the imports.
const deterministic = new Set();
const pending = walk(src).filter((f) => isDeterministic(posix(relative(src, f))));
while (pending.length) {
  const file = pending.pop();
  if (deterministic.has(file)) continue;
  deterministic.add(file);
  for (const spec of importsOf(readFileSync(file, 'utf8').replace(/^\s*import\s+type\b.*$/gm, ''))) {
    const dep = sourceFile(file, spec);
    if (dep && !deterministic.has(dep) && !/\.test\.ts$/.test(dep)) pending.push(dep);
  }
}
for (const file of deterministic) {
  const rel = posix(relative(src, file));
  if (DETERMINISM_EXEMPT.has(rel)) continue;
  const lines = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '')
    .split('\n');
  lines.forEach((line, k) => {
    for (const b of BANNED) {
      if (b.allow?.includes(rel)) continue;
      if (b.re.test(line)) problems.push(`${rel}:${k + 1}: simulation code uses ${b.what}`);
    }
  });
}

// Rule 6: everything the city server reaches.
const serverDir = join(root, 'server');
const serverFiles = existsSync(serverDir)
  ? readdirSync(serverDir)
      .filter((n) => /\.(ts|mts)$/.test(n) && !/\.d\.m?ts$/.test(n) && n !== 'vite.ts')
      .map((n) => join(serverDir, n))
  : [];
const isClientCode = (rel) => /^src\/core\/(render|ui|audio|client)\//.test(rel) || /^src\/features\/[^/]+\/(ui|render)\//.test(rel) || /^src\/features\/[^/]+\/client\.ts$/.test(rel) || (/^src\/app\//.test(rel) && rel !== 'src/app/simSlices.ts');
const reached = new Map();
const queue = serverFiles.map((f) => [f, null]);
while (queue.length) {
  const [file, from] = queue.pop();
  if (reached.has(file)) continue;
  reached.set(file, from);
  const rel = posix(relative(root, file));
  const text = readFileSync(file, 'utf8');
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  if (isClientCode(rel)) problems.push(`${rel}: client code reached by the city server (through ${posix(relative(root, from ?? file))})`);
  if (/\b(document|window|localStorage|sessionStorage|indexedDB|HTMLElement|requestAnimationFrame)\b\s*[.(]/.test(code) && !/\.test\.ts$/.test(rel)) {
    problems.push(`${rel}: touches the DOM, and the city server reaches it (through ${posix(relative(root, from ?? file))})`);
  }
  for (const spec of importsOf(code.replace(/^\s*import\s+type\b.*$/gm, ''))) {
    if (spec === 'three' || spec.startsWith('three/')) problems.push(`${rel}: imports Three.js, and the city server reaches it`);
    const dep = sourceFile(file, spec);
    if (dep && !reached.has(dep)) queue.push([dep, file]);
  }
}

if (problems.length) {
  console.error(`Architecture check FAILED (${problems.length}):`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log('Architecture check passed.');
