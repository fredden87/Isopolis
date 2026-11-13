// Architecture rules (docs/isopolis-oneshot-prompt.md section 4), enforced in `npm run lint`.
//  1. core/ never imports from features/ or app/.
//  2. A slice imports only from core/, from itself, and from other slices' contracts.ts.
//  3. Code under any sim/ folder never imports Three.js and never touches the DOM.
//  4. No utils/ or common/ dumping grounds; no top-level sim/, render/ or ui/ folders.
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

if (problems.length) {
  console.error(`Architecture check FAILED (${problems.length}):`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log('Architecture check passed.');
