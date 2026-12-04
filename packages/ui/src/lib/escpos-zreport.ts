export interface EscPosPlainTextInput {
  title?: string;
  plainText: string;
  columns?: number;
  kickCashDrawer?: boolean;
}

const DEFAULT_COLUMNS = 42;

function wrapThermalLine(line: string, maxCols: number): string[] {
  if (line.length <= maxCols) return [line];
  const out: string[] = [];
  let rest = line;
  while (rest.length > maxCols) {
    let splitAt = rest.lastIndexOf(' ', maxCols);
    if (splitAt <= 0) splitAt = maxCols;
    out.push(rest.slice(0, splitAt).trimEnd());
    rest = rest.slice(splitAt).trimStart();
  }
  if (rest.length > 0) out.push(rest);
  return out;
}

/**
 * Encodes plain-text Z-report / receipt output into 80mm ESC/POS bytes
 * with header initialization, line wrapping, partial cut, and optional drawer pulse.
 */
export function encodeEscPosPlainText(input: EscPosPlainTextInput): Uint8Array {
  const cols = Math.max(24, Math.min(64, Math.trunc(input.columns ?? DEFAULT_COLUMNS)));
  const enc = new TextEncoder();
  const chunks: number[] = [0x1b, 0x40]; // ESC @ initialize

  const pushLine = (line: string) => {
    for (const wrapped of wrapThermalLine(line, cols)) {
      chunks.push(...enc.encode(`${wrapped}\n`));
    }
  };

  if (input.title && input.title.trim().length > 0) {
    chunks.push(0x1b, 0x61, 0x01); // center align
    chunks.push(0x1b, 0x45, 0x01); // bold on
    pushLine(input.title.trim());
    chunks.push(0x1b, 0x45, 0x00); // bold off
    chunks.push(0x1b, 0x61, 0x00); // left align
  }

  for (const rawLine of input.plainText.split(/\r?\n/)) {
    pushLine(rawLine);
  }

  chunks.push(...enc.encode('\n\n'));
  chunks.push(0x1d, 0x56, 0x41, 0x10); // GS V A partial cut
  if (input.kickCashDrawer) {
    chunks.push(0x1b, 0x70, 0x00, 0x19, 0xfa); // ESC p pin 2 drawer kick
  }
  return new Uint8Array(chunks);
}
