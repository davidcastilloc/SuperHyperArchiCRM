import {
  EdgeDirectoryRepository,
  resolveSecretValue,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import { QUEUE_DRIVER_CONTRACT_VERSION } from '@open-mercato/queue/driver'
import type { CloudflareQueueWireMessage } from '@open-mercato/queue-provider-cloudflare'

export type InboundWebhookProvider = 'stripe' | 'shopify' | 'ms365' | 'email'

const MS365_VALIDATION_TOKEN_RE = /^[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]{1,512}$/
const STRIPE_TOLERANCE_SECONDS = 300
const SUPPORTED_PROVIDERS = new Set<InboundWebhookProvider>(['stripe', 'shopify', 'ms365', 'email'])

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

function decodeHexBytes(hex: string): Uint8Array | null {
  const cleaned = hex.trim()
  if (cleaned.length === 0 || cleaned.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(cleaned)) {
    return null
  }
  const out = new Uint8Array(cleaned.length / 2)
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function decodeBase64Bytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.trim())
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

async function verifyStripeHmac(
  sigHeader: string | null,
  rawBody: string,
  secret: string,
  nowMs: number,
): Promise<boolean> {
  if (!sigHeader) return false
  let timestampSec: number | null = null
  const signatures: string[] = []
  for (const part of sigHeader.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim())
    if (k === 't' && /^\d+$/.test(v ?? '')) timestampSec = Number(v)
    else if (k === 'v1' && v) signatures.push(v)
  }
  if (timestampSec === null || signatures.length === 0) return false
  const nowSec = Math.floor(nowMs / 1_000)
  if (Math.abs(nowSec - timestampSec) > STRIPE_TOLERANCE_SECONDS) return false

  const key = await importHmacKey(secret)
  const payload = toArrayBuffer(new TextEncoder().encode(`${timestampSec}.${rawBody}`))
  for (const sigHex of signatures) {
    const sigBytes = decodeHexBytes(sigHex)
    if (sigBytes && (await crypto.subtle.verify('HMAC', key, toArrayBuffer(sigBytes), payload))) {
      return true
    }
  }
  return false
}

async function verifyShopifyHmac(
  hmacHeader: string | null,
  rawBytes: Uint8Array,
  secret: string,
): Promise<boolean> {
  if (!hmacHeader) return false
  const sigBytes = decodeBase64Bytes(hmacHeader)
  if (!sigBytes) return false
  const key = await importHmacKey(secret)
  return crypto.subtle.verify('HMAC', key, toArrayBuffer(sigBytes), toArrayBuffer(rawBytes))
}

async function verifyEmailHmac(
  sigHeader: string | null,
  rawBytes: Uint8Array,
  secret: string,
): Promise<boolean> {
  if (!sigHeader) return false
  const normalized = sigHeader.replace(/^sha256=/i, '').trim()
  const sigBytes = decodeHexBytes(normalized) ?? decodeBase64Bytes(normalized)
  if (!sigBytes) return false
  const key = await importHmacKey(secret)
  return crypto.subtle.verify('HMAC', key, toArrayBuffer(sigBytes), toArrayBuffer(rawBytes))
}

async function constantTimeStringEquals(actual: string, expected: string): Promise<boolean> {
  const key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ])
  const expectedMac = await crypto.subtle.sign(
    'HMAC',
    key,
    toArrayBuffer(new TextEncoder().encode(expected)),
  )
  return crypto.subtle.verify(
    'HMAC',
    key,
    expectedMac,
    toArrayBuffer(new TextEncoder().encode(actual)),
  )
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes)))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function claimAndEnqueueDelivery(params: {
  env: OpenMercatoCloudflareEnv
  provider: InboundWebhookProvider
  deliveryId: string
  tenantId: string | null
  nowMs: number
  eventPayload: unknown
}): Promise<{ readonly deduplicated: boolean; readonly deliveryKey?: string }> {
  const repo = params.env.CRM_EDGE_DIRECTORY
    ? new EdgeDirectoryRepository(params.env.CRM_EDGE_DIRECTORY)
    : null
  let claimedKey: string | null = null
  if (repo) {
    const claim = await repo.claimWebhookDelivery({
      provider: params.provider,
      deliveryId: params.deliveryId,
      tenantId: params.tenantId,
      nowMs: params.nowMs,
    })
    if (!claim.accepted) {
      return { deduplicated: true, deliveryKey: claim.deliveryKey }
    }
    claimedKey = claim.deliveryKey
  }

  if (params.env.CRM_QUEUE) {
    const wireMsg: CloudflareQueueWireMessage = {
      version: QUEUE_DRIVER_CONTRACT_VERSION,
      queueName:
        params.provider === 'email'
          ? 'inbox_ops:inbound_email'
          : `webhooks:inbound:${params.provider}`,
      encoded: JSON.stringify({
        id: params.deliveryId,
        createdAt: new Date(params.nowMs).toISOString(),
        payload: {
          provider: params.provider,
          deliveryId: params.deliveryId,
          tenantId: params.tenantId,
          event: params.eventPayload,
        },
      }),
    }
    try {
      await params.env.CRM_QUEUE.send(wireMsg, { contentType: 'json' })
    } catch (err) {
      if (repo && claimedKey) {
        await repo.releaseWebhookDelivery(claimedKey).catch(() => undefined)
      }
      throw err
    }
  }
  return { deduplicated: false }
}

export async function handleInboundConnectorWebhook(
  request: Request,
  env: OpenMercatoCloudflareEnv,
  options?: { readonly nowMs?: number },
): Promise<Response> {
  const url = new URL(request.url)
  const match = /^\/webhooks\/([a-z0-9_-]+)\/?$/i.exec(url.pathname)
  const rawProvider = match?.[1]?.toLowerCase() ?? ''
  if (!SUPPORTED_PROVIDERS.has(rawProvider as InboundWebhookProvider)) {
    return Response.json({ error: 'Not Found' }, { status: 404 })
  }
  if (request.method.toUpperCase() !== 'POST') {
    return Response.json({ error: 'Method Not Allowed' }, { status: 405 })
  }

  const provider = rawProvider as InboundWebhookProvider
  if (provider === 'ms365' && url.searchParams.has('validationToken')) {
    const token = url.searchParams.get('validationToken') ?? ''
    if (!MS365_VALIDATION_TOKEN_RE.test(token)) {
      return Response.json({ error: 'Invalid validationToken' }, { status: 400 })
    }
    return new Response(token, {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    })
  }

  const nowMs = options?.nowMs ?? Date.now()
  const rawBytes = new Uint8Array(await request.arrayBuffer())
  const rawText = new TextDecoder().decode(rawBytes)
  let parsed: Record<string, unknown> = {}
  try {
    parsed = rawText.trim().length > 0 ? (JSON.parse(rawText) as Record<string, unknown>) : {}
  } catch {
    return Response.json({ error: 'Invalid JSON payload' }, { status: 400 })
  }

  if (provider === 'ms365') {
    const secret = await resolveSecretValue(env.MS365_WEBHOOK_CLIENT_SECRET).catch(() => null)
    const items = Array.isArray(parsed.value) ? (parsed.value as Array<Record<string, unknown>>) : []
    if (!secret || items.length === 0) {
      return Response.json({ error: 'Unauthorized MS365 notification' }, { status: 401 })
    }
    for (const item of items) {
      const clientState = typeof item.clientState === 'string' ? item.clientState : ''
      if (!clientState || !(await constantTimeStringEquals(clientState, secret))) {
        return Response.json({ error: 'Invalid MS365 clientState' }, { status: 401 })
      }
    }
    let acceptedCount = 0
    let deduplicatedCount = 0
    for (let idx = 0; idx < items.length; idx += 1) {
      const item = items[idx]
      const subId = typeof item.subscriptionId === 'string' ? item.subscriptionId : 'ms365'
      const resourceData =
        item.resourceData && typeof item.resourceData === 'object'
          ? (item.resourceData as Record<string, unknown>)
          : null
      const itemId =
        (typeof item.id === 'string' && item.id) ||
        (typeof resourceData?.id === 'string' && resourceData.id) ||
        `${typeof item.changeType === 'string' ? item.changeType : 'evt'}:${idx}`
      const res = await claimAndEnqueueDelivery({
        env,
        provider: 'ms365',
        deliveryId: `${subId}:${itemId}`,
        tenantId: typeof item.tenantId === 'string' ? item.tenantId : null,
        nowMs,
        eventPayload: item,
      })
      if (res.deduplicated) deduplicatedCount += 1
      else acceptedCount += 1
    }
    return Response.json({
      ok: true,
      deduplicated: acceptedCount === 0 && deduplicatedCount > 0,
      acceptedCount,
      deduplicatedCount,
    })
  }

  let deliveryId = ''
  let tenantId: string | null = null

  if (provider === 'stripe') {
    const secret = await resolveSecretValue(env.STRIPE_WEBHOOK_SECRET).catch(() => null)
    if (!secret || !(await verifyStripeHmac(request.headers.get('stripe-signature'), rawText, secret, nowMs))) {
      return Response.json({ error: 'Invalid Stripe signature' }, { status: 401 })
    }
    deliveryId = typeof parsed.id === 'string' ? parsed.id.trim() : ''
    if (!deliveryId) return Response.json({ error: 'Missing Stripe event id' }, { status: 400 })
  } else if (provider === 'shopify') {
    const secret = await resolveSecretValue(env.SHOPIFY_WEBHOOK_SECRET).catch(() => null)
    if (!secret || !(await verifyShopifyHmac(request.headers.get('x-shopify-hmac-sha256'), rawBytes, secret))) {
      return Response.json({ error: 'Invalid Shopify HMAC' }, { status: 401 })
    }
    const headerId = request.headers.get('x-shopify-webhook-id')?.trim()
    deliveryId = headerId || (await computeSha256Hex(rawBytes))
  } else {
    const secret = await resolveSecretValue(env.EMAIL_WEBHOOK_SECRET).catch(() => null)
    if (
      !secret ||
      !(await verifyEmailHmac(request.headers.get('x-email-webhook-signature'), rawBytes, secret))
    ) {
      return Response.json({ error: 'Invalid email webhook signature' }, { status: 401 })
    }
    const msgId = typeof parsed.messageId === 'string' ? parsed.messageId.trim() : ''
    deliveryId = msgId || (await computeSha256Hex(rawBytes))
    tenantId = typeof parsed.tenantId === 'string' ? parsed.tenantId.trim() : null
  }

  const outcome = await claimAndEnqueueDelivery({
    env,
    provider,
    deliveryId,
    tenantId,
    nowMs,
    eventPayload: parsed,
  })
  return Response.json(
    outcome.deliveryKey ? { ok: true, deduplicated: outcome.deduplicated, deliveryKey: outcome.deliveryKey } : { ok: true, deduplicated: outcome.deduplicated },
  )
}
