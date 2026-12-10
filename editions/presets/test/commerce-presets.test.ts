import type { TenantMarketProfile } from '@shac/kernel';
import { describe, expect, it } from 'vitest';
import {
  applyAppStoreToggle,
  AppStoreToggleSchema,
  BranchCommerceOverrideSchema,
  buildMarketProfileFromPreset,
  getDefaultCurrencyProfile,
  getDefaultRegionalCommerceConfig,
  REGION_PACK_IDS,
  RegionalCommerceConfigSchema,
  resolveEffectiveBranchCommerce,
} from '../src/index.js';

describe('@shac/editions regional commerce presets & branch resolver', () => {
  it('provides valid deep-cloned RegionalCommerceConfig defaults for all 5 region packs', () => {
    for (const region of REGION_PACK_IDS) {
      const cfg = getDefaultRegionalCommerceConfig(region);
      expect(() => RegionalCommerceConfigSchema.parse(cfg)).not.toThrow();
      expect(cfg.taxRates.length).toBeGreaterThanOrEqual(2);
      expect(cfg.paymentMethods.length).toBeGreaterThanOrEqual(2);
      expect(cfg.tipping.basis).toBe('pre_tax_subtotal');

      for (const rate of cfg.taxRates) {
        expect(Number.isInteger(rate.rateBps)).toBe(true);
      }
      for (const bps of cfg.tipping.presetsBps) {
        expect(Number.isInteger(bps)).toBe(true);
      }
    }

    // Check specific pack details
    const ve = getDefaultRegionalCommerceConfig('ve');
    expect(ve.taxRates.find((r) => r.code === 'VAT_16')?.rateBps).toBe(1600);
    expect(ve.taxRates.find((r) => r.code === 'VAT_16')?.isDefault).toBe(true);
    expect(ve.taxRates.find((r) => r.code === 'VAT_8')?.rateBps).toBe(800);
    expect(ve.taxRates.find((r) => r.code === 'EXEMPT')?.rateBps).toBe(0);
    expect(ve.paymentMethods.map((m) => m.key)).toEqual([
      'USD_CASH',
      'PAGO_MOVIL',
      'PUNTO_VES',
      'EFECTIVO_VES',
      'BIOPAGO_VES',
      'ZELLE',
    ]);
    expect(ve.paymentMethods.find((m) => m.key === 'PAGO_MOVIL')?.requiresReference).toBe(true);
    expect(ve.paymentMethods.find((m) => m.key === 'ZELLE')?.requiresReference).toBe(true);
    expect(ve.paymentMethods.every((m) => m.tenderTaxBps === 0)).toBe(true);
    expect(ve.localization.fiscalAdapter).toBe('ve_seniat_hka');
    expect(ve.localization.taxIdTypeDefault).toBe('CEDULA');
    expect(ve.localization.anonymousTaxId).toBe('V-00000000-0');

    const us = getDefaultRegionalCommerceConfig('us');
    expect(us.taxRates.find((r) => r.code === 'US_SALES_TAX')?.rateBps).toBe(700);
    expect(us.paymentMethods.map((m) => m.key)).toEqual([
      'USD_CASH',
      'CARD_EMV',
      'TAP_PAY',
      'ZELLE',
      'CHECK_ACH',
    ]);
    expect(us.tipping.presetsBps).toEqual([1500, 1800, 2000]);
    expect(us.localization.locale).toBe('en');
    expect(us.localization.allowTaxExemptToggle).toBe(true);
    expect(us.localization.fiscalAdapter).toBe('us_sales_tax');
    expect(us.localization.taxIdTypeDefault).toBe('EIN');

    const globalCfg = getDefaultRegionalCommerceConfig('global');
    expect(globalCfg.taxRates.find((r) => r.code === 'STD_TAX')?.rateBps).toBe(0);
    expect(globalCfg.paymentMethods.map((m) => m.key)).toEqual([
      'CASH',
      'CARD',
      'BANK_TRANSFER',
      'DIGITAL_WALLET',
    ]);
    expect(globalCfg.localization.fiscalAdapter).toBe('none');
    expect(globalCfg.localization.taxIdTypeDefault).toBe('VAT');

    const co = getDefaultRegionalCommerceConfig('co');
    expect(co.taxRates.map((r) => r.rateBps)).toEqual([1900, 500, 0]);
    expect(co.localization.fiscalAdapter).toBe('co_dian');
    expect(co.localization.taxIdTypeDefault).toBe('NIT');
    expect(co.localization.locale).toBe('es');

    const mx = getDefaultRegionalCommerceConfig('mx');
    expect(mx.taxRates.map((r) => r.rateBps)).toEqual([1600, 800, 0]);
    expect(mx.localization.fiscalAdapter).toBe('mx_sat');
    expect(mx.localization.taxIdTypeDefault).toBe('RFC');
    expect(mx.localization.locale).toBe('es');

    // Deep clone verification
    ve.taxRates[0]!.rateBps = 9999;
    ve.paymentMethods[0]!.enabled = false;
    ve.tipping.presetsBps.push(2500);
    ve.localization.taxIdPrefixes.push('X');
    const veFresh = getDefaultRegionalCommerceConfig('ve');
    expect(veFresh.taxRates[0]!.rateBps).toBe(1600);
    expect(veFresh.paymentMethods[0]!.enabled).toBe(true);
    expect(veFresh.tipping.presetsBps).toEqual([1000, 1500, 2000]);
    expect(veFresh.localization.taxIdPrefixes).toEqual(['V', 'E', 'J', 'G']);
  });

  it('hydrates legacy CONFIG_KV profile without commerce cleanly and preserves activeModules', () => {
    const baseProfile = buildMarketProfileFromPreset({
      deploymentId: 'dep-legacy',
      tenantId: 'ten-legacy',
      editionPreset: 'retail-pos',
      regionPack: 've',
      extraModules: ['portal'],
      updatedAt: '2026-11-16T10:00:00.000Z',
    });

    // Simulate legacy profile persisted before commerce field existed
    const legacyProfile: TenantMarketProfile = {
      ...baseProfile,
    };
    delete legacyProfile.commerce;
    delete legacyProfile.branchCommerceOverrides;

    const resolved = resolveEffectiveBranchCommerce(legacyProfile, 'org-main');
    expect(resolved.regionPack).toBe('ve');
    expect(resolved.currency).toEqual(getDefaultCurrencyProfile('ve'));
    expect(resolved.commerce).toEqual(getDefaultRegionalCommerceConfig('ve'));
    expect(resolved.isDualCurrency).toBe(true);
    expect(resolved.secondaryCurrency).toBe('VES');
    expect(legacyProfile.activeModules).toContain('pos');
    expect(legacyProfile.activeModules).toContain('portal');
  });

  it('resolves binational branch overrides (Miami US + Caracas VE) independently', () => {
    const profile = buildMarketProfileFromPreset({
      deploymentId: 'dep-binational',
      tenantId: 'ten-binational',
      editionPreset: 'retail-pos',
      regionPack: 've',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });

    const withMiami = applyAppStoreToggle(profile, {
      branchOverride: {
        orgId: 'org-miami',
        override: {
          regionPack: 'us',
          currency: {
            baseCurrency: 'USD',
            operatingCurrencies: ['USD'],
            rateSource: 'manual',
            enforceAccountCurrencyMatch: false,
          },
          commerce: {
            tipping: {
              enabled: true,
              presetsBps: [1800, 2000, 2500],
              allowCustom: true,
              basis: 'pre_tax_subtotal',
            },
          },
        },
      },
      updatedAt: '2026-12-01T11:00:00.000Z',
    });

    expect(() =>
      BranchCommerceOverrideSchema.parse(withMiami.branchCommerceOverrides?.['org-miami']),
    ).not.toThrow();

    // Caracas HQ uses tenant VE defaults
    const caracas = resolveEffectiveBranchCommerce(withMiami, 'org-caracas');
    expect(caracas.regionPack).toBe('ve');
    expect(caracas.isDualCurrency).toBe(true);
    expect(caracas.secondaryCurrency).toBe('VES');
    expect(caracas.commerce.localization.fiscalAdapter).toBe('ve_seniat_hka');
    expect(caracas.commerce.tipping.enabled).toBe(false);

    // Miami branch resolves to US defaults + branch tipping override
    const miami = resolveEffectiveBranchCommerce(withMiami, 'org-miami');
    expect(miami.regionPack).toBe('us');
    expect(miami.isDualCurrency).toBe(false);
    expect(miami.secondaryCurrency).toBeNull();
    expect(miami.commerce.localization.fiscalAdapter).toBe('us_sales_tax');
    expect(miami.commerce.taxRates.find((r) => r.code === 'US_SALES_TAX')?.rateBps).toBe(700);
    expect(miami.commerce.tipping.enabled).toBe(true);
    expect(miami.commerce.tipping.presetsBps).toEqual([1800, 2000, 2500]);

    // Branch switching regionPack without explicit commerce override falls back to target region preset
    const miamiAuto = resolveEffectiveBranchCommerce(
      {
        regionPack: 've',
        currency: getDefaultCurrencyProfile('ve'),
        commerce: getDefaultRegionalCommerceConfig('ve'),
        branchCommerceOverrides: {
          'org-miami-auto': { regionPack: 'us' },
        },
      },
      'org-miami-auto',
    );
    expect(miamiAuto.regionPack).toBe('us');
    expect(miamiAuto.commerce).toEqual(getDefaultRegionalCommerceConfig('us'));
    expect(miamiAuto.currency).toEqual(getDefaultCurrencyProfile('ve'));
  });

  it('deletes a branch override when override is null without mutating currentProfile', () => {
    const initial = applyAppStoreToggle(
      buildMarketProfileFromPreset({
        deploymentId: 'dep-del',
        tenantId: 'ten-del',
        editionPreset: 'retail-pos',
        regionPack: 've',
      }),
      {
        branchOverride: {
          orgId: 'org-miami',
          override: { regionPack: 'us' },
        },
      },
    );

    const deleted = applyAppStoreToggle(initial, {
      branchOverride: {
        orgId: 'org-miami',
        override: null,
      },
      updatedAt: '2026-12-01T12:00:00.000Z',
    });

    expect(initial.branchCommerceOverrides?.['org-miami']).toEqual({ regionPack: 'us' });
    expect(deleted.branchCommerceOverrides?.['org-miami']).toBeUndefined();
    expect(resolveEffectiveBranchCommerce(deleted, 'org-miami').regionPack).toBe('ve');
  });

  it('switches regionPack, resets commerce to preset, and merges currency/commerce overrides', () => {
    const initial = buildMarketProfileFromPreset({
      deploymentId: 'dep-switch',
      tenantId: 'ten-switch',
      editionPreset: 'retail-pos',
      regionPack: 've',
      commerceOverride: {
        tipping: {
          enabled: true,
          presetsBps: [1000, 1500, 2000],
          allowCustom: false,
          basis: 'pre_tax_subtotal',
        },
      },
    });

    expect(initial.commerce?.tipping.enabled).toBe(true);

    const parsedToggle = AppStoreToggleSchema.parse({
      regionPack: 'us',
      resetCommerceToRegionPreset: true,
      currencyOverride: {
        operatingCurrencies: ['USD', 'CAD'],
      },
      commerceOverride: {
        tipping: {
          enabled: true,
          presetsBps: [1500, 2000, 2500],
          allowCustom: true,
          basis: 'pre_tax_subtotal',
        },
      },
      updatedAt: '2026-12-02T09:00:00.000Z',
    });

    const switched = applyAppStoreToggle(initial, parsedToggle);
    expect(switched.regionPack).toBe('us');
    expect(switched.currency.baseCurrency).toBe('USD');
    expect(switched.currency.operatingCurrencies).toEqual(['USD', 'CAD']);
    expect(switched.currency.rateSource).toBe('manual');
    expect(switched.commerce?.localization.fiscalAdapter).toBe('us_sales_tax');
    expect(switched.commerce?.taxRates.find((r) => r.code === 'US_SALES_TAX')?.rateBps).toBe(700);
    expect(switched.commerce?.tipping.enabled).toBe(true);
    expect(switched.commerce?.tipping.presetsBps).toEqual([1500, 2000, 2500]);
    expect(switched.activeModules).toEqual(initial.activeModules);
  });

  it('provides cashClosing defaults, merges partial branch overrides, and persists via applyAppStoreToggle', () => {
    const def = {
      blindMode: true,
      enableRecountGate: true,
      varianceToleranceMinor: 0,
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: false,
    };
    for (const region of ['ve', 'us', 'global'] as const) {
      const regCfg = getDefaultRegionalCommerceConfig(region);
      expect(regCfg.cashClosing).toEqual(def);
      expect(regCfg.pinLength).toBe(4);
    }

    const base = buildMarketProfileFromPreset({
      deploymentId: 'dep-cc',
      tenantId: 'ten-cc',
      editionPreset: 'retail-pos',
      regionPack: 've',
    });

    const updated = applyAppStoreToggle(base, {
      commerceOverride: { pinLength: 6, cashClosing: { blindMode: false, varianceToleranceMinor: 100 } },
      branchOverride: {
        orgId: 'org-miami',
        override: { regionPack: 'us', commerce: { cashClosing: { requireSupervisorPinOnVariance: true, varianceToleranceMinor: 250 } } },
      },
    });

    expect(updated.commerce?.pinLength).toBe(6);
    expect(updated.commerce?.cashClosing).toEqual({ ...def, blindMode: false, varianceToleranceMinor: 100 });
    expect(updated.branchCommerceOverrides?.['org-miami']?.commerce?.cashClosing).toEqual({
      requireSupervisorPinOnVariance: true, varianceToleranceMinor: 250,
    });
    expect(resolveEffectiveBranchCommerce(updated, 'org-miami').commerce.cashClosing).toEqual({
      ...def, requireSupervisorPinOnVariance: true, varianceToleranceMinor: 250,
    });
    const legacyCommerce = { ...getDefaultRegionalCommerceConfig('ve'), cashClosing: undefined };
    expect(resolveEffectiveBranchCommerce({ regionPack: 've', commerce: legacyCommerce }, 'org-x').commerce.cashClosing).toEqual(def);
  });
});
