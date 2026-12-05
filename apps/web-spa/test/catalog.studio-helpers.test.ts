import { describe, expect, it } from 'vitest';
import {
  buildCustomFieldDdlPreview,
  classifyMarginTone,
  computeCatalogKpis,
  computeMarginBps,
  computeVariantSavingsBps,
  formatBpsPercent,
  formatRateMicrosDecimal,
  parseCatalogCsvText,
  parsePackUnitsFromPresentation,
} from '../src/lib/catalogHelpers';

describe('Catalog studio pure helpers (Screen #2 TDD)', () => {
  it('computes margin bps via BigInt rounding and classifies margin tones against floor', () => {
    expect(computeMarginBps(1850, 700)).toBe(6216);
    expect(formatBpsPercent(6216)).toBe('62.2%');
    expect(classifyMarginTone(6216)).toBe('success');
    expect(classifyMarginTone(950)).toBe('warning');
    expect(classifyMarginTone(-100)).toBe('error');
    expect(computeMarginBps(0, 500)).toBe(0);
  });

  it('extracts multi-pack units and computes integer pack discount bps without floats', () => {
    expect(parsePackUnitsFromPresentation('Caja x 12')).toBe(12);
    expect(parsePackUnitsFromPresentation('Blíster x10')).toBe(10);
    expect(parsePackUnitsFromPresentation('Unidad')).toBeNull();

    // Base 750 * 12 = 9000 vs override 8400 -> 600 / 9000 = 6.67% = 667 bps
    expect(computeVariantSavingsBps(8400, 750, 'Caja x 12')).toBe(667);
    expect(computeVariantSavingsBps(9500, 750, 'Caja x 12')).toBeNull();
    expect(computeVariantSavingsBps(null, 750, 'Caja x 12')).toBeNull();
  });

  it('formats FX micros without losing precision beyond 2 decimals', () => {
    expect(formatRateMicrosDecimal(54_750_000)).toBe('54.75');
    expect(formatRateMicrosDecimal(54_751_200)).toBe('54.7512');
    expect(formatRateMicrosDecimal(1_000_000)).toBe('1.00');
  });

  it('generates exact D1 additive virtual column DDL matching db-d1 schema rules', () => {
    const valid = buildCustomFieldDdlPreview('cat_products', 'registro_sanitario', true);
    expect(valid.validKey).toBe(true);
    expect(valid.columnName).toBe('v_cf_registro_sanitario');
    expect(valid.alterSql).toBe(
      "ALTER TABLE cat_products ADD COLUMN v_cf_registro_sanitario TEXT GENERATED ALWAYS AS (json_extract(custom_fields, '$.registro_sanitario')) VIRTUAL;",
    );
    expect(valid.indexSql).toBe(
      'CREATE INDEX IF NOT EXISTS idx_cat_products_v_cf_registro_sanitario ON cat_products (tenant_id, v_cf_registro_sanitario);',
    );

    const pureJson = buildCustomFieldDdlPreview('crm_parties', 'notas', false);
    expect(pureJson.validKey).toBe(true);
    expect(pureJson.alterSql).toBeNull();

    const invalid = buildCustomFieldDdlPreview('cat_products', 'Bad-Key!', true);
    expect(invalid.validKey).toBe(false);
    expect(invalid.alterSql).toBeNull();
  });

  it('computes KPIs and parses multiline CSV rows safely', () => {
    const kpis = computeCatalogKpis(
      [
        { basePriceMinor: 1850, costPriceMinor: 700, trackingMode: 'LOT_EXPIRY' },
        { basePriceMinor: 750, costPriceMinor: 500, trackingMode: 'NONE' },
      ],
      54_750_000,
      6,
    );
    expect(kpis).toEqual({
      totalSkus: 2,
      fefoTrackedCount: 1,
      avgMarginBps: 4775,
      rateMicros: 54_750_000,
      labelBatches30d: 6,
    });

    expect(parseCatalogCsvText('SKU-1,Cafe,7.50\n\nBAD\nSKU-2,Arroz,1.25')).toEqual([
      { sku: 'SKU-1', name: 'Cafe', basePriceMinor: 750, primaryCurrency: 'USD' },
      { sku: 'SKU-2', name: 'Arroz', basePriceMinor: 125, primaryCurrency: 'USD' },
    ]);
  });
});
