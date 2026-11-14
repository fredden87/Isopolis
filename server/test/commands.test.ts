/** The relay knows the network mode of every command of the game. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { commandNet } from '../src/commands';

const features = fileURLToPath(new URL('../../src/features/', import.meta.url));
const list = readFileSync(fileURLToPath(new URL('../src/commands.ts', import.meta.url)), 'utf8');

describe('relay command modes', () => {
  it('loads the contracts of every slice', () => {
    const slices = readdirSync(features).filter((s) => existsSync(`${features}${s}/contracts.ts`));
    expect(slices.length).toBeGreaterThan(10);
    for (const s of slices) expect(list, `server/src/commands.ts misses ${s}`).toContain(`'../../src/features/${s}/contracts'`);
  });

  it('knows local and host commands', () => {
    expect(commandNet('core.load')).toBe('host');
    expect(commandNet('core.newGame')).toBe('host');
    expect(commandNet('core.debugDesync')).toBe('local');
    expect(commandNet('graphs.history')).toBe('local');
    expect(commandNet('demo.load')).toBe('host');
    expect(commandNet('transport.build')).toBe('replicated');
  });
});
