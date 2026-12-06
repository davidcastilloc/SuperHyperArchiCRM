import { randomUUID } from 'node:crypto'
import { EdgeDirectoryRepository, type OpenMercatoCloudflareEnv } from '@open-mercato/cloudflare-runtime'
import { QUEUE_DRIVER_CONTRACT_VERSION } from '@open-mercato/queue/driver'
import type { CloudflareQueueWireMessage } from '@open-mercato/queue-provider-cloudflare'

export interface ForwardableEmailMessage {
  readonly from: string
  readonly to: string
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  setReject(reason: string): void
}

export interface ParsedInboundEmailSummary {
  readonly messageId: string
  readonly subject: string
  readonly from: string
  readonly to: string
  readonly tenantSlug: string
  readonly bodyPreview: string
  readonly rawStorageKey: string | null
}

const MAX_INBOUND_EMAIL_BYTES = 10 * 1024 * 1024

async function readBoundedStreamBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      if (total + value.byteLength > maxBytes) {
        throw new Error('[internal] Inbound email exceeded maximum allowed byte size')
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }

  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

function parseRfc5322HeadersAndBody(rawText: string): {
  headers: Record<string, string>
  bodyText: string
} {
  const separatorIndex = rawText.indexOf('\r\n\r\n')
  const altSeparatorIndex = separatorIndex === -1 ? rawText.indexOf('\n\n') : -1
  const headerEnd =
    separatorIndex !== -1
      ? separatorIndex
      : altSeparatorIndex !== -1
        ? altSeparatorIndex
        : rawText.length
  const bodyStart =
    separatorIndex !== -1
      ? separatorIndex + 4
      : altSeparatorIndex !== -1
        ? altSeparatorIndex + 2
        : rawText.length

  const headerLines = rawText.slice(0, headerEnd).split(/\r?\n/)
  const headers: Record<string, string> = {}
  let activeKey = ''

  for (const line of headerLines) {
    if (/^[ \t]/.test(line) && activeKey) {
      headers[activeKey] = `${headers[activeKey]} ${line.trim()}`
      continue
    }
    const colonIdx = line.indexOf(':')
    if (colonIdx > 0) {
      activeKey = line.slice(0, colonIdx).trim().toLowerCase()
      headers[activeKey] = line.slice(colonIdx + 1).trim()
    }
  }

  return {
    headers,
    bodyText: rawText.slice(bodyStart).trim(),
  }
}

function inferTenantSlugFromRecipient(recipient: string): string {
  const atIndex = recipient.lastIndexOf('@')
  if (atIndex === -1) return 'shared'
  const domainPart = recipient.slice(atIndex + 1).trim().toLowerCase()
  const firstLabel = domainPart.split('.')[0]
  return firstLabel ? firstLabel.replace(/[^a-z0-9_-]/g, '_') : 'shared'
}

export async function ingestInboundEmailToCrm(
  message: ForwardableEmailMessage,
  env: OpenMercatoCloudflareEnv,
): Promise<ParsedInboundEmailSummary> {
  if (message.rawSize > MAX_INBOUND_EMAIL_BYTES) {
    message.setReject('Message exceeds maximum size limit')
    throw new Error('[internal] Rejected oversized inbound email')
  }

  const rawBytes = await readBoundedStreamBytes(message.raw, MAX_INBOUND_EMAIL_BYTES)
  const rawText = new TextDecoder().decode(rawBytes)
  const { headers, bodyText } = parseRfc5322HeadersAndBody(rawText)

  const messageId = (headers['message-id'] || `<${randomUUID()}@cloudflare-email>`).replace(/[<>]/g, '')
  const subject = headers['subject'] || '(no subject)'
  const tenantSlug = inferTenantSlugFromRecipient(message.to)
  let rawStorageKey: string | null = null

  const repo = env.CRM_EDGE_DIRECTORY ? new EdgeDirectoryRepository(env.CRM_EDGE_DIRECTORY) : null
  let claimedKey: string | null = null
  if (repo) {
    const claim = await repo.claimWebhookDelivery({
      provider: 'email',
      deliveryId: messageId,
    })
    if (!claim.accepted) {
      return {
        messageId,
        subject,
        from: message.from,
        to: message.to,
        tenantSlug,
        bodyPreview: bodyText.slice(0, 500),
        rawStorageKey: null,
      }
    }
    claimedKey = claim.deliveryKey
  }

  try {
    if (env.ATTACHMENTS_BUCKET) {
      rawStorageKey = `inbound_emails/org_shared/tenant_${tenantSlug}/${Date.now()}_${randomUUID().slice(0, 8)}.eml`
      await env.ATTACHMENTS_BUCKET.put(rawStorageKey, rawBytes, {
        httpMetadata: { contentType: 'message/rfc822' },
      })
    }

    const summary: ParsedInboundEmailSummary = {
      messageId,
      subject,
      from: message.from,
      to: message.to,
      tenantSlug,
      bodyPreview: bodyText.slice(0, 500),
      rawStorageKey,
    }

    if (env.CRM_QUEUE) {
      const wireEnvelope: CloudflareQueueWireMessage = {
        version: QUEUE_DRIVER_CONTRACT_VERSION,
        queueName: 'inbox_ops:inbound_email',
        encoded: JSON.stringify({
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          payload: summary,
        }),
      }
      await env.CRM_QUEUE.send(wireEnvelope, { contentType: 'json' })
    }

    return summary
  } catch (err) {
    if (repo && claimedKey) {
      await repo.releaseWebhookDelivery(claimedKey).catch(() => undefined)
    }
    throw err
  }
}
