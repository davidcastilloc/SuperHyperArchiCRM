import {
  getCloudflareContextOrNull,
  resolveSecretValue,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import type { ResolvedEmailPayload } from '@open-mercato/shared/lib/email/send'
import { registerEmailTransport, type EmailTransport } from '@open-mercato/shared/lib/email/transport'

const UNSAFE_HEADER_CHAR_RE = /[\r\n\0]/
const DEFAULT_RESEND_TIMEOUT_MS = 8_000
const RESEND_ENDPOINT = 'https://api.resend.com/emails'

export class EdgeEmailValidationError extends Error {
  readonly code = 'edge_email_validation_error'

  constructor(message: string) {
    super(message)
    this.name = 'EdgeEmailValidationError'
  }
}

export class EdgeEmailDeliveryError extends Error {
  readonly code = 'edge_email_delivery_error'

  constructor(
    message: string,
    readonly provider: 'resend' | 'cloudflare-send-email',
    readonly retryable: boolean,
    readonly statusCode?: number,
  ) {
    super(message)
    this.name = 'EdgeEmailDeliveryError'
  }
}

function assertCleanHeaderValue(label: string, value: string | undefined, required: boolean): void {
  if (value === undefined) {
    if (required) throw new EdgeEmailValidationError(`Email ${label} is required`)
    return
  }
  if (required && value.trim().length === 0) {
    throw new EdgeEmailValidationError(`Email ${label} must not be empty`)
  }
  if (UNSAFE_HEADER_CHAR_RE.test(value)) {
    throw new EdgeEmailValidationError(`Email ${label} contains disallowed CR/LF/NUL characters`)
  }
}

function validatePayloadHeaders(payload: ResolvedEmailPayload): void {
  assertCleanHeaderValue('to', payload.to, true)
  assertCleanHeaderValue('from', payload.from, true)
  assertCleanHeaderValue('subject', payload.subject, true)
  assertCleanHeaderValue('replyTo', payload.replyTo, false)

  if (payload.headers) {
    for (const [key, val] of Object.entries(payload.headers)) {
      assertCleanHeaderValue(`header name "${key}"`, key, true)
      assertCleanHeaderValue(`header "${key}"`, val, false)
    }
  }
  if (payload.attachments) {
    for (const attachment of payload.attachments) {
      assertCleanHeaderValue('attachment filename', attachment.filename, true)
      assertCleanHeaderValue('attachment contentType', attachment.contentType, false)
    }
  }
}

function scrubSecret(message: string, secret: string | null): string {
  if (!secret) return message
  return message.split(secret).join('[REDACTED]')
}

function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

async function resolveRenderedBodies(
  payload: ResolvedEmailPayload,
): Promise<{ readonly html?: string; readonly text?: string }> {
  let html = payload.html
  if (!html && payload.react) {
    const reactDomServer = await import('react-dom/server')
    html = reactDomServer.renderToStaticMarkup(payload.react)
  }
  const text = payload.text ?? (html ? stripHtmlToPlainText(html) : undefined)
  return { html, text }
}

function buildRfc5322MimeMessage(
  payload: ResolvedEmailPayload,
  bodies: { readonly html?: string; readonly text?: string },
): string {
  const messageId = `<${crypto.randomUUID()}@${payload.from.split('@')[1] || 'mercato.local'}>`
  const headerLines = [
    `From: ${payload.from}`,
    `To: ${payload.to}`,
    `Subject: ${payload.subject}`,
    ...(payload.replyTo ? [`Reply-To: ${payload.replyTo}`] : []),
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ]

  if (payload.headers) {
    for (const [k, v] of Object.entries(payload.headers)) {
      if (!/^(from|to|subject|reply-to|date|message-id|mime-version|content-type)$/i.test(k)) {
        headerLines.push(`${k}: ${v}`)
      }
    }
  }

  if (bodies.html && bodies.text) {
    const boundary = `om_alt_${crypto.randomUUID().replace(/-/g, '')}`
    headerLines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)
    return [
      headerLines.join('\r\n'),
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      bodies.text,
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      bodies.html,
      `--${boundary}--`,
      '',
    ].join('\r\n')
  }

  if (bodies.html) {
    headerLines.push('Content-Type: text/html; charset=utf-8')
    return `${headerLines.join('\r\n')}\r\n\r\n${bodies.html}\r\n`
  }

  headerLines.push('Content-Type: text/plain; charset=utf-8')
  return `${headerLines.join('\r\n')}\r\n\r\n${bodies.text ?? ''}\r\n`
}

async function createWorkerdEmailPayload(
  from: string,
  to: string,
  rawMime: string,
): Promise<unknown> {
  const cfEmailSpecifier = 'cloudflare:email'
  try {
    const mod = (await import(/* webpackIgnore: true */ cfEmailSpecifier)) as {
      EmailMessage?: new (sender: string, recipient: string, raw: string) => unknown
    }
    if (typeof mod?.EmailMessage === 'function') {
      return new mod.EmailMessage(from, to, rawMime)
    }
  } catch {
    // Non-workerd environments (Jest / Node) pass the structured MIME envelope directly to SEND_EMAIL.send
  }
  return { from, to, raw: rawMime }
}

export function createCloudflareEdgeEmailTransport(
  resolveEnv: () => OpenMercatoCloudflareEnv | null | undefined = () => getCloudflareContextOrNull()?.env,
  options?: { readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number },
): EmailTransport {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch
  const timeoutMs = options?.timeoutMs ?? DEFAULT_RESEND_TIMEOUT_MS

  return {
    id: 'cloudflare-edge-email',
    isConfigured: () => {
      const env = resolveEnv()
      if (!env) return false
      const hasResendKey =
        typeof env.RESEND_API_KEY === 'string'
          ? env.RESEND_API_KEY.trim().length > 0
          : Boolean(env.RESEND_API_KEY)
      return hasResendKey || Boolean(env.SEND_EMAIL && typeof env.SEND_EMAIL.send === 'function')
    },
    async send(payload: ResolvedEmailPayload): Promise<void> {
      validatePayloadHeaders(payload)
      const env = resolveEnv()
      const bodies = await resolveRenderedBodies(payload)
      const resendApiKey = await resolveSecretValue(env?.RESEND_API_KEY).catch(() => null)

      if (resendApiKey) {
        const requestBody = {
          from: payload.from,
          to: [payload.to],
          subject: payload.subject,
          ...(bodies.html ? { html: bodies.html } : {}),
          ...(bodies.text ? { text: bodies.text } : {}),
          ...(payload.replyTo ? { reply_to: payload.replyTo } : {}),
          ...(payload.headers ? { headers: payload.headers } : {}),
          ...(payload.attachments?.length
            ? {
                attachments: payload.attachments.map((att) => ({
                  filename: att.filename,
                  content: att.content,
                  ...(att.contentType ? { content_type: att.contentType } : {}),
                })),
              }
            : {}),
        }

        let res: Response
        try {
          res = await fetchFn(RESEND_ENDPOINT, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${resendApiKey}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify(requestBody),
            signal: AbortSignal.timeout(timeoutMs),
          })
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          throw new EdgeEmailDeliveryError(
            scrubSecret(`Resend request failed: ${msg}`, resendApiKey),
            'resend',
            true,
          )
        }

        if (!res.ok) {
          const errBody = await res.text().catch(() => '')
          const retryable = res.status >= 500 || res.status === 429
          throw new EdgeEmailDeliveryError(
            scrubSecret(`Resend HTTP ${res.status}: ${errBody.slice(0, 240)}`, resendApiKey),
            'resend',
            retryable,
            res.status,
          )
        }
        return
      }

      if (env?.SEND_EMAIL && typeof env.SEND_EMAIL.send === 'function') {
        const rawMime = buildRfc5322MimeMessage(payload, bodies)
        const outboundMessage = await createWorkerdEmailPayload(payload.from, payload.to, rawMime)
        try {
          await env.SEND_EMAIL.send(outboundMessage)
          return
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          throw new EdgeEmailDeliveryError(
            `Cloudflare SEND_EMAIL failed: ${msg}`,
            'cloudflare-send-email',
            true,
          )
        }
      }

      throw new EdgeEmailDeliveryError(
        'No outbound email transport configured (RESEND_API_KEY or SEND_EMAIL binding missing)',
        'cloudflare-send-email',
        false,
      )
    },
  }
}

export function registerCloudflareEdgeEmailTransport(
  resolveEnv?: () => OpenMercatoCloudflareEnv | null | undefined,
): EmailTransport {
  const transport = createCloudflareEdgeEmailTransport(resolveEnv)
  registerEmailTransport(transport)
  return transport
}
