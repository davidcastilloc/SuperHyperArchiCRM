import {
  cloneRegionalCommerceConfig,
  DEFAULT_CASH_CLOSING_CONFIG,
  DEFAULT_PIN_LENGTH,
  getDefaultCurrencyProfile,
  getDefaultRegionalCommerceConfig,
  resolveEffectiveBranchCommerce,
  type BranchCommerceOverride,
  type CommerceCashClosingConfig,
  type CommerceTippingConfig,
  type CurrencyProfile,
  type OperationalPinLength,
  type RegionalCommerceConfig,
  type RegionPackId,
} from '@shac/kernel';
import type { ActiveMarketProfile } from './marketProfile';

export type RegionalScope = 'tenant' | 'branch';

export interface RegionalCommerceDraft {
  scope: RegionalScope;
  targetBranchId: string;
  regionPack: RegionPackId;
  appliedPreset: boolean;
  currency: CurrencyProfile;
  commerce: RegionalCommerceConfig;
}

export interface AppStoreTogglePayload {
  enableModules?: string[];
  disableModules?: string[];
  switchPreset?: string;
  presetMode?: 'merge' | 'replace';
  vocabularyOverride?: { partyPlural?: string; orderSingular?: string };
  regionPack?: RegionPackId;
  resetCommerceToRegionPreset?: boolean;
  currencyOverride?: Partial<CurrencyProfile>;
  commerceOverride?: Partial<RegionalCommerceConfig>;
  branchOverride?: {
    orgId: string;
    override: BranchCommerceOverride | null;
  };
}

export const REGION_TEMPLATES: ReadonlyArray<{ id: RegionPackId; label: string }> = [
  { id: 've', label: 'Venezuela (VE · USD/VES BCV)' },
  { id: 'us', label: 'United States (US · USD)' },
  { id: 'global', label: 'Global (Neutral)' },
  { id: 'co', label: 'Colombia (CO)' },
  { id: 'mx', label: 'México (MX)' },
];

type ProfileInput = Pick<
  ActiveMarketProfile,
  'regionPack' | 'currency' | 'commerce' | 'branchCommerceOverrides' | 'orgId' | 'activeOrgId' | 'branches'
>;

export function createRegionalDraft(
  profile: ProfileInput,
  targetBranchId?: string,
  scope: RegionalScope = 'tenant',
): RegionalCommerceDraft {
  const branchId = targetBranchId ?? profile.branches?.[0]?.id ?? profile.orgId ?? profile.activeOrgId ?? '';
  const resolved =
    scope === 'branch' && branchId
      ? resolveEffectiveBranchCommerce(profile, branchId)
      : resolveEffectiveBranchCommerce({
          regionPack: profile.regionPack,
          currency: profile.currency,
          commerce: profile.commerce,
        });
  return {
    scope,
    targetBranchId: branchId,
    regionPack: resolved.regionPack,
    appliedPreset: false,
    currency: { ...resolved.currency, operatingCurrencies: [...resolved.currency.operatingCurrencies] },
    commerce: cloneRegionalCommerceConfig(resolved.commerce),
  };
}

export function applyRegionPresetToDraft(
  draft: RegionalCommerceDraft,
  regionPack: RegionPackId,
): RegionalCommerceDraft {
  return {
    ...draft,
    regionPack,
    appliedPreset: true,
    currency: getDefaultCurrencyProfile(regionPack),
    commerce: getDefaultRegionalCommerceConfig(regionPack),
  };
}

export function switchDraftScope(
  draft: RegionalCommerceDraft,
  scope: RegionalScope,
  profile: ProfileInput,
  branchId?: string,
): RegionalCommerceDraft {
  return createRegionalDraft(profile, branchId ?? draft.targetBranchId, scope);
}

export function toggleIgtfOnDraft(draft: RegionalCommerceDraft): RegionalCommerceDraft {
  const isCurrentlyActive = draft.commerce.paymentMethods.some(
    (m) => m.currency !== 'VES' && (m.tenderTaxBps ?? 0) === 300,
  );
  const nextMethods = draft.commerce.paymentMethods.map((method) => {
    if (method.currency === 'VES') return { ...method };
    if (isCurrentlyActive) {
      const { tenderTaxLabel: _removed, ...rest } = method;
      return { ...rest, tenderTaxBps: 0 };
    }
    return { ...method, tenderTaxBps: 300, tenderTaxLabel: 'IGTF (3%)' };
  });
  return { ...draft, commerce: { ...draft.commerce, paymentMethods: nextMethods } };
}

export function updateDraftTipping(
  draft: RegionalCommerceDraft,
  patch: Partial<CommerceTippingConfig>,
): RegionalCommerceDraft {
  return {
    ...draft,
    commerce: { ...draft.commerce, tipping: { ...draft.commerce.tipping, ...patch } },
  };
}

export function updateDraftCashClosing(
  draft: RegionalCommerceDraft,
  patch: Partial<CommerceCashClosingConfig>,
): RegionalCommerceDraft {
  const current = draft.commerce.cashClosing ?? DEFAULT_CASH_CLOSING_CONFIG;
  return {
    ...draft,
    appliedPreset: false,
    commerce: { ...draft.commerce, cashClosing: { ...current, ...patch } },
  };
}

export function updateDraftPinLength(
  draft: RegionalCommerceDraft,
  pinLength: OperationalPinLength,
): RegionalCommerceDraft {
  return {
    ...draft,
    commerce: { ...draft.commerce, pinLength },
  };
}

function sanitizeCommerce(commerce: RegionalCommerceConfig): RegionalCommerceConfig {
  return {
    ...commerce,
    taxRates: commerce.taxRates.map((r, i) => ({
      ...r,
      code: r.code.trim() || `TAX_${i + 1}`,
      label: r.label.trim() || `Tax ${i + 1}`,
      rateBps: Math.max(0, Math.min(10_000, Math.trunc(r.rateBps))),
    })),
    paymentMethods: commerce.paymentMethods.map((m, i) => {
      const bps = Math.max(0, Math.min(10_000, Math.trunc(m.tenderTaxBps ?? 0)));
      const label = m.tenderTaxLabel?.trim();
      const base = {
        ...m,
        key: m.key.trim() || `METHOD_${i + 1}`,
        label: m.label.trim() || `Method ${i + 1}`,
        currency: m.currency.trim() || 'USD',
        tenderTaxBps: bps,
      };
      if (bps > 0 && label) return { ...base, tenderTaxLabel: label };
      const { tenderTaxLabel: _drop, ...withoutLabel } = base;
      return withoutLabel;
    }),
    tipping: {
      ...commerce.tipping,
      presetsBps: commerce.tipping.presetsBps.map((b) => Math.max(0, Math.min(10_000, Math.trunc(b)))),
    },
    localization: {
      ...commerce.localization,
      taxIdLabel: commerce.localization.taxIdLabel.trim() || 'Tax ID',
      anonymousCustomerLabel: commerce.localization.anonymousCustomerLabel.trim() || 'Walk-in',
      anonymousTaxId: commerce.localization.anonymousTaxId.trim() || 'ANONYMOUS',
    },
    cashClosing: (() => {
      const cc = commerce.cashClosing ?? DEFAULT_CASH_CLOSING_CONFIG;
      const rawTol = cc.varianceToleranceMinor;
      return {
        blindMode: Boolean(cc.blindMode),
        enableRecountGate: Boolean(cc.enableRecountGate),
        varianceToleranceMinor: Number.isFinite(rawTol) ? Math.min(10_000_000, Math.max(0, Math.trunc(rawTol))) : 0,
        requireReasonOnVariance: Boolean(cc.requireReasonOnVariance),
        requireSupervisorPinOnVariance: Boolean(cc.requireSupervisorPinOnVariance),
      };
    })(),
    pinLength: commerce.pinLength === 6 ? 6 : DEFAULT_PIN_LENGTH,
  };
}

export function buildRegionalSavePayload(draft: RegionalCommerceDraft): AppStoreTogglePayload {
  const commerce = sanitizeCommerce(draft.commerce);
  const currency: CurrencyProfile = {
    ...draft.currency,
    operatingCurrencies: draft.currency.operatingCurrencies.includes(draft.currency.baseCurrency)
      ? [...draft.currency.operatingCurrencies]
      : [draft.currency.baseCurrency, ...draft.currency.operatingCurrencies],
  };
  if (draft.scope === 'branch' && draft.targetBranchId) {
    return {
      branchOverride: {
        orgId: draft.targetBranchId,
        override: { regionPack: draft.regionPack, currency, commerce },
      },
    };
  }
  return {
    regionPack: draft.regionPack,
    resetCommerceToRegionPreset: draft.appliedPreset,
    currencyOverride: currency,
    commerceOverride: commerce,
  };
}
