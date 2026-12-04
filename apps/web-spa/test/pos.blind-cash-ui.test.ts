import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getDefaultRegionalCommerceConfig } from '@shac/kernel';
import * as shacUi from '@shac/ui';
import { describe, expect, it, vi } from 'vitest';
import { SOP_CHEAT_SHEETS } from '../src/lib/demoScenarios';
import { clearAuthSession, getAuthSession, setAuthSession } from '../src/lib/authSession';
import { createRpcClient } from '../src/lib/rpc';
import { MarketProfileProvider, type ActiveMarketProfile } from '../src/lib/marketProfile';
import { getPosClosingStrings } from '../src/lib/posLocaleClosing';
import type { ZReportSummary } from '../src/lib/posCheckoutHelpers';
import {
  applyDenominationDelta,
  applyDenominationValue,
  buildBlindClosePayload,
  computeDeclaredTotalsByCurrency,
  PosCashClosingModal,
  resolveClosingActiveTab,
  shouldResetClosingState,
} from '../src/views/PosCashClosingModal';
import { PosVarianceGateCard } from '../src/views/PosVarianceGateCard';
import { buildZReportEscPosBytes, PosZReportView } from '../src/views/PosZReportView';

const noop = () => {};

const veProfile: ActiveMarketProfile = {
  tenantId: 'ten-ve', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
  vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Ticket', branchSingular: 'Tienda', spaceSingular: 'Caja', caseSingular: 'Reclamo' },
  regionPack: 've',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD', 'VES'], rateSource: 'bcv', enforceAccountCurrencyMatch: true },
  commerce: getDefaultRegionalCommerceConfig('ve'),
};

const usProfile: ActiveMarketProfile = {
  tenantId: 'ten-us', editionPreset: 'retail-pos', activeModules: ['core', 'iam', 'customers', 'catalog', 'pos', 'wms'],
  vocabulary: { partySingular: 'Customer', partyPlural: 'Customers', orderSingular: 'Sales Ticket', branchSingular: 'Store', spaceSingular: 'Register', caseSingular: 'Claim' },
  regionPack: 'us',
  currency: { baseCurrency: 'USD', operatingCurrencies: ['USD'], rateSource: 'manual', enforceAccountCurrencyMatch: false },
  commerce: getDefaultRegionalCommerceConfig('us'),
};

describe('Task 5: 4A Blind Denomination Modal, 4B Variance Gate & 4C Z-Report 80mm ESC/POS', () => {
  it('renders VE 4A dual-currency blind modal with USD/VES + Lump-Sum tabs, keypad, zero expected balances, and live integer totals', () => {
    const html = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: veProfile,
        children: createElement(PosCashClosingModal, {
          open: true,
          onClose: noop,
          registerId: 'CAJA-01',
          cashierName: 'María Castillo',
          onConfirmClose: noop,
          submitting: false,
          initialDenomCounts: { USD: { '10000': 2, '2000': 8 }, VES: { '50000': 4 } },
        }),
      }),
    );

    expect(html).toContain('role="tab"');
    expect(html).toContain('USD');
    expect(html).toContain('VES');
    expect(html).toContain('Monto Directo');
    expect(html).toContain('data-testid="blind-denomination-grid"');
    expect(html).toContain('data-slot="pos-virtual-keypad"');
    expect(html).toContain('Modo Ciego · Esperado Oculto');
    expect(html).toContain('TOTAL DECLARADO (CIEGO)');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('USD 360.00');
    expect(html).not.toMatch(/Esperado:|Expected:|Fondo:|Opening:/i);

    const stepped = applyDenominationDelta({ USD: { '10000': 2 } }, 'USD', '2000', 3);
    const totals = computeDeclaredTotalsByCurrency(stepped, ['USD', 'VES']);
    expect(totals).toEqual({ USD: 26000, VES: 0 });

    const updatedHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: veProfile,
        children: createElement(PosCashClosingModal, {
          open: true,
          onClose: noop,
          registerId: 'CAJA-01',
          cashierName: 'María Castillo',
          onConfirmClose: noop,
          submitting: false,
          initialDenomCounts: stepped,
        }),
      }),
    );
    expect(updatedHtml).toContain('USD 260.00');

    const gatedPayload = buildBlindClosePayload({
      countsByCurrency: stepped,
      currencies: ['USD', 'VES'],
      observations: 'Turno OK',
      policy: veProfile.commerce!.cashClosing!,
      recountAttempts: 0,
      confirmVarianceOverride: false,
    });
    expect(gatedPayload.counted).toEqual({ USD: 26000, VES: 0 });
    expect(gatedPayload.confirmVariance).toBe(false);
    expect(gatedPayload.denominationCounts).toEqual({ USD: { '10000': 2, '2000': 3 } });
  });

  it('renders US 4B single-currency modal with Bills/Coins, Direct Lump-Sum tab, zero VE copy, PosVarianceGateCard & partial PIN guard', () => {
    const html = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: usProfile,
        children: createElement(PosCashClosingModal, {
          open: true,
          onClose: noop,
          registerId: 'REG-US-01',
          cashierName: 'Alex Rivera',
          onConfirmClose: noop,
          submitting: false,
          varianceChallenge: {
            exceededCurrencies: ['USD'],
            requiresReason: true,
            requiresSupervisorPin: false,
          },
        }),
      }),
    );

    expect(html).toContain('BILLS (USD)');
    expect(html).toContain('COINS');
    expect(html).toContain('Direct Lump-Sum');
    expect(html).toContain('bg-status-warning-bg');
    expect(html).toContain('Recount Drawer');
    expect(html).toContain('Confirm &amp; Lock Z-Report');
    expect(html).not.toMatch(/VES|BCV|SENIAT/);
    expect(html).not.toMatch(/Expected:\s*\$?\d+|Discrepancy:/i);

    const enGate = getPosClosingStrings('en').screen4b;
    const partialPinHtml = renderToStaticMarkup(
      createElement(PosVarianceGateCard, {
        challenge: { exceededCurrencies: ['USD'], requiresReason: true, requiresSupervisorPin: false },
        reason: 'Paid courier $2.50',
        onChangeReason: noop,
        supervisorPin: '12',
        onChangeSupervisorPin: noop,
        onRecount: noop,
        onConfirm: noop,
        submitting: false,
        strings: enGate,
        locale: 'en',
      }),
    );
    expect(partialPinHtml).toMatch(/disabled=""[^>]*>Confirm &amp; Lock Z-Report/);

    const emptyOptionalPinHtml = renderToStaticMarkup(
      createElement(PosVarianceGateCard, {
        challenge: { exceededCurrencies: ['USD'], requiresReason: true, requiresSupervisorPin: false },
        reason: 'Paid courier $2.50',
        onChangeReason: noop,
        supervisorPin: '',
        onChangeSupervisorPin: noop,
        onRecount: noop,
        onConfirm: noop,
        submitting: false,
        strings: enGate,
        locale: 'en',
      }),
    );
    expect(emptyOptionalPinHtml).not.toMatch(/disabled=""[^>]*>Confirm &amp; Lock Z-Report/);
  });

  it('renders 4C PosZReportView inside PosCashClosingModal with KPIs, activeCurrencies table, 2x2 methods, denoms, 80mm preview & ESC/POS .bin', () => {
    const report: ZReportSummary = {
      shiftId: 'sh-42',
      registerId: 'CAJA-01',
      cashierName: 'María Castillo',
      shiftDurationSec: 29640, // 08h 14m
      totalTickets: 42,
      initialBalancesMinor: { USD: 10000, VES: 200000, EUR: 5000 },
      salesByCurrencyMinor: { USD: 32000, VES: 984000, EUR: 0 },
      expensesByCurrencyMinor: { USD: 0, VES: 0, EUR: 0 },
      expectedBalancesMinor: { USD: 42000, VES: 1184000, EUR: 5000 },
      actualCountedBalancesMinor: { USD: 41750, VES: 1184000, EUR: 5000 },
      discrepancyBalancesMinor: { USD: -250, VES: 0, EUR: 0 },
      salesByMethodMinor: {
        USD_CASH: 32000,
        PUNTO_VES: 41050,
        PAGO_MOVIL: 984000,
        ZELLE: 14500,
      },
      denominationCounts: {
        USD: { '10000': 2, '5000': 5, '2000': 1, '1000': 1, '500': 1 },
      },
      observations: 'Pago mensajero',
      auditStatus: 'approved_variance',
      auditedByName: 'Supervisor Ana',
      plainTextReport: 'REPORTE Z #Z-2026-0412\nCAJA-01\nDiferencia: -USD 2.50',
    };

    const html = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: veProfile,
        children: createElement(PosCashClosingModal, {
          open: true,
          onClose: noop,
          registerId: 'CAJA-01',
          cashierName: 'María Castillo',
          onConfirmClose: noop,
          submitting: false,
          lastClosedReport: report,
        }),
      }),
    );

    expect(html).toContain('Tickets: 42');
    expect(html).toContain('08h 14m');
    expect(html).toContain('Descuadre Aprobado');
    expect(html).toContain('Fondo');
    expect(html).toContain('Ventas');
    expect(html).toContain('Gastos');
    expect(html).toContain('Esperado');
    expect(html).toContain('Contado');
    expect(html).toContain('Diferencia');
    expect(html).toContain('USD');
    expect(html).toContain('VES');
    expect(html).not.toContain('EUR');
    expect(html).toContain('USD 320.00');
    expect(html).toContain('VES 9840.00');
    expect(html).toContain('Resumen de Denominaciones Contadas');
    expect(html).toContain('2x$100');
    expect(html).toContain('Pago mensajero');
    expect(html).toContain('Supervisor Ana');
    expect(html).toContain('border-dashed');
    expect(html).toContain('Imprimir 80mm');
    expect(html).toContain('USB/Serial');
    expect(html).toContain('.bin');
    expect(html).toContain('Cerrar');

    const balancedHtml = renderToStaticMarkup(
      createElement(MarketProfileProvider, {
        profile: usProfile,
        children: createElement(PosZReportView, {
          report: { ...report, discrepancyBalancesMinor: { USD: 0 }, auditStatus: 'balanced', auditedByName: null },
          activeCurrencies: ['USD'],
          locale: 'en',
          isDualCurrency: false,
          onClose: noop,
        }),
      }),
    );
    expect(balancedHtml).toContain('Balanced ✓');

    const encSpy = vi.spyOn(shacUi, 'encodeEscPosPlainText');
    const bytes = buildZReportEscPosBytes(report, true, 'es');
    expect(encSpy).toHaveBeenCalledWith(expect.objectContaining({ title: 'REPORTE Z · CAJA-01', plainText: report.plainTextReport, kickCashDrawer: true }));
    buildZReportEscPosBytes(report, false, 'en');
    expect(encSpy).toHaveBeenCalledWith(expect.objectContaining({ title: 'Z-REPORT · CAJA-01', kickCashDrawer: false }));
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    encSpy.mockRestore();
  });

  it('parses keypad integer counts ignoring dots, guards effectiveTab across branches, and resets only on true->false close', () => {
    expect(applyDenominationValue({}, 'USD', '10000', '12.')).toEqual({ USD: { '10000': 12 } });
    expect(applyDenominationValue({ USD: { '10000': 5 } }, 'USD', '10000', '')).toEqual({ USD: { '10000': 0 } });
    expect(resolveClosingActiveTab('VES', ['USD'], 'USD')).toBe('USD');
    expect(resolveClosingActiveTab('__lump_sum__', ['USD'], 'USD')).toBe('__lump_sum__');
    expect(shouldResetClosingState(true, false)).toBe(true);
    expect(shouldResetClosingState(false, true)).toBe(false);
  });

  it('documents Blind Cash Count 4A, Variance Gate 4B & Z-Report 80mm ESC/POS 4C in SOP_CHEAT_SHEETS', () => {
    const sopPos = SOP_CHEAT_SHEETS.find((s) => s.id === 'sop-pos');
    const sopRegional = SOP_CHEAT_SHEETS.find((s) => s.id === 'sop-regional');
    const combined = `${sopPos?.title} ${sopPos?.checklist.join(' ')} ${sopRegional?.title} ${sopRegional?.checklist.join(' ')}`;
    expect(combined).toMatch(/Arqueo Ciego|Blind/i);
    expect(combined).toMatch(/Supervisor|PIN/i);
    expect(combined).toMatch(/Reporte Z.*80mm|ESC\/POS/i);
  });

  it('preserves auth session on 401 INVALID_SUPERVISOR_PIN and clears it on 401 UNAUTHORIZED', async () => {
    const sampleSession = {
      token: 'tok-test',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      actor: { id: 'usr_1', fullName: 'Cashier', type: 'staff' as const, tenantId: 't1', orgId: 'o1', orgPath: '/o1', branchName: 'Main', perms: ['pos.*'] },
    };
    setAuthSession(sampleSession);
    const pinRpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: async () => new Response(JSON.stringify({ error: { code: 'INVALID_SUPERVISOR_PIN' } }), { status: 401 }),
    });
    await pinRpc.api.pos.shifts.close.$post({ json: { clientMutationId: '11111111-1111-4111-8111-111111111111', actualCountedBalancesMinor: { USD: 0 } } });
    expect(getAuthSession()?.token).toBe('tok-test');

    const expRpc = createRpcClient('https://edge.shac.local', {
      fetchImpl: async () => new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 }),
    });
    await expRpc.api.pos.shifts.close.$post({ json: { clientMutationId: '22222222-2222-4222-8222-222222222222', actualCountedBalancesMinor: { USD: 0 } } });
    expect(getAuthSession()).toBeNull();
    clearAuthSession();
  });
});
