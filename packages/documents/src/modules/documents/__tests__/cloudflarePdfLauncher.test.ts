jest.mock('puppeteer-core', () => ({
  __esModule: true,
  default: {
    launch: jest.fn(),
    connect: jest.fn(),
  },
}))

import {
  createCloudflareBrowserLauncher,
  createPdfRenderer,
  type PdfBrowser,
} from '../lib/pdfRenderer'

describe('createCloudflareBrowserLauncher (Cloudflare Browser Rendering)', () => {
  it('acquires a Browser Rendering DevTools session and renders bounded PDFs without local Chromium', async () => {
    const fetchCalls: string[] = []
    const mockBrowserBinding = {
      async fetch(input: string | URL | Request) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        fetchCalls.push(url)
        return new Response(JSON.stringify({ sessionId: 'cf-session-99' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    }

    const pdfBytes = new TextEncoder().encode('%PDF-1.7-cloudflare-edge')
    const fakeBrowser: PdfBrowser = {
      connected: true,
      on: () => undefined,
      close: async () => undefined,
      newPage: async () => ({
        setJavaScriptEnabled: async () => undefined,
        setRequestInterception: async () => undefined,
        on: () => undefined,
        setContent: async () => undefined,
        createPDFStream: async () =>
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(pdfBytes)
              controller.close()
            },
          }),
        close: async () => undefined,
      }),
    }

    let connectedSessionId: string | undefined
    const launcher = createCloudflareBrowserLauncher(mockBrowserBinding, async ({ sessionId }) => {
      connectedSessionId = sessionId
      return fakeBrowser
    })

    const renderer = createPdfRenderer(launcher)
    const rendered = await renderer.render({
      html: '<html><body><h1>Quote #101</h1></body></html>',
      executablePath: 'cloudflare://browser-rendering',
      isAllowedRequest: () => true,
    })

    expect(fetchCalls).toEqual(['https://cloudflare-browser.internal/v1/acquire'])
    expect(connectedSessionId).toBe('cf-session-99')
    expect(new TextDecoder().decode(rendered)).toBe('%PDF-1.7-cloudflare-edge')
    await renderer.dispose()
  })
})
