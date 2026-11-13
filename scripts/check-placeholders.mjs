// Fails when src/ contains placeholders (section 0.7 of the build brief).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const patterns = [
  [/\bTODO\b/, 'TODO'],
  [/\bFIXME\b/, 'FIXME'],
  [/\bXXX\b/, 'XXX'],
  [/\bHACK\b/, 'HACK'],
  [/not\s+implemented/i, '"not implemented"'],
  [/\bunimplemented\b/i, '"unimplemented"'],
  [/left as an exercise/i, '"left as an exercise"'],
  [/\bplaceholder\b(?!\s*[=:]|["'])/i, '"placeholder"'],
  [/\bstub(bed)?\b/i, '"stub"'],
];
const allow = /placeholder-ok/;
const problems = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx|css|html)$/.test(name)) scan(p);
  }
}
function scan(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (allow.test(line)) return;
    for (const [re, label] of patterns) {
      if (re.test(line)) problems.push(`${relative(root, file)}:${i + 1}: ${label}: ${line.trim().slice(0, 100)}`);
    }
  });
}
walk(src);
if (problems.length) {
  console.error(`Placeholder check FAILED (${problems.length}):`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log('Placeholder check passed.');
