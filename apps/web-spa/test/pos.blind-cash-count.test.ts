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
import { PosBlindDenominationGrid } from '../src/views/PosBlindDenominationGrid';
import { PosVarianceGateCard } from '../src/views/PosVarianceGateCard';
import { RegionalCommerceSettingsPanel } from '../src/views/RegionalCommerceSettingsPanel';
import {
  buildCloseShiftRequestBody,
  mapCloseShiftResponseToZReport,
  resolveCloseShiftError,
} from '../src/lib/posCheckoutHelpers';

function collectElements(node: unknown, predicate: (el: { type: unknown; props: Record<string, unknown> }) => boolean): Array<{ type: unknown; props: Record<string, unknown> }> {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap((child) => collectElements(child, predicate));
  const el = node as { type?: unknown; props?: Record<string, unknown> };
  if (typeof el.type === 'function' && el.props) return collectElements((el.type as (p: unknown) => unknown)(el.props), predicate);
  const matches = el.props && predicate({ type: el.type, props: el.props }) ? [{ type: el.type, props: el.props }] : [];
  return el.props?.children !== undefined ? [...matches, ...collectElements(el.props.children, predicate)] : matches;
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

    const err401Challenge = new ShacApiError(401, 'SUPERVISOR_PIN_REQUIRED', 'PIN required', { exceededCurrencies: ['USD'] });
    expect(parseVarianceChallengeError(err401Challenge)).toEqual({
      exceededCurrencies: ['USD'],
      requiresReason: false,
      requiresSupervisorPin: true,
    });
    const err400Reason = new ShacApiError(400, 'VARIANCE_REASON_REQUIRED', 'Missing reason', { exceededCurrencies: ['VES'] });
    expect(parseVarianceChallengeError(err400Reason)).toEqual({
      exceededCurrencies: ['VES'],
      requiresReason: true,
      requiresSupervisorPin: false,
    });
    expect(parseVarianceChallengeError(new ShacApiError(401, 'INVALID_SUPERVISOR_PIN', 'Bad PIN'))).toBeNull();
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

describe('POS Blind Cash Counter & Variance Gate (Task 4)', () => {
  it('renders US PosBlindDenominationGrid with Bills/Coins, zero VE copy, active ring, and callbacks', () => {
    const strings = getPosClosingStrings('en').screen4a;
    const selected: string[] = [];
    const deltas: Array<[string, number]> = [];
    const props = {
      currency: 'USD',
      locale: 'en' as const,
      counts: { '10000': 2, '2000': 3, '25': 10, '10': 10, '5': 4, '1': 5 },
      selectedDenomKey: '2000',
      onSelectDenom: (key: string) => selected.push(key),
      onDeltaDenom: (key: string, delta: number) => deltas.push([key, delta]),
      strings,
    };

    const html = renderToStaticMarkup(createElement(PosBlindDenominationGrid, props));
    expect(html).toContain('BILLS (USD)');
    expect(html).toContain('COINS');
    expect(html).toContain('$100');
    expect(html).toContain('$1');
    expect(html).toContain('25¢ Quarters');
    expect(html).toContain('10¢ Dimes');
    expect(html).toContain('5¢ Nickels');
    expect(html).toContain('1¢ Pennies');
    expect(html).toContain('border-primary bg-primary/5');
    expect(html).toContain('tabular-nums');
    expect(html).not.toMatch(/VES|BCV|SENIAT/);

    const tree = PosBlindDenominationGrid(props);
    const selectBtns = collectElements(tree, (el) => el.type === 'button' && typeof el.props['data-denom-select'] === 'string');
    const hundredBtn = selectBtns.find((b) => b.props['data-denom-select'] === '10000');
    (hundredBtn?.props.onClick as (() => void) | undefined)?.();
    expect(selected).toEqual(['10000']);

    const deltaBtns = collectElements(tree, (el) => el.type === 'button' && typeof el.props['data-denom-delta'] === 'string');
    const plusQuarter = deltaBtns.find((b) => b.props['data-denom-delta'] === '25:+1');
    const minusQuarter = deltaBtns.find((b) => b.props['data-denom-delta'] === '25:-1');
    (plusQuarter?.props.onClick as ((e: { stopPropagation: () => void }) => void) | undefined)?.({ stopPropagation: () => {} });
    (minusQuarter?.props.onClick as ((e: { stopPropagation: () => void }) => void) | undefined)?.({ stopPropagation: () => {} });
    expect(deltas).toEqual([['25', 1], ['25', -1]]);
  });

  it('renders VE PosBlindDenominationGrid with − / count / + steppers and tabular-nums subtotal', () => {
    const html = renderToStaticMarkup(createElement(PosBlindDenominationGrid, {
      currency: 'VES',
      locale: 'es',
      counts: { '50000': 2, '10000': 5 },
      selectedDenomKey: '50000',
      onSelectDenom: () => {},
      onDeltaDenom: () => {},
      strings: getPosClosingStrings('es').screen4a,
    }));
    expect(html).toContain('Bs 500');
    expect(html).toContain('−');
    expect(html).toContain('+');
    expect(html).toContain('VES 1000.00');
    expect(html).toContain('VES 500.00');
    expect(html).toContain('tabular-nums');
  });

  it('renders PosVarianceGateCard without expected balance leaks and wires recount/confirm + alert', () => {
    const en = getPosClosingStrings('en').screen4b;
    let recounted = 0;
    let confirmed = 0;
    const baseProps = {
      challenge: { exceededCurrencies: ['USD', 'VES'], requiresReason: true, requiresSupervisorPin: true },
      reason: 'Paid courier from drawer',
      onChangeReason: () => {},
      supervisorPin: '1234',
      onChangeSupervisorPin: () => {},
      onRecount: () => { recounted += 1; },
      onConfirm: () => { confirmed += 1; },
      submitting: false,
      error: 'Invalid supervisor PIN',
      strings: en,
      locale: 'en' as const,
    };

    const html = renderToStaticMarkup(createElement(PosVarianceGateCard, baseProps));
    expect(html).toContain('bg-status-warning-bg');
    expect(html).toContain('USD');
    expect(html).toContain('VES');
    expect(html).toContain('required');
    expect(html).toContain('type="password"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('maxLength="6"');
    expect(html).toContain('Recount Drawer');
    expect(html).toContain('Confirm &amp; Lock Z-Report');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Invalid supervisor PIN');
    expect(html).not.toMatch(/expected:\s*\$?\d+|discrepancy:\s*[+-]?\$?\d+/i);

    const tree = PosVarianceGateCard(baseProps);
    const buttons = collectElements(tree, (el) => el.type === 'button');
    (buttons[0]?.props.onClick as (() => void) | undefined)?.();
    (buttons[1]?.props.onClick as (() => void) | undefined)?.();
    expect(recounted).toBe(1);
    expect(confirmed).toBe(1);
    const tree6 = PosVarianceGateCard({ ...baseProps, supervisorPin: '654321' });
    const btn6 = collectElements(tree6, (el) => el.type === 'button')[1];
    expect(btn6?.props.disabled).toBe(false);
    const tree5 = PosVarianceGateCard({ ...baseProps, supervisorPin: '12345' });
    const btn5 = collectElements(tree5, (el) => el.type === 'button')[1];
    expect(btn5?.props.disabled).toBe(true);
  });

  it('builds CloseShiftPayload cleanly, maps 409 challenge without leaks, and maps Z-report response', () => {
    const body = buildCloseShiftRequestBody('shift-1', {
      counted: { USD: 41275 },
      confirmVariance: true,
      observations: 'Courier tip',
      supervisorPin: '1234',
      denominationCounts: { USD: { '10000': 4, '25': 51 } },
      recountAttempts: 1,
    });
    expect(body.shiftId).toBe('shift-1');
    expect(body.actualCountedBalancesMinor).toEqual({ USD: 41275 });
    expect(body.confirmVariance).toBe(true);
    expect(body.observations).toBe('Courier tip');
    expect(body.supervisorPin).toBe('1234');
    expect(body.denominationCounts).toEqual({ USD: { '10000': 4, '25': 51 } });
    expect(body.recountAttempts).toBe(1);

    const err409 = new ShacApiError(409, 'VARIANCE_CONFIRMATION_REQUIRED', 'Confirm variance', {
      exceededCurrencies: ['USD'],
      requiresReason: true,
      requiresSupervisorPin: false,
    });
    const resolved = resolveCloseShiftError(err409);
    expect(resolved.varianceChallenge).toEqual({
      exceededCurrencies: ['USD'],
      requiresReason: true,
      requiresSupervisorPin: false,
    });
    expect(resolved.closeError).toBeNull();

    const zReport = mapCloseShiftResponseToZReport({
      shiftId: 'shift-1', registerId: 'REG-US-01', cashierName: 'Alex Rivera',
      openedAt: 1000, closedAt: 2000, shiftDurationSec: 1000, totalTickets: 12,
      initialBalancesMinor: { USD: 10000 }, salesByCurrencyMinor: { USD: 31500 },
      salesByMethodMinor: { USD_CASH: 31500 }, expensesByCurrencyMinor: { USD: 0 },
      expectedBalancesMinor: { USD: 41500 }, actualCountedBalancesMinor: { USD: 41275 },
      discrepancyBalancesMinor: { USD: -225 }, auditStatus: 'approved_variance',
      auditedByUserId: 'usr-sup', auditedByName: 'Manager Pat', observations: 'Courier tip',
      denominationCounts: { USD: { '10000': 4, '25': 51 } }, plainTextReport: 'Z-REPORT',
    }, 'REG-FALLBACK');
    expect(zReport.registerId).toBe('REG-US-01');
    expect(zReport.totalTickets).toBe(12);
    expect(zReport.auditStatus).toBe('approved_variance');
    expect(zReport.auditedByName).toBe('Manager Pat');
    expect(zReport.discrepancyBalancesMinor).toEqual({ USD: -225 });
  });
});
