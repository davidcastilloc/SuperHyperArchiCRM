import React from 'react'
import {
  getCloudflareContextOrNull,
  resolveSecretValue,
  type OpenMercatoCloudflareEnv,
} from '@open-mercato/cloudflare-runtime'
import type { ResolvedEmailPayload } from '@open-mercato/shared/lib/email/send'
import { registerEmailTransport, type EmailTransport } from '@open-mercato/shared/lib/email/transport'

const UNSAFE_HEADER_CHAR_RE = /[\r\n\0]/
const NON_ASCII_RE = /[^\x20-\x7e]/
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

function extractEnvelopeAddress(addr: string): string {
  const match = /<([^<>]+)>/.exec(addr)
  return (match?.[1] ?? addr).trim()
}

function encodeRfc2047Subject(subject: string): string {
  if (!NON_ASCII_RE.test(subject)) return subject
  const utf8 = new TextEncoder().encode(subject)
  let bin = ''
  for (const byte of utf8) bin += String.fromCharCode(byte)
  return `=?UTF-8?B?${btoa(bin)}?=`
}

function normalizeSmtpBody(raw: string): string {
  return raw.replace(/\r?\n/g, '\r\n').replace(/(^|\r\n)\./g, '$1..')
}

function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const HTML_VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

const UNITLESS_CSS_PROPERTIES = new Set([
  'animationIterationCount',
  'columnCount',
  'columns',
  'flex',
  'flexGrow',
  'flexShrink',
  'fontWeight',
  'gridArea',
  'gridColumn',
  'gridColumnEnd',
  'gridColumnSpan',
  'gridColumnStart',
  'gridRow',
  'gridRowEnd',
  'gridRowSpan',
  'gridRowStart',
  'lineHeight',
  'msoLineHeightRule',
  'opacity',
  'order',
  'orphans',
  'tabSize',
  'widows',
  'zIndex',
  'zoom',
])

const HTML_ATTR_ALIASES: Record<string, string> = {
  className: 'class',
  htmlFor: 'for',
  httpEquiv: 'http-equiv',
  charSet: 'charset',
  tabIndex: 'tabindex',
  readOnly: 'readonly',
  colSpan: 'colspan',
  rowSpan: 'rowspan',
  cellPadding: 'cellpadding',
  cellSpacing: 'cellspacing',
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function serializeStyleObject(style: Record<string, unknown>): string {
  const parts: string[] = []
  for (const [key, val] of Object.entries(style)) {
    if (val === null || val === undefined || typeof val === 'boolean') continue
    const cssKey = key.startsWith('--')
      ? key
      : key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)
    const cssVal =
      typeof val === 'number' && Number.isFinite(val) && val !== 0 && !UNITLESS_CSS_PROPERTIES.has(key)
        ? `${val}px`
        : String(val)
    parts.push(`${cssKey}:${cssVal}`)
  }
  return parts.join(';')
}

function serializeElementAttributes(props: Record<string, unknown>): string {
  const attrs: string[] = []
  for (const [rawKey, val] of Object.entries(props)) {
    if (
      rawKey === 'children' ||
      rawKey === 'key' ||
      rawKey === 'ref' ||
      rawKey === 'dangerouslySetInnerHTML' ||
      /^on[A-Z]/.test(rawKey)
    ) {
      continue
    }
    if (val === null || val === undefined || val === false) continue
    const attrName = HTML_ATTR_ALIASES[rawKey] ?? rawKey
    if (!/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(attrName)) continue
    if (rawKey === 'style' && typeof val === 'object') {
      const css = serializeStyleObject(val as Record<string, unknown>)
      if (css.length > 0) {
        attrs.push(`style="${escapeHtml(css)}"`)
      }
      continue
    }
    if (val === true) {
      attrs.push(attrName)
      continue
    }
    attrs.push(`${attrName}="${escapeHtml(String(val))}"`)
  }
  return attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
}

export async function renderReactEmailElementToHtml(node: unknown): Promise<string> {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return ''
  }
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') {
    return escapeHtml(String(node))
  }
  if (Array.isArray(node)) {
    const rendered = await Promise.all(node.map((child) => renderReactEmailElementToHtml(child)))
    return rendered.join('')
  }
  if (typeof node === 'object' && Symbol.iterator in (node as object)) {
    const rendered = await Promise.all(
      Array.from(node as Iterable<unknown>, (child) => renderReactEmailElementToHtml(child)),
    )
    return rendered.join('')
  }
  if (!React.isValidElement(node)) {
    return ''
  }

  const element = node as React.ReactElement<Record<string, unknown>>
  const props = element.props ?? {}
  const elType = element.type

  if (elType === React.Fragment) {
    return renderReactEmailElementToHtml(props.children)
  }
  if (typeof elType === 'function') {
    const fnType = elType as ((p: Record<string, unknown>) => unknown) & {
      prototype?: { isReactComponent?: unknown }
      new (p: Record<string, unknown>): { render(): unknown }
    }
    if (fnType.prototype && fnType.prototype.isReactComponent) {
      return renderReactEmailElementToHtml(new fnType(props).render())
    }
    return renderReactEmailElementToHtml(await fnType(props))
  }
  if (typeof elType === 'object' && elType !== null) {
    const typedObj = elType as { render?: (p: Record<string, unknown>, ref: null) => unknown; type?: React.ElementType }
    if (typeof typedObj.render === 'function') {
      return renderReactEmailElementToHtml(await typedObj.render(props, null))
    }
    if (typedObj.type) {
      return renderReactEmailElementToHtml(React.createElement(typedObj.type, props))
    }
    return renderReactEmailElementToHtml(props.children)
  }
  if (typeof elType !== 'string' || !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(elType)) {
    return renderReactEmailElementToHtml(props.children)
  }

  const tag = elType.toLowerCase()
  const attrs = serializeElementAttributes(props)
  if (HTML_VOID_ELEMENTS.has(tag)) {
    return `<${tag}${attrs}/>`
  }

  const dangerous = props.dangerouslySetInnerHTML as { __html?: unknown } | undefined
  const innerHtml =
    dangerous && typeof dangerous.__html === 'string'
      ? dangerous.__html
      : await renderReactEmailElementToHtml(props.children)
  const htmlOutput = `<${tag}${attrs}>${innerHtml}</${tag}>`
  return tag === 'html' ? `<!DOCTYPE html>${htmlOutput}` : htmlOutput
}

async function resolveRenderedBodies(
  payload: ResolvedEmailPayload,
): Promise<{ readonly html?: string; readonly text?: string }> {
  let html = payload.html
  if (!html && payload.react) {
    html = await renderReactEmailElementToHtml(payload.react)
  }
  const text = payload.text ?? (html ? stripHtmlToPlainText(html) : undefined)
  return { html, text }
}

function buildBodySection(bodies: { readonly html?: string; readonly text?: string }): string {
  if (bodies.html && bodies.text) {
    const altBoundary = `om_alt_${crypto.randomUUID().replace(/-/g, '')}`
    return [
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      '',
      `--${altBoundary}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      normalizeSmtpBody(bodies.text),
      `--${altBoundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      normalizeSmtpBody(bodies.html),
      `--${altBoundary}--`,
      '',
    ].join('\r\n')
  }
  if (bodies.html) {
    return `Content-Type: text/html; charset=utf-8\r\n\r\n${normalizeSmtpBody(bodies.html)}\r\n`
  }
  return `Content-Type: text/plain; charset=utf-8\r\n\r\n${normalizeSmtpBody(bodies.text ?? '')}\r\n`
}

function buildRfc5322MimeMessage(
  payload: ResolvedEmailPayload,
  bodies: { readonly html?: string; readonly text?: string },
): string {
  const fromEnvelope = extractEnvelopeAddress(payload.from)
  const domain = fromEnvelope.split('@')[1] || 'mercato.local'
  const headerLines = [
    `From: ${payload.from}`,
    `To: ${payload.to}`,
    `Subject: ${encodeRfc2047Subject(payload.subject)}`,
    ...(payload.replyTo ? [`Reply-To: ${payload.replyTo}`] : []),
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
  ]

  if (payload.headers) {
    for (const [k, v] of Object.entries(payload.headers)) {
      if (!/^(from|to|subject|reply-to|date|message-id|mime-version|content-type)$/i.test(k)) {
        headerLines.push(`${k}: ${v}`)
      }
    }
  }

  const bodySection = buildBodySection(bodies)
  if (!payload.attachments?.length) {
    return `${headerLines.join('\r\n')}\r\n${bodySection}`
  }

  const mixedBoundary = `om_mix_${crypto.randomUUID().replace(/-/g, '')}`
  const parts = [
    `${headerLines.join('\r\n')}\r\nContent-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    '',
    `--${mixedBoundary}`,
    bodySection.trimEnd(),
  ]
  for (const att of payload.attachments) {
    const ctype = att.contentType || 'application/octet-stream'
    parts.push(
      `--${mixedBoundary}`,
      `Content-Type: ${ctype}; name="${att.filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${att.filename}"`,
      '',
      att.content.replace(/(.{76})/g, '$1\r\n').trimEnd(),
    )
  }
  parts.push(`--${mixedBoundary}--`, '')
  return parts.join('\r\n')
}

async function createWorkerdEmailPayload(
  from: string,
  to: string,
  rawMime: string,
): Promise<unknown> {
  const fromAddr = extractEnvelopeAddress(from)
  const toAddr = extractEnvelopeAddress(to)
  const cfEmailSpecifier = 'cloudflare:email'
  try {
    const mod = (await import(/* webpackIgnore: true */ cfEmailSpecifier)) as {
      EmailMessage?: new (sender: string, recipient: string, raw: string) => unknown
    }
    if (typeof mod?.EmailMessage === 'function') {
      return new mod.EmailMessage(fromAddr, toAddr, rawMime)
    }
  } catch {
    // Non-workerd environments pass structured MIME payload directly
  }
  return { from: fromAddr, to: toAddr, raw: rawMime }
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
