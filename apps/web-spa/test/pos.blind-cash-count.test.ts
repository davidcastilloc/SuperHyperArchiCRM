import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ActiveMarketProfile } from '../src/lib/marketProfile';
import {
  computeDenominationsTotalMinor,
  formatDenominationLabel,
  formatDenominationSummary,
  getDenominationsForCurrency,
  parseVarianceChallengeError,
} from '../src/lib/posCashCount';
import { getPosClosingStrings } from '../src/lib/posLocaleClosing';
import {
  buildRegionalSavePayload,
  createRegionalDraft,
  updateDraftCashClosing,
} from '../src/lib/regionalCommerceDraft';
import { ShacApiError } from '../src/views/phase2-format';
import { RegionalCommerceSettingsPanel } from '../src/views/RegionalCommerceSettingsPanel';

function hasSubsequence(bytes: Uint8Array, seq: readonly number[]): boolean {
  for (let i = 0; i <= bytes.length - seq.length; i++) {
    if (seq.every((val, idx) => bytes[i + idx] === val)) return true;
  }
  return false;
}

const BASE_PROFILE: ActiveMarketProfile = {
  tenantId: 'ten-blind',
  editionPreset: 'retail-pos',
  regionPack: 've',
  activeModules: ['core', 'iam', 'pos'],
  vocabulary: {
    partySingular: 'Cliente',
    partyPlural: 'Clientes',
    orderSingular: 'Ticket',
    branchSingular: 'Sucursal',
    spaceSingular: 'Caja',
    caseSingular: 'Reclamo',
  },
  branches: [{ id: 'org-hq', name: 'Caracas HQ', orgPath: '/hq' }],
};

describe('POS Blind Cash Count Engine & Settings Policy (Task 3)', () => {
  it('provides integer denomination presets for USD, VES, COP, MXN, EUR and clean fallback for GBP', () => {
    const usd = getDenominationsForCurrency('USD');
    const usdBills = usd.filter((d) => d.kind === 'bill').map((d) => d.minor);
    const usdCoins = usd.filter((d) => d.kind === 'coin').map((d) => d.minor);
    expect(usdBills).toEqual(expect.arrayContaining([10000, 5000, 2000, 1000, 500, 100]));
    expect(usdCoins).toEqual(expect.arrayContaining([25, 10, 5, 1]));

    const ves = getDenominationsForCurrency('VES');
    expect(ves.some((d) => d.kind === 'bill' && d.label.includes('Bs'))).toBe(true);

    for (const ccy of ['COP', 'MXN', 'EUR', 'GBP']) {
      const list = getDenominationsForCurrency(ccy);
      expect(list.length).toBeGreaterThanOrEqual(6);
      for (const item of list) {
        expect(Number.isSafeInteger(item.minor)).toBe(true);
        expect(item.minor).toBeGreaterThan(0);
      }
    }
    expect(hasSubsequence(new Uint8Array([1, 2, 3]), [1, 2])).toBe(true);
  });

  it('computes exact BigInt denomination totals and skips zero-qty entries in summary', () => {
    const counts = { '10000': 2, '5000': 0, '2000': 8, '25': 10, '1': 5 };
    const totalMinor = computeDenominationsTotalMinor(counts);
    expect(totalMinor).toBe(36255);
    expect(formatDenominationLabel(10000, 'USD', 'en')).toBe('$100');
    expect(formatDenominationLabel(25, 'USD', 'en')).toBe('25¢');
    expect(formatDenominationSummary(counts, 'USD', 'en')).toBe(
      '2x$100 · 8x$20 · 10x25¢ · 5x1¢',
    );
    expect(formatDenominationSummary({ '10000': 0 }, 'USD', 'es')).toBe('');
  });

  it('parses 409 VARIANCE_CONFIRMATION_REQUIRED without leaking expected balances', () => {
    const err409 = new ShacApiError(409, 'VARIANCE_CONFIRMATION_REQUIRED', 'Confirm variance', {
      exceededCurrencies: ['USD', 'VES'],
      requiresReason: true,
      requiresSupervisorPin: true,
    });
    expect(parseVarianceChallengeError(err409)).toEqual({
      exceededCurrencies: ['USD', 'VES'],
      requiresReason: true,
      requiresSupervisorPin: true,
    });

    const err400 = new ShacApiError(400, 'VARIANCE_REASON_REQUIRED', 'Missing reason');
    expect(parseVarianceChallengeError(err400)).toBeNull();
    expect(parseVarianceChallengeError(new Error('network'))).toBeNull();
  });

  it('provides complete ES and EN dictionaries for Screens 4A, 4B, 4C and Settings', () => {
    const en = getPosClosingStrings('en');
    const es = getPosClosingStrings('es');
    expect(en.settings.blindModeLabel).toContain('Blind Mode');
    expect(en.settings.recountGateLabel).toContain('Recount Gate');
    expect(en.settings.toleranceLabel).toContain('Tolerance');
    expect(en.settings.requireReasonLabel).toContain('Require Reason');
    expect(en.settings.requireSupervisorPinLabel).toContain('Require Supervisor PIN');
    expect(en.screen4a.submitBlindBtn.length).toBeGreaterThan(5);
    expect(en.screen4b.recountBtn.length).toBeGreaterThan(5);
    expect(en.screen4c.print80mmBtn.length).toBeGreaterThan(5);
    expect(es.screen4a.blindBadge).not.toBe(en.screen4a.blindBadge);
    expect(es.screen4c.colExpected).toBe('Esperado');
  });

  it('preserves cashClosing policy in buildRegionalSavePayload and renders Settings controls', () => {
    let draft = createRegionalDraft(BASE_PROFILE);
    draft = updateDraftCashClosing(draft, {
      blindMode: true,
      enableRecountGate: true,
      varianceToleranceMinor: 250,
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
    });
    const payload = buildRegionalSavePayload(draft);
    expect(payload.commerceOverride?.cashClosing).toEqual({
      blindMode: true,
      enableRecountGate: true,
      varianceToleranceMinor: 250,
      requireReasonOnVariance: true,
      requireSupervisorPinOnVariance: true,
    });

    const clamped = buildRegionalSavePayload(
      updateDraftCashClosing(draft, { varianceToleranceMinor: -42 }),
    );
    expect(clamped.commerceOverride?.cashClosing?.varianceToleranceMinor).toBe(0);

    const html = renderToStaticMarkup(
      createElement(RegionalCommerceSettingsPanel, {
        profile: BASE_PROFILE,
        branches: BASE_PROFILE.branches ?? [],
        saving: false,
        onSave: () => {},
      }),
    );
    expect(html).toContain('Blind Mode');
    expect(html).toContain('Require Supervisor PIN');
  });
});
