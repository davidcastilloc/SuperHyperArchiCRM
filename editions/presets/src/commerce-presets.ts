import {
  cloneRegionalCommerceConfig,
  getDefaultRegionalCommerceConfig,
  mergeRegionalCommerceConfig,
  resolveEffectiveBranchCommerce,
  type ResolvedBranchCommerce,
} from '@shac/kernel';
import { z } from 'zod';
import { RegionPackIdSchema } from './region-packs.js';

export const CommerceTaxRateConfigSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  rateBps: z.number().int().min(0).max(10_000),
  taxClass: z.enum(['GENERAL', 'REDUCED', 'EXEMPT', 'CUSTOM']),
  isDefault: z.boolean().optional(),
  enabled: z.boolean(),
});

export const CommercePaymentMethodConfigSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  currency: z.string().min(1),
  enabled: z.boolean(),
  requiresReference: z.boolean().optional(),
  accountId: z.string().min(1).optional(),
  tenderTaxBps: z.number().int().min(0).max(10_000).optional(),
  tenderTaxLabel: z.string().min(1).optional(),
});

export const CommerceTippingConfigSchema = z.object({
  enabled: z.boolean(),
  presetsBps: z.array(z.number().int().min(0).max(10_000)),
  allowCustom: z.boolean(),
  basis: z.literal('pre_tax_subtotal'),
});

export const CommerceLocalizationConfigSchema = z.object({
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

export const CommerceCashClosingConfigSchema = z.object({
  blindMode: z.boolean(),
  enableRecountGate: z.boolean(),
  varianceToleranceMinor: z.number().int().min(0).max(10_000_000),
  requireReasonOnVariance: z.boolean(),
  requireSupervisorPinOnVariance: z.boolean(),
});

export const OperationalPinLengthSchema = z.union([z.literal(4), z.literal(6)]);

export const RegionalCommerceConfigSchema = z.object({
  taxRates: z.array(CommerceTaxRateConfigSchema),
  paymentMethods: z.array(CommercePaymentMethodConfigSchema),
  tipping: CommerceTippingConfigSchema,
  localization: CommerceLocalizationConfigSchema,
  cashClosing: CommerceCashClosingConfigSchema.optional(),
  pinLength: OperationalPinLengthSchema.optional(),
});

export const RegionalCommerceOverrideSchema = RegionalCommerceConfigSchema.partial().extend({
  cashClosing: CommerceCashClosingConfigSchema.partial().optional(),
});

export const CurrencyOverrideSchema = z
  .object({
    baseCurrency: z.string().min(1),
    operatingCurrencies: z.array(z.string().min(1)).min(1),
    rateSource: z.enum(['bcv', 'central_bank', 'manual']),
    enforceAccountCurrencyMatch: z.boolean(),
  })
  .partial();

export const BranchCommerceOverrideSchema = z.object({
  regionPack: RegionPackIdSchema.optional(),
  currency: CurrencyOverrideSchema.optional(),
  commerce: RegionalCommerceOverrideSchema.optional(),
});

export {
  cloneRegionalCommerceConfig,
  getDefaultRegionalCommerceConfig,
  mergeRegionalCommerceConfig,
  resolveEffectiveBranchCommerce,
  type ResolvedBranchCommerce,
};
