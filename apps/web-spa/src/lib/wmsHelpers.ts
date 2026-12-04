import type { UiLocale } from './posLocale';

const DAY_MS = 86_400_000;
const GS_CHAR = '\x1d';
const AIM_PREFIX_RE = /^\](?:C1|d2|e0|Q3)/;
const PAREN_AI_RE = /^\((\d{2,4})\)/;
const FIXED_AIS: Readonly<Record<string, number>> = { '01': 14, '11': 6, '13': 6, '15': 6, '17': 6 };
const VARIABLE_AIS = new Set(['10', '21']);

export interface WmsGs1ScanResult {
  raw: string; isGs1: boolean; validCheckDigit: boolean; gtin: string | null;
  lotCode: string | null; expiryDate: string | null; expiryEpochMs: number | null; serialNumber: string | null;
}

export interface FefoLotClassification { label: string; tone: 'success' | 'warning' | 'error'; selectable: boolean; }

export interface FefoLotInput {
  id?: string; lotId?: string; lotCode: string; availableQty: number;
  expiryEpochMs?: number | null; quarantineStatus?: string; binCode?: string | null; productId?: string; isColdChain?: boolean;
}

export type RankedFefoLot<T extends FefoLotInput = FefoLotInput> = T & {
  fefoRank: number | null; status: FefoLotClassification; daysLeft: number | null;
};

export interface WmsFefoKpis {
  totalLots: number; activeLots: number; expiringSoonCount: number; blockedCount: number; totalAvailableUnits: number;
}

export interface FleetCapacityInput {
  loadWeightGrams: number; maxWeightGrams: number; loadPallets: number; maxPallets: number;
  vehicleColdChain: boolean; requiresColdChain?: boolean;
}

export interface FleetCapacityMetrics {
  weightPct: number; palletPct: number; overWeight: boolean; overPallets: boolean;
  coldChainConflict: boolean; canDispatch: boolean; weightLabel: string; palletsLabel: string;
}

export interface PickingLineInput { productId: string; demandedUnits: number; doneUnits: number; }

export interface MultiLinePickingSummary {
  lineCount: number; totalDemandedUnits: number; totalDoneUnits: number;
  pendingBackorderUnits: number; hasBackorder: boolean; backorderLineCount: number;
}

function isValidGs1CheckDigit(gtin: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(gtin)) return false;
  let sum = 0;
  let weightThree = true;
  for (let i = gtin.length - 2; i >= 0; i -= 1) {
    sum += (gtin.charCodeAt(i) - 48) * (weightThree ? 3 : 1);
    weightThree = !weightThree;
  }
  return gtin.charCodeAt(gtin.length - 1) - 48 === (10 - (sum % 10)) % 10;
}

function parseGs1DateSafe(yymmdd: string): { isoDate: string; epochMs: number } | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2)), mm = Number(yymmdd.slice(2, 4)), dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 0 || dd > 31) return null;
  const refYear = new Date().getUTCFullYear();
  const refCentury = Math.trunc(refYear / 100) * 100;
  const diff = yy - (refYear % 100);
  const year = diff >= 51 ? refCentury - 100 + yy : diff < -50 ? refCentury + 100 + yy : refCentury + yy;
  const lastDay = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  const day = dd === 0 ? lastDay : dd;
  if (day > lastDay) return null;
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return { isoDate: `${pad(year, 4)}-${pad(mm)}-${pad(day)}`, epochMs: Date.UTC(year, mm - 1, day, 23, 59, 59, 999) };
}

function tokenizeGs1Fields(body: string, parenthesized: boolean): Map<string, string> | null {
  const fields = new Map<string, string>();
  let cursor = 0;
  while (cursor < body.length) {
    while (cursor < body.length && body[cursor] === GS_CHAR) cursor += 1;
    if (cursor >= body.length) break;
    if (parenthesized) {
      const m = PAREN_AI_RE.exec(body.slice(cursor));
      if (!m?.[1]) return null;
      cursor += m[0].length;
      const p = body.indexOf('(', cursor), g = body.indexOf(GS_CHAR, cursor);
      const end = Math.min(body.length, p === -1 ? body.length : p, g === -1 ? body.length : g);
      const value = body.slice(cursor, end).trim();
      if (!value) return null;
      fields.set(m[1], value);
      cursor = end;
      continue;
    }
    const ai = body.slice(cursor, cursor + 2), fixedLen = FIXED_AIS[ai];
    if (fixedLen !== undefined) {
      cursor += 2;
      const value = body.slice(cursor, cursor + fixedLen);
      if (value.length !== fixedLen) return null;
      fields.set(ai, value);
      cursor += fixedLen;
    } else if (VARIABLE_AIS.has(ai)) {
      cursor += 2;
      const g = body.indexOf(GS_CHAR, cursor), end = g === -1 ? body.length : g;
      const value = body.slice(cursor, end);
      if (!value || value.length > 20) return null;
      fields.set(ai, value);
      cursor = g === -1 ? body.length : g + 1;
    } else {
      return null;
    }
  }
  return fields.size > 0 ? fields : null;
}

/** Non-throwing client GS1-128 parser supporting parenthesized and FNC1 (`\x1d`) payloads. */
export function parseWmsGs1Scan(raw: string): WmsGs1ScanResult {
  const plain: WmsGs1ScanResult = {
    raw, isGs1: false, validCheckDigit: false, gtin: null, lotCode: null, expiryDate: null, expiryEpochMs: null, serialNumber: null,
  };
  const trimmedRaw = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmedRaw) return plain;
  const hasAim = AIM_PREFIX_RE.test(trimmedRaw);
  const body = trimmedRaw.replace(AIM_PREFIX_RE, '');
  const isParen = body.includes('(');
  if (!isParen && !hasAim && !body.includes(GS_CHAR) && !/^01\d{14}/.test(body)) return plain;
  const fields = tokenizeGs1Fields(body, isParen);
  if (!fields) return plain;
  const gtin = fields.get('01') ?? null;
  const exp = fields.has('17') ? parseGs1DateSafe(fields.get('17')!) : null;
  return {
    raw, isGs1: true, validCheckDigit: gtin !== null ? isValidGs1CheckDigit(gtin) : true,
    gtin, lotCode: fields.get('10') ?? null, expiryDate: exp?.isoDate ?? null,
    expiryEpochMs: exp?.epochMs ?? null, serialNumber: fields.get('21') ?? null,
  };
}

/** Classifies a lot into FEFO traffic-light status, preserving 2-3 arg Spanish backwards-compatibility. */
export function classifyFefoLotStatus(
  expiryEpochMs: number | null | undefined, quarantineStatus: string | undefined, nowMs = Date.now(), locale: UiLocale = 'es',
): FefoLotClassification {
  const q = (quarantineStatus ?? '').toUpperCase(), isEn = locale === 'en';
  if (q === 'QUARANTINE' || q === 'REJECTED' || q === 'RECALLED') {
    return { label: isEn ? 'BLOCKED · Quarantine' : 'BLOQUEADO · Cuarentena', tone: 'error', selectable: false };
  }
  if (expiryEpochMs != null && expiryEpochMs <= nowMs) {
    return { label: isEn ? 'BLOCKED · Expired' : 'BLOQUEADO · Vencido', tone: 'error', selectable: false };
  }
  if (expiryEpochMs != null) {
    const daysLeft = Math.ceil((expiryEpochMs - nowMs) / DAY_MS);
    if (daysLeft <= 30) return { label: isEn ? `FEFO · Exp ${daysLeft}d` : `FEFO · Vence ${daysLeft}d`, tone: 'warning', selectable: true };
  }
  return { label: isEn ? 'Valid' : 'Vigente', tone: 'success', selectable: true };
}

/** Ranks selectable lots 1..N by ascending expiryEpochMs and sets fefoRank: null on blocked lots. */
export function rankFefoLots<T extends FefoLotInput>(lots: readonly T[], nowMs = Date.now(), locale: UiLocale = 'es'): RankedFefoLot<T>[] {
  const enriched = lots.map((lot) => ({
    ...lot,
    status: classifyFefoLotStatus(lot.expiryEpochMs ?? null, lot.quarantineStatus, nowMs, locale),
    daysLeft: lot.expiryEpochMs != null ? Math.ceil((lot.expiryEpochMs - nowMs) / DAY_MS) : null,
    fefoRank: null as number | null,
  }));
  enriched.sort((a, b) => a.status.selectable !== b.status.selectable
    ? (a.status.selectable ? -1 : 1)
    : (a.expiryEpochMs ?? Number.MAX_SAFE_INTEGER) - (b.expiryEpochMs ?? Number.MAX_SAFE_INTEGER));
  let rank = 1;
  for (const item of enriched) { if (item.status.selectable) { item.fefoRank = rank; rank += 1; } }
  return enriched;
}

/** Computes Stitch 5A FEFO KPI counters from inventory lots. */
export function computeWmsFefoKpis(lots: readonly FefoLotInput[], nowMs = Date.now()): WmsFefoKpis {
  let activeLots = 0, expiringSoonCount = 0, blockedCount = 0, totalAvailableUnits = 0;
  for (const lot of lots) {
    const st = classifyFefoLotStatus(lot.expiryEpochMs ?? null, lot.quarantineStatus, nowMs);
    if (st.selectable) {
      activeLots += 1;
      if (st.tone === 'warning') expiringSoonCount += 1;
      totalAvailableUnits += toNonNegInt(lot.availableQty);
    } else {
      blockedCount += 1;
    }
  }
  return { totalLots: lots.length, activeLots, expiringSoonCount, blockedCount, totalAvailableUnits };
}

function toNonNegInt(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

function computeIntPct(numerator: number, denominator: number): number {
  if (denominator <= 0) return numerator > 0 ? 100 : 0;
  const num = BigInt(numerator), den = BigInt(denominator);
  return Number((num * 100n + den / 2n) / den);
}

/** Formats integer grams as exact kg string (e.g. 1200000 -> "1,200") without float math. */
export function formatGramsAsKg(grams: number): string {
  const safe = toNonNegInt(grams);
  const wholeStr = Math.trunc(safe / 1000).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rem = safe % 1000;
  return rem === 0 ? wholeStr : `${wholeStr}.${String(rem).padStart(3, '0').replace(/0+$/, '')}`;
}

/** Computes vehicle load percentages, overload/cold-chain flags and kg labels using integer math. */
export function computeFleetCapacityMetrics(input: FleetCapacityInput): FleetCapacityMetrics {
  const loadG = toNonNegInt(input.loadWeightGrams), maxG = toNonNegInt(input.maxWeightGrams);
  const loadP = toNonNegInt(input.loadPallets), maxP = toNonNegInt(input.maxPallets);
  const overWeight = maxG > 0 ? loadG > maxG : loadG > 0;
  const overPallets = maxP > 0 ? loadP > maxP : loadP > 0;
  const coldChainConflict = Boolean(input.requiresColdChain) && !input.vehicleColdChain;
  return {
    weightPct: computeIntPct(loadG, maxG), palletPct: computeIntPct(loadP, maxP),
    overWeight, overPallets, coldChainConflict, canDispatch: !overWeight && !overPallets && !coldChainConflict,
    weightLabel: `${formatGramsAsKg(loadG)} / ${formatGramsAsKg(maxG)} kg`, palletsLabel: `${loadP} / ${maxP}`,
  };
}

/** Summarizes multi-line picking demanded/done totals and pending backorder units. */
export function buildMultiLinePickingSummary(lines: readonly PickingLineInput[]): MultiLinePickingSummary {
  let totalDemandedUnits = 0, totalDoneUnits = 0, pendingBackorderUnits = 0, backorderLineCount = 0;
  for (const line of lines) {
    const demanded = toNonNegInt(line.demandedUnits), done = toNonNegInt(line.doneUnits);
    totalDemandedUnits += demanded;
    totalDoneUnits += done;
    if (done < demanded) { pendingBackorderUnits += demanded - done; backorderLineCount += 1; }
  }
  return {
    lineCount: lines.length, totalDemandedUnits, totalDoneUnits,
    pendingBackorderUnits, hasBackorder: pendingBackorderUnits > 0, backorderLineCount,
  };
}
