import { defineConfig } from '@playwright/test';

const target = process.env.QA_BASE_URL;
if (!target) throw new Error('Set QA_BASE_URL to your disposable QA deployment.');
const base = new URL(target);
if (
  !['http:', 'https:'].includes(base.protocol) ||
  base.pathname !== '/' ||
  base.search ||
  base.hash ||
  base.username ||
  base.password
) {
  throw new Error('QA_BASE_URL must be an HTTP(S) origin.');
}

const local = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
const confirmed = process.env.QA_DISPOSABLE_ORIGIN === base.origin;
if ((!local || base.port === '8080') && !confirmed) {
  throw new Error('To test this URL, set QA_DISPOSABLE_ORIGIN to the same disposable fixture origin.');
}

export default defineConfig({
  testDir: './e2e',
  outputDir: process.env.QA_OUTPUT_DIR || '../.superpowers/sdd/nextjs-bun/playwright',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 12_000 },
  use: {
    baseURL: base.origin,
    browserName: 'chromium',
    channel: process.env.QA_CHANNEL || undefined,
    viewport: { width: 1366, height: 900 },
    trace: 'off',
  },
});
