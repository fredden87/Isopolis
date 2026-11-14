import { defineConfig } from '@playwright/test';

const viewport = { width: 1366, height: 768 };

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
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
    // End-to-end tests always run against a fresh production build.
    command: 'npm run build && npm run preview',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 120000,
  },
});
