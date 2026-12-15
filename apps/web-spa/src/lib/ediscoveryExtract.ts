export interface EdiscoveryHoldItem {
  readonly id: string;
  readonly title: string;
  readonly content?: string;
  readonly meta: {
    readonly batesNumber?: string;
    readonly fileName?: string;
    readonly custodian?: string;
    readonly privilegeTag?: string;
    readonly sha256Hash?: string;
  };
}

/** Extracts clean printable text from text-based files or PDF text runs for e-Discovery OCR/preview. */
export async function extractEvidenceTextFromFile(file: File): Promise<string> {
  try {
    const raw = await file.text();
    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    if (isPdf) {
      const pdfRuns = Array.from(raw.matchAll(/\(([^()]{3,160})\)/g)).map((m) => m[1] ?? '');
      const joined = pdfRuns.join(' ').replace(/\s+/g, ' ').trim();
      if (joined.length >= 12) return joined.slice(0, 3000);
    }
    const printable = raw.replace(/[^\x20-\x7E\xA0-\xFF\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    return printable.slice(0, 3000);
  } catch {
    return '';
  }
}

/** Full-text search across title, extracted snippet content, Bates number, custodian, and attached filename. */
export function filterEdiscoveryHolds<T extends EdiscoveryHoldItem>(holds: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...holds];
  return holds.filter((h) =>
    h.title.toLowerCase().includes(q)
    || (h.content ?? '').toLowerCase().includes(q)
    || (h.meta?.batesNumber ?? '').toLowerCase().includes(q)
    || (h.meta?.custodian ?? '').toLowerCase().includes(q)
    || (h.meta?.fileName ?? '').toLowerCase().includes(q),
  );
}
