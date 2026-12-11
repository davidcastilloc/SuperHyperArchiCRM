import { z } from 'zod';

const regionPackIdSchema = z.enum(['ve', 'co', 'mx', 'us', 'global']);

const currencyProfileSchema = z.object({
  baseCurrency: z.string().min(3),
  operatingCurrencies: z.array(z.string().min(3)).min(1),
  rateSource: z.enum(['bcv', 'central_bank', 'manual']),
  enforceAccountCurrencyMatch: z.boolean(),
});

const commerceTaxRateSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  rateBps: z.number().int().min(0).max(10_000),
  taxClass: z.enum(['GENERAL', 'REDUCED', 'EXEMPT', 'CUSTOM']),
  isDefault: z.boolean().optional(),
  enabled: z.boolean(),
});

const commercePaymentMethodSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  currency: z.string().min(1),
  enabled: z.boolean(),
  requiresReference: z.boolean().optional(),
  accountId: z.string().min(1).optional(),
  tenderTaxBps: z.number().int().min(0).max(10_000).optional(),
  tenderTaxLabel: z.string().min(1).optional(),
});

const commerceTippingSchema = z.object({
  enabled: z.boolean(),
  presetsBps: z.array(z.number().int().min(0).max(10_000)),
  allowCustom: z.boolean(),
  basis: z.literal('pre_tax_subtotal'),
});

const commerceLocalizationSchema = z.object({
  locale: z.enum(['es', 'en']),
  taxInclusivePrices: z.boolean(),
  allowTaxExemptToggle: z.boolean(),
  taxIdLabel: z.string().min(1),
  taxIdPrefixes: z.array(z.string().min(1)),
  taxIdTypeDefault: z.enum(['RIF', 'CEDULA', 'EIN', 'NIT', 'RFC', 'VAT', 'PASSPORT']),
  anonymousCustomerLabel: z.string().min(1),
  anonymousTaxId: z.string().min(1),
  fiscalAdapter: z.enum(['ve_seniat_hka', 'us_sales_tax', 'co_dian', 'mx_sat', 'none']),
});

const commerceCashClosingSchema = z.object({
  blindMode: z.boolean(),
  enableRecountGate: z.boolean(),
  varianceToleranceMinor: z.number().int().min(0).max(10_000_000),
  requireReasonOnVariance: z.boolean(),
  requireSupervisorPinOnVariance: z.boolean(),
});

const operationalPinLengthSchema = z.union([z.literal(4), z.literal(6)]);

const regionalCommerceSchema = z.object({
  taxRates: z.array(commerceTaxRateSchema),
  paymentMethods: z.array(commercePaymentMethodSchema),
  tipping: commerceTippingSchema,
  localization: commerceLocalizationSchema,
  cashClosing: commerceCashClosingSchema.optional(),
  pinLength: operationalPinLengthSchema.optional(),
});

const branchCommerceOverrideSchema = z.object({
  regionPack: regionPackIdSchema.optional(),
  currency: currencyProfileSchema.partial().optional(),
  commerce: regionalCommerceSchema
    .partial()
    .extend({ cashClosing: commerceCashClosingSchema.partial().optional() })
    .optional(),
});

export const aiProviderEntitlementsSchema = z.object({
  planTier: z.enum(['starter', 'growth', 'pro', 'enterprise']).optional(),
  monthlyStaffTurnsLimit: z.number().int().nonnegative(),
  monthlyCustomerTurnsLimit: z.number().int().nonnegative(),
  monthlyManagedTurnsLimit: z.number().int().nonnegative().optional(),
  allowByok: z.boolean(),
  customerAgentEnabled: z.boolean(),
  whatsappEnabled: z.boolean(),
});

/** Zod schema validating TenantMarketProfile persisted under profile:current in CONFIG_KV. */
export const profileSchema = z.object({
  deploymentId: z.string().min(1),
  tenantId: z.string().min(1),
  editionPreset: z.enum([
    'retail-pos',
    'distro-wms',
    'tech-service',
    'hospitality-pms',
    'property-condo',
    'clinic-practice',
    'legal-psa',
    'industrial-gate',
    'omni-enterprise',
  ]),
  regionPack: regionPackIdSchema,
  activeModules: z.array(z.string().min(1)),
  vocabulary: z.object({
    partySingular: z.string(),
    partyPlural: z.string(),
    orderSingular: z.string(),
    branchSingular: z.string(),
    spaceSingular: z.string(),
    caseSingular: z.string(),
  }),
  currency: currencyProfileSchema,
  commerce: regionalCommerceSchema.optional(),
  branchCommerceOverrides: z.record(z.string(), branchCommerceOverrideSchema).optional(),
  entitlements: z.object({
    maxBranches: z.number().int().nonnegative(),
    maxPosRegisters: z.number().int().nonnegative(),
    maxSpacesOrUnits: z.number().int().nonnegative(),
    aiCopilotEnabled: z.boolean(),
    customEntitiesLimit: z.number().int().nonnegative(),
    aiProvider: aiProviderEntitlementsSchema.optional(),
  }),
  federation: z.object({
    enabled: z.boolean(),
    nodeDid: z.string(),
    publishPublicCatalog: z.boolean(),
    acceptPeerB2BOrders: z.boolean(),
    consolidateLowStockHours: z.number().int().nonnegative(),
    allowedSupplierDids: z.array(z.string()),
  }),
  updatedAt: z.string(),
});
