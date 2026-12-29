import type { NextConfig } from 'next';
import path from 'node:path';

const root = path.resolve(process.cwd(), '..');
const release = process.env.WORKSPACE_WEB_REVISION;
const config: NextConfig = {
  output: 'standalone',
  agentRules: false,
  experimental: { agentUpgrade: false },
  outputFileTracingRoot: root,
  ...(release && release !== 'local'
    ? { deploymentId: release, generateBuildId: async () => release }
    : {}),
  turbopack: {
    root,
    rules: { 'emoji-unicode-18.txt': { type: 'text' } },
    resolveAlias: {
      '@/webEnv': './src/webEnv.next.ts',
      '@workspace/demo': './src/data/demo.stub.ts',
    },
  },
  async headers() {
    return [{ source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] }];
  },
};
export default config;
