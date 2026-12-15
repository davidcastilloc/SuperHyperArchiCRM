import { readFileSync } from 'node:fs';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const aiWorkerBundlePath = new URL('../ai-worker/dist/index.js', import.meta.url);
const aiWorkerScript = readFileSync(aiWorkerBundlePath, 'utf8');

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './wrangler.test.jsonc' },
      miniflare: {
        workers: [
          {
            name: 'shac-ai-worker',
            modules: [{ type: 'ESModule', path: 'index.js', contents: aiWorkerScript }],
            compatibilityDate: '2026-11-01',
            compatibilityFlags: ['nodejs_compat'],
            d1Databases: {
              DB: '41e8aaa0-5e15-430f-a72b-542cdbab5227',
            },
            kvNamespaces: {
              CONFIG_KV: '33d6aff38ad84e24a606c4d8725b7322',
              SESSION_KV: 'f972d4cb62b840288cf6e369c4869f70',
            },
            durableObjects: {
              STAFF_COPILOT_AGENT: { className: 'StaffCopilotAgent', useSQLite: true },
              CUSTOMER_CONCIERGE_AGENT: { className: 'CustomerConciergeAgent', useSQLite: true },
            },
            bindings: {
              AI_GATEWAY_ID: 'shac-ai-gateway',
              AI_GATEWAY_ACCOUNT_ID: 'aedd0159259bcb5220041dfe0f088976',
            },
          },
        ],
      },
    }),
  ],
});
