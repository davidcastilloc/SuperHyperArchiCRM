import type { EditionPresetId } from '@shac/kernel';
import type { PartyRoleOption } from '../views/PartyUpsertForm';

const ROLES_BY_PRESET: Record<EditionPresetId, readonly PartyRoleOption[]> = {
  'retail-pos': ['customer', 'vendor'],
  'distro-wms': ['customer', 'vendor', 'carrier'],
  'tech-service': ['customer', 'vendor'],
  'hospitality-pms': ['guest', 'vendor'],
  'property-condo': ['tenant_resident', 'vendor'],
  'clinic-practice': ['patient', 'vendor'],
  'legal-psa': ['legal_client', 'vendor'],
  'industrial-gate': ['carrier', 'vendor', 'customer'],
  'omni-enterprise': ['customer', 'vendor', 'patient', 'guest', 'tenant_resident', 'legal_client', 'carrier'],
};

const DEALS_PRESETS = new Set<EditionPresetId>([
  'distro-wms',
  'legal-psa',
  'omni-enterprise',
  'tech-service',
  'retail-pos',
]);

const CONFLICTS_PRESETS = new Set<EditionPresetId>(['legal-psa', 'omni-enterprise']);
const TRUST_PRESETS = new Set<EditionPresetId>(['legal-psa', 'omni-enterprise']);

export function getAllowedPartyRoles(preset: EditionPresetId): readonly PartyRoleOption[] {
  return ROLES_BY_PRESET[preset] ?? ROLES_BY_PRESET['omni-enterprise'];
}

export function supportsDealsPanel(preset: EditionPresetId): boolean {
  return DEALS_PRESETS.has(preset);
}

export function supportsConflictsAudit(preset: EditionPresetId): boolean {
  return CONFLICTS_PRESETS.has(preset);
}

export function shouldShowTrustEscrowTab(preset: EditionPresetId): boolean {
  return TRUST_PRESETS.has(preset);
}

export function getDefaultFinanceTab(preset: EditionPresetId): 'trust' | 'ar' | 'coa' {
  return preset === 'legal-psa' || preset === 'omni-enterprise' ? 'trust' : 'ar';
}

export interface AutomationEntityOption {
  readonly value: string;
  readonly label: string;
}

export function getAllowedAutomationEntities(
  preset: EditionPresetId,
  activeModules: readonly string[],
): AutomationEntityOption[] {
  const mods = new Set(activeModules);
  const options: AutomationEntityOption[] = [];

  if (preset === 'industrial-gate') {
    options.push(
      { value: 'gate_access', label: 'gate_access (Acceso Garita)' },
      { value: 'lpr_event', label: 'lpr_event (Evento LPR / Placa)' },
      { value: 'smart_locker', label: 'smart_locker (Casillero Inteligente)' },
    );
    return options;
  }

  if (mods.has('services') && preset !== 'hospitality-pms' && preset !== 'clinic-practice') {
    options.push({ value: 'work_order', label: 'work_order' });
  }
  if (mods.has('pos') || mods.has('catalog')) {
    options.push({ value: 'pos_order', label: 'pos_order' });
  }
  if (mods.has('leases') && (preset === 'property-condo' || preset === 'omni-enterprise')) {
    options.push({ value: 'lease_contract', label: 'lease_contract' });
  }
  if (mods.has('cases') && (preset === 'clinic-practice' || preset === 'omni-enterprise')) {
    options.push({ value: 'clinical_note', label: 'clinical_note' });
  }
  if (mods.has('cases') && (preset === 'legal-psa' || preset === 'omni-enterprise')) {
    options.push({ value: 'legal_matter', label: 'legal_matter' });
  }
  if (mods.has('spaces') && (preset === 'hospitality-pms' || preset === 'omni-enterprise')) {
    options.push({ value: 'room_stay', label: 'room_stay' });
  }
  if (mods.has('physical')) {
    options.push({ value: 'gate_access', label: 'gate_access' });
  }

  return options.length > 0 ? options : [{ value: 'pos_order', label: 'pos_order' }];
}
