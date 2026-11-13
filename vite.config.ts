import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  base: './',
  resolve: { alias: { '@core': r('./src/core'), '@features': r('./src/features') } },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, sourcemap: false },
  server: { host: '127.0.0.1' },
  test: {
    include: ['src/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    pool: 'threads',
  },
});
