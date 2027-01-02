/// <reference types="vitest/config" />
import { defineConfig, loadEnv, normalizePath } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { lanReload } from './scripts/lanReload.ts';

const demoModule = normalizePath(fileURLToPath(new URL('./src/data/demo.ts', import.meta.url)));
const demoStub = normalizePath(fileURLToPath(new URL('./src/data/demo.stub.ts', import.meta.url)));
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    ...(mode === 'test' ? [] : [tailwindcss()]),
    ...(mode === 'lan' ? [lanReload()] : []),
  ],
  css: { postcss: { plugins: [] } },
  resolve: { alias: {
    '@': fileURLToPath(new URL('./src', import.meta.url)),
    '@workspace/demo': mode === 'test' || mode === 'demo' ||
      { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }.VITE_DATA_MODE === 'demo'
      ? demoModule : demoStub,
  } },
  // T006/C12 timeout policy. The slowest DOM test takes about 3.7 s even on one
  // worker, and the default worker count (logical CPUs - 1) on a shared host
  // slows CPU-bound happy-dom tests five-fold, past the 5 s default. Budgets
  // only; assertions and the worker count are unchanged. Evidence:
  // docs/connect-2.0/evidence/T006_REGRESSION_EVIDENCE.md
  test: { exclude: [...configDefaults.exclude, 'e2e/**', '.next*/**'], testTimeout: 15_000, hookTimeout: 30_000 },
  // Go can serve the connected shell at a nested Next bookmark during rollback.
  base: mode === 'demo' ? './' : '/',
  server: {
    port: 5173,
    ...(mode === 'lan' ? { hmr: false, ws: false } : {}),
    fs: { allow: ['.', '../shared'] },
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:8080',
        changeOrigin: false,
        // Live updates, calls and meetings are web sockets under /api
        ws: true,
      },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    ...(mode === 'demo'
      ? { cssCodeSplit: false, rolldownOptions: { output: { codeSplitting: false } } }
      : {
          // recording.html: the picture of a recorded call, opened only by the recorder
          rolldownOptions: {
            input: ['index.html', 'recording.html'].map((page) => fileURLToPath(new URL(page, import.meta.url))),
          },
        }),
  },
}));
