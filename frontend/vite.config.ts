import { defineConfig, loadEnv, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { lanReload } from './scripts/lanReload.ts';

const demoModule = normalizePath(fileURLToPath(new URL('./src/data/demo.ts', import.meta.url)));
const demoStub = normalizePath(fileURLToPath(new URL('./src/data/demo.stub.ts', import.meta.url)));
/** Keeps the demo dataset out of every build except the demo build. */
function excludeDemoData(keep: boolean): Plugin {
  return {
    name: 'exclude-demo-data',
    enforce: 'pre',
    apply: 'build',
    async resolveId(source, importer, options) {
      if (keep || !importer || !/(^|\/)demo$/.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved?.id === demoModule ? demoStub : null;
    },
  };
}
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    ...(mode === 'test' ? [] : [tailwindcss()]),
    ...(mode === 'lan' ? [lanReload()] : []),
    excludeDemoData(
      mode === 'demo' ||
        { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }.VITE_DATA_MODE === 'demo',
    ),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  base: './',
  server: {
    port: 5173,
    ...(mode === 'lan' ? { hmr: false, ws: false } : {}),
    fs: { allow: ['.', '../shared'] },
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:8080',
        changeOrigin: false,
      },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    ...(mode === 'demo'
      ? { cssCodeSplit: false, rolldownOptions: { output: { codeSplitting: false } } }
      : {}),
  },
}));
