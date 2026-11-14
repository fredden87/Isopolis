import { defineConfig } from '@playwright/test';

const viewport = { width: 1366, height: 768 };
/** Port of `vite preview` for the tests (E2E_PORT when 4173 is taken by something else). */
const port = Number(process.env['E2E_PORT'] ?? 4173);

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: {
          args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        },
      },
    },
    // Lockstep multiplayer needs bit-identical simulations in every engine (docs/MULTIPLAYER_PLAN.md 0.6).
    { name: 'firefox', testMatch: /determinism\.spec\.ts/, use: { browserName: 'firefox' } },
    { name: 'webkit', testMatch: /determinism\.spec\.ts/, use: { browserName: 'webkit' } },
  ],
  webServer: {
    // End-to-end tests always run against a fresh production build, with the city server inside
    // `vite preview` keeping its cities in a fresh directory.
    command: `rm -rf tmp/e2e-cities && npm run build && npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    env: { ISOPOLIS_MP_DATA_DIR: 'tmp/e2e-cities' },
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120000,
  },
});
