import { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, Trash2, Zap } from 'lucide-react';
import { DEFAULT_CASH_CLOSING_CONFIG, DEFAULT_PIN_LENGTH } from '@shac/kernel';
import type { ActiveBranchOption, ActiveMarketProfile } from '../lib/marketProfile';
import {
  applyRegionPresetToDraft,
  buildRegionalSavePayload,
  createRegionalDraft,
  REGION_TEMPLATES,
  switchDraftScope,
  toggleIgtfOnDraft,
  updateDraftPinLength,
  type AppStoreTogglePayload,
  type RegionalCommerceDraft,
} from '../lib/regionalCommerceDraft';
import { CurrencyPricingCard, TaxRatesCard } from './RegionalCommerceCards';
import { PaymentMethodsCard, TippingLocalizationCard } from './RegionalCommercePayCards';

export {
  applyRegionPresetToDraft,
  buildRegionalSavePayload,
  createRegionalDraft,
  REGION_TEMPLATES,
  switchDraftScope,
  toggleIgtfOnDraft,
  updateDraftPinLength,
  type AppStoreTogglePayload,
  type RegionalCommerceDraft,
};

interface RegionalCommerceSettingsPanelProps {
  profile: ActiveMarketProfile;
  branches: readonly ActiveBranchOption[];
  saving: boolean;
  onSave: (payload: AppStoreTogglePayload) => void;
}

/** Stitch Screen 6A Regional Commerce, Tax, Payment & Tipping configurator. */
export function RegionalCommerceSettingsPanel({
  profile,
  branches,
  saving,
  onSave,
}: RegionalCommerceSettingsPanelProps) {
  const [draft, setDraft] = useState<RegionalCommerceDraft>(() => createRegionalDraft(profile));

  useEffect(() => {
    setDraft((prev) => createRegionalDraft(profile, prev.targetBranchId || branches[0]?.id, prev.scope));
  }, [profile.regionPack, profile.currency, profile.commerce, profile.branchCommerceOverrides, branches]);

  const activeBranch = branches.find((b) => b.id === draft.targetBranchId);
  const hasBranchOverride = Boolean(
    draft.targetBranchId && profile.branchCommerceOverrides?.[draft.targetBranchId],
  );
  const targetLabel =
    draft.scope === 'branch' && activeBranch
      ? `${activeBranch.name} (${draft.regionPack.toUpperCase()})`
      : `Toda la Empresa (${draft.regionPack.toUpperCase()})`;

  return (
    <div className="space-y-4" data-slot="regional-commerce-panel">
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mr-1">
            Plantillas Regionales 1-Clic
          </span>
          {REGION_TEMPLATES.map((tpl) => {
            const active = draft.regionPack === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setDraft((prev) => applyRegionPresetToDraft(prev, tpl.id))}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors ${
                  active
                    ? 'border-primary bg-primary/10 font-semibold text-primary'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                }`}
              >
                {active ? <CheckCircle2 className="size-3.5 shrink-0" /> : null}
                <span>{tpl.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5">
            <button
              type="button"
              onClick={() => setDraft((prev) => switchDraftScope(prev, 'tenant', profile))}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                draft.scope === 'tenant' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Alcance: Toda la Empresa
            </button>
            <button
              type="button"
              onClick={() => setDraft((prev) => switchDraftScope(prev, 'branch', profile, prev.targetBranchId || branches[0]?.id))}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                draft.scope === 'branch' ? 'bg-background text-primary shadow-xs font-semibold' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Override Sucursal{activeBranch && draft.scope === 'branch' ? `: ${activeBranch.name}` : ''}
            </button>
          </div>

          {draft.scope === 'branch' && branches.length > 0 ? (
            <select
              aria-label="Sucursal objetivo"
              value={draft.targetBranchId}
              onChange={(e) => setDraft((prev) => switchDraftScope(prev, 'branch', profile, e.target.value))}
              className="h-8 rounded-md border border-input bg-background px-2.5 text-xs font-medium"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          ) : null}

          {draft.scope === 'branch' && hasBranchOverride && draft.targetBranchId ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => onSave({ branchOverride: { orgId: draft.targetBranchId, override: null } })}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-destructive hover:bg-muted"
            >
              <Trash2 className="size-3.5" /><span>Clear Branch Override</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <CurrencyPricingCard
          currency={draft.currency}
          taxInclusivePrices={draft.commerce.localization.taxInclusivePrices}
          onChangeCurrency={(currency) => setDraft((prev) => ({ ...prev, appliedPreset: false, currency }))}
          onToggleTaxInclusive={(taxInclusivePrices) =>
            setDraft((prev) => ({
              ...prev,
              appliedPreset: false,
              commerce: { ...prev.commerce, localization: { ...prev.commerce.localization, taxInclusivePrices } },
            }))
          }
        />
        <TaxRatesCard
          taxRates={draft.commerce.taxRates}
          allowTaxExemptToggle={draft.commerce.localization.allowTaxExemptToggle}
          onChangeRates={(taxRates) =>
            setDraft((prev) => ({ ...prev, appliedPreset: false, commerce: { ...prev.commerce, taxRates } }))
          }
          onToggleAllowExempt={(allowTaxExemptToggle) =>
            setDraft((prev) => ({
              ...prev,
              appliedPreset: false,
              commerce: { ...prev.commerce, localization: { ...prev.commerce.localization, allowTaxExemptToggle } },
            }))
          }
        />
        <PaymentMethodsCard
          methods={draft.commerce.paymentMethods}
          onChangeMethods={(paymentMethods) =>
            setDraft((prev) => ({ ...prev, appliedPreset: false, commerce: { ...prev.commerce, paymentMethods } }))
          }
          onToggleIgtf={() => setDraft((prev) => toggleIgtfOnDraft(prev))}
        />
        <TippingLocalizationCard
          tipping={draft.commerce.tipping}
          localization={draft.commerce.localization}
          cashClosing={draft.commerce.cashClosing ?? DEFAULT_CASH_CLOSING_CONFIG}
          pinLength={draft.commerce.pinLength ?? DEFAULT_PIN_LENGTH}
          baseCurrency={draft.currency.baseCurrency}
          onChangeTipping={(tipping) => setDraft((prev) => ({ ...prev, appliedPreset: false, commerce: { ...prev.commerce, tipping } }))}
          onChangeLocalization={(localization) =>
            setDraft((prev) => ({ ...prev, appliedPreset: false, commerce: { ...prev.commerce, localization } }))
          }
          onChangeCashClosing={(cashClosing) =>
            setDraft((prev) => ({ ...prev, appliedPreset: false, commerce: { ...prev.commerce, cashClosing } }))
          }
          onChangePinLength={(pinLength) => setDraft((prev) => updateDraftPinLength(prev, pinLength))}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-5 py-3.5 shadow-xs">
        <p className="font-mono text-xs text-muted-foreground">
          Target: <span className="font-semibold text-foreground">{targetLabel}</span> · Edge KV Propagation
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => setDraft((prev) => applyRegionPresetToDraft(prev, prev.regionPack))}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          >
            <RotateCcw className="size-3.5 text-muted-foreground" />
            <span>Reset to {draft.regionPack.toUpperCase()} Preset</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onSave(buildRegionalSavePayload(draft))}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover disabled:opacity-50"
          >
            <Zap className="size-3.5" />
            <span>Save to CONFIG_KV (0 ms Hot-Switch)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
