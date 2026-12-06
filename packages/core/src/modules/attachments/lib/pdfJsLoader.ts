import path from 'path'
import { createRequire } from 'module'

function resolvePdfJsPackageRoot(): string {
  try {
    const moduleRequire = createRequire(path.join(process.cwd(), 'package.json'))
    if (typeof moduleRequire?.resolve === 'function') {
      return path.dirname(moduleRequire.resolve('pdfjs-dist/package.json'))
    }
  } catch {
    // Bundled edge runtimes (e.g. Cloudflare workerd) do not expose filesystem package resolution
  }
  return ''
}

const pdfJsPackageRoot = resolvePdfJsPackageRoot()

export const PDF_CMAP_URL = pdfJsPackageRoot ? `${path.join(pdfJsPackageRoot, 'cmaps')}${path.sep}` : ''
export const PDF_STANDARD_FONT_DATA_URL = pdfJsPackageRoot
  ? `${path.join(pdfJsPackageRoot, 'standard_fonts')}${path.sep}`
  : ''

export async function openPdfDocument(data: Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  return getDocument({
    data,
    cMapUrl: PDF_CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: PDF_STANDARD_FONT_DATA_URL,
  })
}
