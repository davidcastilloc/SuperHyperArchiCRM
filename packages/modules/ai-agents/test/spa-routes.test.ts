import { describe, expect, it } from 'vitest';
import {
  formatValidStaffRoutesForPrompt,
  resolveStaffSpaPath,
  sanitizeInternalSpaPath,
} from '../src/spa-routes.js';

const TECH_SERVICE_MODULES = ['core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'services', 'portal'];

describe('@shac/mod-ai-agents canonical SPA route registry', () => {
  it('resolves common hallucinated ES/EN aliases to real SPA routes preserving query strings', () => {
    expect(resolveStaffSpaPath('/sales', TECH_SERVICE_MODULES)).toBe('/orders');
    expect(resolveStaffSpaPath('/ventas?period=today', TECH_SERVICE_MODULES)).toBe('/orders?period=today');
    expect(resolveStaffSpaPath('/customers/', TECH_SERVICE_MODULES)).toBe('/parties');
    expect(resolveStaffSpaPath('/inventory', TECH_SERVICE_MODULES)).toBe('/wms');
    expect(resolveStaffSpaPath('/settings', TECH_SERVICE_MODULES)).toBe('/app-store');
    expect(resolveStaffSpaPath('/rma', TECH_SERVICE_MODULES)).toBe('/claims');
    expect(resolveStaffSpaPath('/dashboard', TECH_SERVICE_MODULES)).toBe('/');
  });

  it('accepts exact registered routes and rejects unknown paths', () => {
    expect(resolveStaffSpaPath('/orders', TECH_SERVICE_MODULES)).toBe('/orders');
    expect(resolveStaffSpaPath('/pos', TECH_SERVICE_MODULES)).toBe('/pos');
    expect(resolveStaffSpaPath('/', TECH_SERVICE_MODULES)).toBe('/');
    expect(() => resolveStaffSpaPath('/does-not-exist', TECH_SERVICE_MODULES)).toThrow(/Unknown SPA route/);
  });

  it('enforces activeModules gating while allowing altModuleId (/orders via pos or catalog)', () => {
    expect(resolveStaffSpaPath('/sales', ['core', 'pos'])).toBe('/orders');
    expect(() => resolveStaffSpaPath('/finance', TECH_SERVICE_MODULES)).toThrow(/not enabled/);
  });

  it('keeps sanitizeInternalSpaPath syntax-only and blocks unsafe URL vectors', () => {
    expect(sanitizeInternalSpaPath('/customers/list?tab=vip')).toBe('/customers/list?tab=vip');
    for (const bad of ['https://evil.com', '//evil.com', 'javascript:alert(1)', '/pos/../admin']) {
      expect(() => sanitizeInternalSpaPath(bad)).toThrow();
      expect(() => resolveStaffSpaPath(bad, TECH_SERVICE_MODULES)).toThrow();
    }
  });

  it('formats enabled routes concisely for the Staff Copilot system prompt', () => {
    const promptList = formatValidStaffRoutesForPrompt(TECH_SERVICE_MODULES);
    expect(promptList).toContain('/orders');
    expect(promptList).toContain('/parties');
    expect(promptList).toContain('/pos');
    expect(promptList).not.toContain('/finance');
  });

  it('filters vertical routes by editionPreset as well as activeModules', () => {
    const clinicMods = ['core', 'iam', 'customers', 'catalog', 'spaces', 'cases', 'services', 'finance', 'portal', 'automation'];
    expect(resolveStaffSpaPath('/clinical-ehr', clinicMods, 'clinic-practice')).toBe('/clinical-ehr');
    expect(() => resolveStaffSpaPath('/legal-hub', clinicMods, 'clinic-practice')).toThrow(/preset/);
    expect(() => resolveStaffSpaPath('/spaces', clinicMods, 'clinic-practice')).toThrow(/preset/);
    const clinicPrompt = formatValidStaffRoutesForPrompt(clinicMods, 'clinic-practice');
    expect(clinicPrompt).toContain('/clinical-ehr');
    expect(clinicPrompt).not.toContain('/legal-hub');
    expect(clinicPrompt).not.toContain('/spaces');

    const legalMods = ['core', 'iam', 'customers', 'spaces', 'cases', 'finance', 'portal', 'automation'];
    expect(resolveStaffSpaPath('/legal-hub', legalMods, 'legal-psa')).toBe('/legal-hub');
    expect(() => resolveStaffSpaPath('/clinical-ehr', legalMods, 'legal-psa')).toThrow(/preset/);
    expect(() => resolveStaffSpaPath('/spaces', legalMods, 'legal-psa')).toThrow(/preset/);

    const gateMods = ['core', 'iam', 'customers', 'spaces', 'services', 'physical', 'automation'];
    expect(resolveStaffSpaPath('/physical', gateMods, 'industrial-gate')).toBe('/physical');
    expect(() => resolveStaffSpaPath('/spaces', gateMods, 'industrial-gate')).toThrow(/preset/);

    const omniMods = [...clinicMods, 'pos', 'wms', 'regional', 'leases', 'physical'];
    for (const path of ['/clinical-ehr', '/legal-hub', '/spaces', '/leases', '/physical']) {
      expect(resolveStaffSpaPath(path, omniMods, 'omni-enterprise')).toBe(path);
    }
  });
});
