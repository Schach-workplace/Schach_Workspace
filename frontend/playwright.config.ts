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
const insecureTLS = process.env.QA_HTTPS_INSECURE === '1';
if (insecureTLS && (!local || !confirmed || base.protocol !== 'https:')) {
  throw new Error('QA_HTTPS_INSECURE requires an explicitly confirmed, loopback-only HTTPS fixture.');
}
const browser = process.env.QA_BROWSER || 'chromium';
if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit') {
  throw new Error('Set QA_BROWSER to chromium, firefox or webkit.');
}
const spki = process.env.QA_CHROMIUM_TLS_SPKI;
if (spki && (!insecureTLS || browser !== 'chromium' || !/^[A-Za-z0-9+/]{43}=$/.test(spki))) {
  throw new Error('QA_CHROMIUM_TLS_SPKI requires a Chromium loopback HTTPS fixture and a SHA-256 SPKI pin.');
}

export default defineConfig({
  testDir: './e2e',
  outputDir: process.env.QA_OUTPUT_DIR || '../.superpowers/sdd/nextjs-bun/playwright',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 12_000 },
  use: {
    baseURL: base.origin,
    browserName: browser,
    channel: process.env.QA_CHANNEL || undefined,
    ignoreHTTPSErrors: insecureTLS,
    launchOptions: spki ? { args: ['--ignore-certificate-errors-spki-list=' + spki] } : {},
    viewport: { width: 1366, height: 900 },
    trace: 'off',
  },
});
