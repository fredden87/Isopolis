// Writes the game's palette as JSON for the Blender tools (tools/blender/palette.json).
//
//   npx vite-node scripts/export-palette.ts
//
// The file is generated on every asset build and is not committed: `src/core/render/palette.ts`
// stays the single place where colours are tuned. Blender only needs it for the contact sheets;
// built assets store role names, never colour values.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { paletteGroups } from '../src/core/render/assets';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../tools/blender/palette.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(paletteGroups(), null, 1));
console.log(`palette: ${out}`);
