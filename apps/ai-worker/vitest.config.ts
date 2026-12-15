import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './wrangler.test.jsonc' },
      miniflare: {
        workers: [
          {
            name: 'shac-node-worker-mock',
            modules: true,
            scriptPath: './test/mock-node-worker.mjs',
            compatibilityDate: '2026-11-01',
            compatibilityFlags: ['nodejs_compat'],
            d1Databases: {
              DB: '41e8aaa0-5e15-430f-a72b-542cdbab5227',
            },
          },
        ],
      },
    }),
  ],
});
