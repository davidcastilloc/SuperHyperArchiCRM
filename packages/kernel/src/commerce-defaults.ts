import type {
  BranchCommerceOverride,
  CommerceCashClosingConfig,
  CurrencyProfile,
  OperationalPinLength,
  RegionalCommerceConfig,
  RegionalCommerceOverride,
  RegionPackId,
} from './contracts.js';

export const DEFAULT_PIN_LENGTH: OperationalPinLength = 4;

export const DEFAULT_CASH_CLOSING_CONFIG: CommerceCashClosingConfig = {
  blindMode: true,
  enableRecountGate: true,
  varianceToleranceMinor: 0,
  requireReasonOnVariance: true,
  requireSupervisorPinOnVariance: false,
};

export const REGION_DEFAULT_CURRENCIES: Readonly<Record<RegionPackId, CurrencyProfile>> = {
  ve: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD', 'VES', 'EUR'],
    rateSource: 'bcv',
    enforceAccountCurrencyMatch: true,
  },
  co: {
    baseCurrency: 'COP',
    operatingCurrencies: ['COP', 'USD'],
    rateSource: 'central_bank',
    enforceAccountCurrencyMatch: true,
  },
  mx: {
    baseCurrency: 'MXN',
    operatingCurrencies: ['MXN', 'USD'],
    rateSource: 'central_bank',
    enforceAccountCurrencyMatch: true,
  },
  us: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD'],
    rateSource: 'manual',
    enforceAccountCurrencyMatch: false,
  },
  global: {
    baseCurrency: 'USD',
    operatingCurrencies: ['USD', 'EUR'],
    rateSource: 'manual',
    enforceAccountCurrencyMatch: false,
  },
};

export function getDefaultCurrencyProfile(regionPack: RegionPackId): CurrencyProfile {
  const base = REGION_DEFAULT_CURRENCIES[regionPack];
  return {
    ...base,
    operatingCurrencies: [...base.operatingCurrencies],
  };
}

const DEFAULT_COMMERCE_CONFIGS: Readonly<Record<RegionPackId, RegionalCommerceConfig>> = {
  ve: {
    taxRates: [
      { code: 'VAT_16', label: 'IVA General (16%)', rateBps: 1600, taxClass: 'GENERAL', isDefault: true, enabled: true },
      { code: 'VAT_8', label: 'IVA Reducido (8%)', rateBps: 800, taxClass: 'REDUCED', enabled: true },
      { code: 'EXEMPT', label: 'Exento (0%)', rateBps: 0, taxClass: 'EXEMPT', enabled: true },
    ],
    paymentMethods: [
      { key: 'USD_CASH', label: 'Efectivo USD ($)', currency: 'USD', enabled: true, tenderTaxBps: 0 },
      { key: 'PAGO_MOVIL', label: 'Pago Móvil (Bs)', currency: 'VES', enabled: true, requiresReference: true, tenderTaxBps: 0 },
      { key: 'PUNTO_VES', label: 'Punto de Venta (Bs)', currency: 'VES', enabled: true, tenderTaxBps: 0 },
      { key: 'EFECTIVO_VES', label: 'Efectivo Bs', currency: 'VES', enabled: true, tenderTaxBps: 0 },
      { key: 'BIOPAGO_VES', label: 'Biopago BDV (Bs)', currency: 'VES', enabled: true, tenderTaxBps: 0 },
      { key: 'ZELLE', label: 'Zelle ($)', currency: 'USD', enabled: true, requiresReference: true, tenderTaxBps: 0 },
    ],
    tipping: { enabled: false, presetsBps: [1000, 1500, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
    localization: {
      locale: 'es',
      taxInclusivePrices: false,
      allowTaxExemptToggle: false,
      taxIdLabel: 'Cédula / RIF',
      taxIdPrefixes: ['V', 'E', 'J', 'G'],
      taxIdTypeDefault: 'CEDULA',
      anonymousCustomerLabel: 'Contribuyente Anónimo',
      anonymousTaxId: 'V-00000000-0',
      fiscalAdapter: 've_seniat_hka',
    },
    cashClosing: DEFAULT_CASH_CLOSING_CONFIG,
    pinLength: DEFAULT_PIN_LENGTH,
  },
  us: {
    taxRates: [
      { code: 'US_SALES_TAX', label: 'Sales Tax (7.00%)', rateBps: 700, taxClass: 'GENERAL', isDefault: true, enabled: true },
      { code: 'EXEMPT', label: 'Tax-Exempt (0%)', rateBps: 0, taxClass: 'EXEMPT', enabled: true },
    ],
    paymentMethods: [
      { key: 'USD_CASH', label: 'Cash ($ USD)', currency: 'USD', enabled: true },
      { key: 'CARD_EMV', label: 'Credit / Debit Card ($)', currency: 'USD', enabled: true },
      { key: 'TAP_PAY', label: 'Apple / Google Pay ($)', currency: 'USD', enabled: true },
      { key: 'ZELLE', label: 'Zelle ($)', currency: 'USD', enabled: true, requiresReference: true },
      { key: 'CHECK_ACH', label: 'Check / ACH ($)', currency: 'USD', enabled: true, requiresReference: true },
    ],
    tipping: { enabled: false, presetsBps: [1500, 1800, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
    localization: {
      locale: 'en',
      taxInclusivePrices: false,
      allowTaxExemptToggle: true,
      taxIdLabel: 'Phone / Email / EIN',
      taxIdPrefixes: ['EIN'],
      taxIdTypeDefault: 'EIN',
      anonymousCustomerLabel: 'Walk-in Customer',
      anonymousTaxId: 'WALK-IN',
      fiscalAdapter: 'us_sales_tax',
    },
    cashClosing: DEFAULT_CASH_CLOSING_CONFIG,
    pinLength: DEFAULT_PIN_LENGTH,
  },
  global: {
    taxRates: [
      { code: 'STD_TAX', label: 'Standard Tax (0%)', rateBps: 0, taxClass: 'GENERAL', isDefault: true, enabled: true },
      { code: 'EXEMPT', label: 'Exempt (0%)', rateBps: 0, taxClass: 'EXEMPT', enabled: true },
    ],
    paymentMethods: [
      { key: 'CASH', label: 'Cash', currency: 'USD', enabled: true },
      { key: 'CARD', label: 'Card', currency: 'USD', enabled: true },
      { key: 'BANK_TRANSFER', label: 'Bank Transfer', currency: 'USD', enabled: true, requiresReference: true },
      { key: 'DIGITAL_WALLET', label: 'Digital Wallet', currency: 'USD', enabled: true, requiresReference: true },
    ],
    tipping: { enabled: false, presetsBps: [1000, 1500, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
    localization: {
      locale: 'en',
      taxInclusivePrices: false,
      allowTaxExemptToggle: true,
      taxIdLabel: 'Tax ID / VAT / Passport',
      taxIdPrefixes: ['VAT', 'PASSPORT', 'EIN', 'RIF', 'NIT', 'RFC'],
      taxIdTypeDefault: 'VAT',
      anonymousCustomerLabel: 'Walk-in Customer',
      anonymousTaxId: 'ANONYMOUS',
      fiscalAdapter: 'none',
    },
    cashClosing: DEFAULT_CASH_CLOSING_CONFIG,
    pinLength: DEFAULT_PIN_LENGTH,
  },
  co: {
    taxRates: [
      { code: 'IVA_19', label: 'IVA General (19%)', rateBps: 1900, taxClass: 'GENERAL', isDefault: true, enabled: true },
      { code: 'IVA_5', label: 'IVA Reducido (5%)', rateBps: 500, taxClass: 'REDUCED', enabled: true },
      { code: 'EXEMPT', label: 'Exento (0%)', rateBps: 0, taxClass: 'EXEMPT', enabled: true },
    ],
    paymentMethods: [
      { key: 'COP_CASH', label: 'Efectivo COP ($)', currency: 'COP', enabled: true },
      { key: 'CARD_COP', label: 'Tarjeta Débito / Crédito', currency: 'COP', enabled: true },
      { key: 'PSE_TRANSFER', label: 'Transferencia PSE', currency: 'COP', enabled: true, requiresReference: true },
      { key: 'NEQUI_DAVIPLATA', label: 'Nequi / Daviplata', currency: 'COP', enabled: true, requiresReference: true },
      { key: 'USD_CASH', label: 'Efectivo USD ($)', currency: 'USD', enabled: true },
    ],
    tipping: { enabled: false, presetsBps: [1000], allowCustom: true, basis: 'pre_tax_subtotal' },
    localization: {
      locale: 'es',
      taxInclusivePrices: false,
      allowTaxExemptToggle: false,
      taxIdLabel: 'NIT / Cédula',
      taxIdPrefixes: ['NIT', 'CC', 'CE'],
      taxIdTypeDefault: 'NIT',
      anonymousCustomerLabel: 'Consumidor Final',
      anonymousTaxId: '222222222222',
      fiscalAdapter: 'co_dian',
    },
    cashClosing: DEFAULT_CASH_CLOSING_CONFIG,
    pinLength: DEFAULT_PIN_LENGTH,
  },
  mx: {
    taxRates: [
      { code: 'IVA_16', label: 'IVA General (16%)', rateBps: 1600, taxClass: 'GENERAL', isDefault: true, enabled: true },
      { code: 'IVA_8', label: 'IVA Fronterizo (8%)', rateBps: 800, taxClass: 'REDUCED', enabled: true },
      { code: 'EXEMPT', label: 'Exento (0%)', rateBps: 0, taxClass: 'EXEMPT', enabled: true },
    ],
    paymentMethods: [
      { key: 'MXN_CASH', label: 'Efectivo MXN ($)', currency: 'MXN', enabled: true },
      { key: 'CARD_MXN', label: 'Tarjeta Débito / Crédito', currency: 'MXN', enabled: true },
      { key: 'SPEI_TRANSFER', label: 'Transferencia SPEI', currency: 'MXN', enabled: true, requiresReference: true },
      { key: 'USD_CASH', label: 'Efectivo USD ($)', currency: 'USD', enabled: true },
    ],
    tipping: { enabled: false, presetsBps: [1000, 1500, 2000], allowCustom: true, basis: 'pre_tax_subtotal' },
    localization: {
      locale: 'es',
      taxInclusivePrices: false,
      allowTaxExemptToggle: false,
      taxIdLabel: 'RFC',
      taxIdPrefixes: ['RFC'],
      taxIdTypeDefault: 'RFC',
      anonymousCustomerLabel: 'Público en General',
      anonymousTaxId: 'XAXX010101000',
      fiscalAdapter: 'mx_sat',
    },
    cashClosing: DEFAULT_CASH_CLOSING_CONFIG,
    pinLength: DEFAULT_PIN_LENGTH,
  },
};

export function cloneRegionalCommerceConfig(config: RegionalCommerceConfig): RegionalCommerceConfig {
  return {
    taxRates: config.taxRates.map((rate) => ({ ...rate })),
    paymentMethods: config.paymentMethods.map((method) => ({ ...method })),
    tipping: { ...config.tipping, presetsBps: [...config.tipping.presetsBps] },
    localization: { ...config.localization, taxIdPrefixes: [...config.localization.taxIdPrefixes] },
    cashClosing: { ...DEFAULT_CASH_CLOSING_CONFIG, ...config.cashClosing },
    pinLength: config.pinLength ?? DEFAULT_PIN_LENGTH,
  };
}

export function mergeRegionalCommerceConfig(
  base: RegionalCommerceConfig,
  override?: RegionalCommerceOverride,
): RegionalCommerceConfig {
  if (!override) return cloneRegionalCommerceConfig(base);
  return {
    taxRates: (override.taxRates ?? base.taxRates).map((rate) => ({ ...rate })),
    paymentMethods: (override.paymentMethods ?? base.paymentMethods).map((method) => ({ ...method })),
    tipping: {
      ...base.tipping,
      ...override.tipping,
      presetsBps: [...(override.tipping?.presetsBps ?? base.tipping.presetsBps)],
    },
    localization: {
      ...base.localization,
      ...override.localization,
      taxIdPrefixes: [...(override.localization?.taxIdPrefixes ?? base.localization.taxIdPrefixes)],
    },
    cashClosing: { ...DEFAULT_CASH_CLOSING_CONFIG, ...base.cashClosing, ...override.cashClosing },
    pinLength: override.pinLength ?? base.pinLength ?? DEFAULT_PIN_LENGTH,
  };
}

export function getDefaultRegionalCommerceConfig(regionPack: RegionPackId): RegionalCommerceConfig {
  return cloneRegionalCommerceConfig(DEFAULT_COMMERCE_CONFIGS[regionPack]);
}

export interface ResolvedBranchCommerce {
  regionPack: RegionPackId;
  currency: CurrencyProfile;
  commerce: RegionalCommerceConfig;
  isDualCurrency: boolean;
  secondaryCurrency: string | null;
}

export interface ResolvableBranchCommerceProfile {
  regionPack?: RegionPackId;
  currency?: CurrencyProfile;
  commerce?: RegionalCommerceConfig;
  branchCommerceOverrides?: Record<string, BranchCommerceOverride>;
}

export function resolveEffectiveBranchCommerce(
  profile: ResolvableBranchCommerceProfile,
  orgId?: string,
): ResolvedBranchCommerce {
  const baseRegionPack: RegionPackId = profile.regionPack ?? 've';
  const branchOverride: BranchCommerceOverride | undefined = orgId
    ? profile.branchCommerceOverrides?.[orgId]
    : undefined;
  const effectiveRegionPack: RegionPackId = branchOverride?.regionPack ?? baseRegionPack;
  const regionChanged =
    branchOverride?.regionPack !== undefined && branchOverride.regionPack !== baseRegionPack;

  const baseCommerce =
    !profile.commerce || regionChanged
      ? getDefaultRegionalCommerceConfig(effectiveRegionPack)
      : profile.commerce;

  const commerce = mergeRegionalCommerceConfig(baseCommerce, branchOverride?.commerce);
  const baseProfileCurrency = profile.currency ?? getDefaultCurrencyProfile(effectiveRegionPack);
  const baseCurrency = branchOverride?.currency?.baseCurrency ?? baseProfileCurrency.baseCurrency;
  const rawOperating =
    branchOverride?.currency?.operatingCurrencies ?? baseProfileCurrency.operatingCurrencies;
  const operatingCurrencies = rawOperating.includes(baseCurrency)
    ? [...rawOperating]
    : [baseCurrency, ...rawOperating];

  const currency: CurrencyProfile = {
    ...baseProfileCurrency,
    ...branchOverride?.currency,
    baseCurrency,
    operatingCurrencies,
  };

  const secondaryCurrency =
    currency.operatingCurrencies.find((code) => code !== currency.baseCurrency) ?? null;

  return {
    regionPack: effectiveRegionPack,
    currency,
    commerce,
    isDualCurrency: Boolean(secondaryCurrency),
    secondaryCurrency,
  };
}
