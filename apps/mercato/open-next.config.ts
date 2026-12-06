import { defineCloudflareConfig } from '@opennextjs/cloudflare'
import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache'

export const openNextCloudflareConfig = {
  incrementalCache: {
    strategy: 'r2' as const,
    bucketBinding: 'NEXT_INC_CACHE_R2_BUCKET',
  },
  tagCache: {
    strategy: 'd1' as const,
    databaseBinding: 'CRM_EDGE_DIRECTORY',
  },
  queue: {
    strategy: 'cloudflare-queue' as const,
    queueBinding: 'CRM_QUEUE',
  },
}

const config = defineCloudflareConfig({
  incrementalCache: r2IncrementalCache,
})

config.cloudflare = {
  ...config.cloudflare,
  useWorkerdCondition: false,
}

config.edgeExternals = [
  ...(config.edgeExternals ?? []),
  'puppeteer-core',
  '@node-rs/argon2',
  'isolated-vm',
  'better-sqlite3',
  'sharp',
]

export default config
