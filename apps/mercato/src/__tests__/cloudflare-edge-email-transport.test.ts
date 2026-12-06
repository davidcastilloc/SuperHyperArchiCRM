import React from 'react'
import { clearRegisteredEmailTransportForTests } from '@open-mercato/shared/lib/email/transport'
import {
  EdgeEmailDeliveryError,
  EdgeEmailValidationError,
  createCloudflareEdgeEmailTransport,
} from '../../cloudflare/edge-email-transport'

describe('Cloudflare Edge outbound transactional email transport', () => {
  afterEach(() => clearRegisteredEmailTransportForTests())

  it('sends React/HTML mail via HTTPS Resend and falls back to env.SEND_EMAIL MIME when key is absent', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const resendTransport = createCloudflareEdgeEmailTransport(
      () => ({ RESEND_API_KEY: 'stub-resend-provider-key' }),
      {
        fetchImpl: async (u, init) => {
          calls.push({ url: String(u), body: JSON.parse(String(init?.body)) })
          return Response.json({ id: 'm1' })
        },
      },
    )
    await resendTransport.send({
      to: 'u@example.com',
      from: 'noreply@crm.pc911itglobal.com',
      subject: 'Reset',
      react: React.createElement('p', null, 'Reset link'),
    })
    expect(calls[0]?.url).toBe('https://api.resend.com/emails')
    expect(calls[0]?.body.html).toContain('<p>Reset link</p>')

    const rawSent: Array<{ from?: string; raw?: string }> = []
    const bindingTransport = createCloudflareEdgeEmailTransport(() => ({
      SEND_EMAIL: {
        send: async (m) => {
          rawSent.push(m as { from?: string; raw?: string })
        },
      },
    }))
    await bindingTransport.send({
      to: 'u@example.com',
      from: 'Mercato CRM <noreply@crm.pc911itglobal.com>',
      subject: 'Cotización Q4',
      react: React.createElement('p', null, 'Join workspace'),
      attachments: [{ filename: 'quote.txt', content: 'SGVsbG8=', contentType: 'text/plain' }],
    })
    expect(rawSent).toHaveLength(1)
    expect(rawSent[0]?.from).toBe('noreply@crm.pc911itglobal.com')
    expect(rawSent[0]?.raw).toContain('=?UTF-8?B?')
    expect(rawSent[0]?.raw).toContain('filename="quote.txt"')
    expect(rawSent[0]?.raw).toContain('<p>Join workspace</p>')
  })

  it('rejects CRLF header injection and scrubs provider credentials on 503 and AbortError timeouts (Review Focus #2)', async () => {
    const cred = 'stub-sensitive-provider-credential'
    const transport503 = createCloudflareEdgeEmailTransport(
      () => ({ RESEND_API_KEY: cred }),
      { fetchImpl: async () => new Response(`Upstream error for Bearer ${cred}`, { status: 503 }) },
    )
    await expect(
      transport503.send({
        to: 'a@example.com\r\nBcc: b@evil.example',
        from: 'noreply@crm.pc911itglobal.com',
        subject: 'Hi',
        text: 'Body',
      }),
    ).rejects.toThrow(EdgeEmailValidationError)

    let err503: unknown
    try {
      await transport503.send({
        to: 'a@example.com',
        from: 'noreply@crm.pc911itglobal.com',
        subject: 'Hi',
        text: 'Body',
      })
    } catch (e) {
      err503 = e
    }
    expect(err503).toBeInstanceOf(EdgeEmailDeliveryError)
    expect((err503 as EdgeEmailDeliveryError).retryable).toBe(true)
    expect((err503 as Error).message).not.toContain(cred)

    const transportTimeout = createCloudflareEdgeEmailTransport(
      () => ({ RESEND_API_KEY: cred }),
      {
        fetchImpl: async () => {
          throw new DOMException(`Timed out calling Resend with ${cred}`, 'AbortError')
        },
      },
    )
    let errTimeout: unknown
    try {
      await transportTimeout.send({
        to: 'a@example.com',
        from: 'noreply@crm.pc911itglobal.com',
        subject: 'Hi',
        text: 'Body',
      })
    } catch (e) {
      errTimeout = e
    }
    expect(errTimeout).toBeInstanceOf(EdgeEmailDeliveryError)
    expect((errTimeout as EdgeEmailDeliveryError).retryable).toBe(true)
    expect((errTimeout as Error).message).not.toContain(cred)
  })
})
