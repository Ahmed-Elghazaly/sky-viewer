import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end smoke tests against the production build.
 *
 * `npm run test:e2e` builds the app, serves it with `vite preview`, and
 * drives it in a phone-sized Chromium. Set CHROMIUM_PATH to use a browser
 * that is already installed instead of Playwright's own download.
 */
const executablePath = process.env.CHROMIUM_PATH;

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    ...devices['Pixel 7'],
    timezoneId: 'Africa/Cairo',
    ...(executablePath
      ? { launchOptions: { executablePath, args: ['--no-sandbox', '--headless=new'] } }
      : {}),
  },
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
