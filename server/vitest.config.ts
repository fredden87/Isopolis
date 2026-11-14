import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const r = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

// The end-to-end tests run real game clients from ../src next to the real server. Client modules
// they import refer to models as `x.glb?gz` (a URL in the game's build, see ../vite.config.ts);
// here the URL is never fetched.
export default defineConfig({
  resolve: { alias: { '@core': r('../src/core'), '@features': r('../src/features') } },
  plugins: [
    {
      name: 'isopolis:model-urls',
      enforce: 'pre',
      load(id) {
        return id.endsWith('.glb?gz') ? `export default ${JSON.stringify(id.slice(0, -'?gz'.length))};` : null;
      },
    },
  ],
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
    pool: 'threads',
  },
});
