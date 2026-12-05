import type {
  IntegrationBundle,
  IntegrationDefinition,
} from '@open-mercato/shared/modules/integrations/types'

export const integration: IntegrationDefinition = {
  id: 'storage_r2',
  title: 'Cloudflare R2 Object Storage',
  description:
    'Zero-egress edge object storage via native Cloudflare R2 Worker bindings and S3-compatible presigned uploads.',
  category: 'storage',
  hub: 'storage_hubs',
  icon: 'cloudflare',
  package: '@open-mercato/storage-r2',
  version: '0.11.0',
  author: 'Open Mercato Team',
  company: 'Open Mercato',
  license: 'MIT',
  tags: ['cloudflare', 'r2', 'storage', 'serverless', 'edge'],
  credentials: {
    fields: [
      {
        key: 'bindingName',
        label: 'Worker R2 Binding Name',
        type: 'text',
        required: false,
        placeholder: 'ATTACHMENTS_BUCKET',
        helpText: 'Cloudflare Worker R2Bucket binding configured in wrangler.jsonc.',
      },
      {
        key: 'bucket',
        label: 'R2 Bucket Name',
        type: 'text',
        required: true,
        placeholder: 'crm-attachments',
        helpText: 'The Cloudflare R2 bucket where tenant attachments are stored.',
      },
      {
        key: 'accountId',
        label: 'Cloudflare Account ID (optional for presigned uploads)',
        type: 'text',
        required: false,
        placeholder: '0123456789abcdef0123456789abcdef',
      },
      {
        key: 'accessKeyId',
        label: 'R2 S3 Access Key ID (optional for presigned uploads)',
        type: 'text',
        required: false,
      },
      {
        key: 'secretAccessKey',
        label: 'R2 S3 Secret Access Key (optional for presigned uploads)',
        type: 'secret',
        required: false,
      },
    ],
  },
}

export const integrations: IntegrationDefinition[] = [integration]
export const bundles: IntegrationBundle[] = []
export const bundle: IntegrationBundle | undefined = undefined
