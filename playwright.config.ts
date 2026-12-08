import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', workers: 1, fullyParallel: false, timeout: 35_000,
  expect: { timeout: 7000 }, reporter: [['list']], outputDir: 'test-results',
});
