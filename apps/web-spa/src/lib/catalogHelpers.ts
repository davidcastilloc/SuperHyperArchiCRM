import { parseMajorToMinor } from '../views/phase2-format';

export type CustomFieldEntityType = 'crm_parties' | 'cat_products' | 'iam_organizations';

export interface CustomFieldDdlPreview {
  validKey: boolean;
  columnName: string;
  alterSql: string | null;
  indexSql: string | null;
}

export interface CatalogKpiInputProduct {
  basePriceMinor: number;
  costPriceMinor: number;
  trackingMode?: string;
}

export interface CatalogKpis {
  totalSkus: number;
  fefoTrackedCount: number;
  avgMarginBps: number;
  rateMicros: number;
  labelBatches30d: number;
}

export interface ParsedCatalogCsvRow {
  sku: string;
  name: string;
  basePriceMinor: number;
  primaryCurrency: 'USD';
}

const FIELD_KEY_RE = /^[a-z][a-z0-9_]{1,40}$/;

/** Computes gross margin in basis points using pure BigInt rounding (1500 = 15.00%). */
export function computeMarginBps(basePriceMinor: number, costPriceMinor: number): number {
  const base = BigInt(Math.trunc(basePriceMinor));
  if (base <= 0n) return 0;
  const cost = BigInt(Math.trunc(costPriceMinor));
  const diff = base - cost;
  if (diff >= 0n) return Number((diff * 10_000n + base / 2n) / base);
  return -Number(((-diff) * 10_000n + base / 2n) / base);
}

/** Maps integer margin bps to semantic StatusBadge tone using an integer floor (default 15%). */
export function classifyMarginTone(
  marginBps: number,
  floorBps = 1500,
): 'success' | 'warning' | 'error' {
  if (marginBps < 0) return 'error';
  if (marginBps < floorBps) return 'warning';
  return 'success';
}

/** Extracts pack unit multiplier from presentation labels like "Caja x 12" or "Blíster x 10". */
export function parsePackUnitsFromPresentation(name: string): number | null {
  const match = /x\s*(\d+)/i.exec(name);
  if (!match) return null;
  const parsed = Number.parseInt(match[1] ?? '0', 10);
  return Number.isFinite(parsed) && parsed >= 2 ? parsed : null;
}

/** Computes pack discount in basis points vs linear basePriceMinor * packUnits without floats. */
export function computeVariantSavingsBps(
  overridePriceMinor: number | null,
  basePriceMinor: number,
  presentationName: string,
): number | null {
  if (overridePriceMinor === null || basePriceMinor <= 0) return null;
  const units = parsePackUnitsFromPresentation(presentationName);
  if (!units) return null;
  const expected = BigInt(Math.trunc(basePriceMinor)) * BigInt(units);
  const actual = BigInt(Math.trunc(overridePriceMinor));
  if (expected <= 0n || actual >= expected) return null;
  const saved = expected - actual;
  const bps = Number((saved * 10_000n + expected / 2n) / expected);
  return bps > 0 ? bps : null;
}

/** Formats integer micros FX rate ('54_750_000' -> '54.75') using pure BigInt arithmetic. */
export function formatRateMicrosDecimal(rateMicros: number): string {
  const safe = BigInt(Math.max(0, Math.trunc(rateMicros)));
  const whole = safe / 1_000_000n;
  const fracRaw = (safe % 1_000_000n).toString().padStart(6, '0');
  const trimmed = fracRaw.replace(/0+$/, '');
  const frac = trimmed.length <= 2 ? fracRaw.slice(0, 2) : trimmed;
  return `${whole.toString()}.${frac}`;
}

/** Formats integer bps into a compact signed/unsigned percentage string ('3840' -> '38.4%', '-500' -> '-5.0%'). */
export function formatBpsPercent(bps: number): string {
  const sign = bps < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(bps));
  const tenths = Math.floor((abs + 5) / 10);
  const whole = Math.floor(tenths / 10);
  const rem = tenths % 10;
  return `${sign}${whole}.${rem}%`;
}

/** Builds additive SQLite virtual generated column + B-tree index DDL preview matching @shac/db-d1. */
export function buildCustomFieldDdlPreview(
  entityType: CustomFieldEntityType,
  fieldKey: string,
  isIndexed: boolean,
): CustomFieldDdlPreview {
  const cleanKey = fieldKey.trim();
  const validKey = FIELD_KEY_RE.test(cleanKey);
  const columnName = validKey ? `v_cf_${cleanKey}` : 'v_cf_campo';
  if (!validKey || !isIndexed) {
    return { validKey, columnName, alterSql: null, indexSql: null };
  }
  return {
    validKey: true,
    columnName,
    alterSql: `ALTER TABLE ${entityType} ADD COLUMN ${columnName} TEXT GENERATED ALWAYS AS (json_extract(custom_fields, '$.${cleanKey}')) VIRTUAL;`,
    indexSql: `CREATE INDEX IF NOT EXISTS idx_${entityType}_${columnName} ON ${entityType} (tenant_id, ${columnName});`,
  };
}

/** Computes summary KPIs for the Catalog Studio header without float currency accumulators. */
export function computeCatalogKpis(
  products: readonly CatalogKpiInputProduct[],
  rateMicros: number,
  labelBatches30d: number,
): CatalogKpis {
  const totalSkus = products.length;
  let fefoTrackedCount = 0;
  let marginSumBps = 0;
  for (const p of products) {
    if (p.trackingMode === 'LOT' || p.trackingMode === 'LOT_EXPIRY' || p.trackingMode === 'SERIAL') {
      fefoTrackedCount += 1;
    }
    marginSumBps += computeMarginBps(p.basePriceMinor, p.costPriceMinor);
  }
  const avgMarginBps = totalSkus > 0 ? Math.round(marginSumBps / totalSkus) : 0;
  return { totalSkus, fefoTrackedCount, avgMarginBps, rateMicros, labelBatches30d };
}

/** Parses multiline CSV rows ("SKU,Name,PriceUSD") into validated integer minor payloads. */
export function parseCatalogCsvText(raw: string): ParsedCatalogCsvRow[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [sku = '', name = '', price = '0'] = line.split(',').map((part) => part.trim());
      return { sku, name, basePriceMinor: parseMajorToMinor(price), primaryCurrency: 'USD' as const };
    })
    .filter((row) => row.sku.length > 0 && row.name.length > 0);
}
