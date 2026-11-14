// Build id for the multiplayer version check: a hash of every source file under src/, so a page
// and the city server only play together on the same game code, whatever machine built them.
// Used by vite.config.ts (the page) and server/build.mjs (the city server bundle).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** @param {string} root the project root */
export function buildId(root) {
  const h = createHash('sha256');
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|json|glsl)$/.test(name) && !/\.test\.ts$/.test(name)) h.update(relative(root, p).split(sep).join('/')).update(readFileSync(p));
    }
  };
  walk(join(root, 'src'));
  return h.digest('hex').slice(0, 12);
}
