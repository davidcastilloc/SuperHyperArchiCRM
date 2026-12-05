export interface OpenNextCloudflareConfig {
  readonly default: {
    readonly override: {
      readonly wrapper: 'cloudflare-node'
      readonly converter: 'edge'
      readonly proxyExternalRequest: 'fetch'
    }
  }
  readonly incrementalCache: {
    readonly strategy: 'r2'
    readonly bucketBinding: string
  }
  readonly tagCache: {
    readonly strategy: 'd1'
    readonly databaseBinding: string
  }
  readonly queue: {
    readonly strategy: 'cloudflare-queue'
    readonly queueBinding: string
  }
}

export const openNextCloudflareConfig: OpenNextCloudflareConfig = {
  default: {
    override: {
      wrapper: 'cloudflare-node',
      converter: 'edge',
      proxyExternalRequest: 'fetch',
    },
  },
  incrementalCache: {
    strategy: 'r2',
    bucketBinding: 'NEXT_INC_CACHE_R2_BUCKET',
  },
  tagCache: {
    strategy: 'd1',
    databaseBinding: 'CRM_EDGE_DIRECTORY',
  },
  queue: {
    strategy: 'cloudflare-queue',
    queueBinding: 'CRM_QUEUE',
  },
}

export default openNextCloudflareConfig
