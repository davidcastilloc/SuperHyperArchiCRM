import type { ThemeSpec } from './theme-engine';

export type EditableVocabKey =
  | 'partySingular'
  | 'partyPlural'
  | 'orderSingular'
  | 'branchSingular'
  | 'spaceSingular'
  | 'caseSingular';

export type VerticalPovId =
  | 'distro-wms'
  | 'retail-pos'
  | 'tech-service'
  | 'hospitality-pms'
  | 'clinic-practice'
  | 'legal-psa'
  | 'property-condo'
  | 'industrial-gate'
  | 'omni-enterprise';

export const SUPPORTED_A2UI_ROUTES = [
  '/', '/parties', '/catalog', '/orders', '/wms', '/claims', '/physical', '/spaces',
] as const;

export function isSupportedA2uiRoute(pathname: string): boolean {
  return (SUPPORTED_A2UI_ROUTES as readonly string[]).includes(pathname);
}

const DISPLAY_FONT = '"Plus Jakarta Sans", system-ui, sans-serif';
const MONO_FONT = '"JetBrains Mono", monospace';

export interface VerticalPovMeta {
  id: VerticalPovId;
  label: string;
  tagline: string;
  theme: ThemeSpec;
  vocabulary: Partial<Record<EditableVocabKey, string>>;
}

export const VERTICAL_POV_ORDER: readonly VerticalPovId[] = [
  'distro-wms',
  'retail-pos',
  'tech-service',
  'hospitality-pms',
  'clinic-practice',
  'legal-psa',
  'property-condo',
  'industrial-gate',
  'omni-enterprise',
];

export const VERTICAL_POV_META: Record<VerticalPovId, VerticalPovMeta> = {
  'distro-wms': {
    id: 'distro-wms',
    label: 'Distribución & WMS',
    tagline: 'Logística B2B · CEDI, lotes FEFO y despacho mayorista',
    theme: {
      bg: '#F4F6F8', surface: '#FFFFFF', surfaceElevated: '#EAEFF4', border: '#D4DCE5',
      text: '#0F172A', textMuted: '#475569', accent: '#0F4C81', accentFg: '#FFFFFF',
      radius: '0.375rem', density: 'compact', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Mayorista', partyPlural: 'Mayoristas', orderSingular: 'Pedido B2B', branchSingular: 'CEDI' },
  },
  'retail-pos': {
    id: 'retail-pos',
    label: 'Retail POS Táctil',
    tagline: 'Piso de venta · Caja rápida, SKUs y fidelización',
    theme: {
      bg: '#121214', surface: '#1A1A1E', surfaceElevated: '#242429', border: '#2E2E35',
      text: '#FAF8F5', textMuted: '#A1A1AA', accent: '#EA8C2E', accentFg: '#121214',
      radius: '0.75rem', density: 'touch', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Comprador', partyPlural: 'Compradores', orderSingular: 'Ticket POS', branchSingular: 'Tienda' },
  },
  'tech-service': {
    id: 'tech-service',
    label: 'Taller & Servicio Técnico',
    tagline: 'Diagnóstico RMA · Órdenes de taller, series y garantías',
    theme: {
      bg: '#F5F7FA', surface: '#FFFFFF', surfaceElevated: '#EBF0F7', border: '#D5DEE9',
      text: '#111827', textMuted: '#4B5563', accent: '#2563EB', accentFg: '#FFFFFF',
      radius: '0.375rem', density: 'compact', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Orden Técnica', branchSingular: 'Taller' },
  },
  'hospitality-pms': {
    id: 'hospitality-pms',
    label: 'Hospitality PMS & KDS',
    tagline: 'Alojamiento & sala · Recepción, folios y comandas',
    theme: {
      bg: '#FAF7F2', surface: '#FFFFFF', surfaceElevated: '#F3EDE2', border: '#E4DACB',
      text: '#1C1917', textMuted: '#57534E', accent: '#B45309', accentFg: '#FFFFFF',
      radius: '0.625rem', density: 'airy', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Huésped', partyPlural: 'Huéspedes', orderSingular: 'Folio', spaceSingular: 'Habitación' },
  },
  'clinic-practice': {
    id: 'clinic-practice',
    label: 'Clínica & Consultorio',
    tagline: 'Atención asistencial · Pacientes, triaje y agenda médica',
    theme: {
      bg: '#F6FAF9', surface: '#FFFFFF', surfaceElevated: '#EBF4F2', border: '#D3E5E2',
      text: '#0F1F1D', textMuted: '#47635F', accent: '#0D6E6E', accentFg: '#FFFFFF',
      radius: '0.5rem', density: 'compact', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Paciente', partyPlural: 'Pacientes', orderSingular: 'Consulta', caseSingular: 'Historia' },
  },
  'legal-psa': {
    id: 'legal-psa',
    label: 'Firma Legal & PSA',
    tagline: 'Práctica jurídica · Conflictos, expedientes y trust IOLTA',
    theme: {
      bg: '#FBFBF8', surface: '#FFFFFF', surfaceElevated: '#F2F2EC', border: '#DDDCD2',
      text: '#1E293B', textMuted: '#526071', accent: '#1E293B', accentFg: '#FFFFFF',
      radius: '0.25rem', density: 'airy', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Cliente Legal', partyPlural: 'Clientes Legales', orderSingular: 'Actuación', caseSingular: 'Expediente' },
  },
  'property-condo': {
    id: 'property-condo',
    label: 'Condominio & Bienes Raíces',
    tagline: 'Administración predial · Residentes, alícuotas y tickets',
    theme: {
      bg: '#F5F6F4', surface: '#FFFFFF', surfaceElevated: '#EAECE8', border: '#D5DAD2',
      text: '#1A211D', textMuted: '#4E5B53', accent: '#2F6F4E', accentFg: '#FFFFFF',
      radius: '0.5rem', density: 'compact', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Residente', partyPlural: 'Residentes', orderSingular: 'Cuota HOA', spaceSingular: 'Unidad' },
  },
  'industrial-gate': {
    id: 'industrial-gate',
    label: 'Garita Industrial & Flota',
    tagline: 'Control perimetral · Transportistas, accesos y bitácora',
    theme: {
      bg: '#0C0E10', surface: '#14181C', surfaceElevated: '#1C2228', border: '#273038',
      text: '#F1F5F9', textMuted: '#94A3B8', accent: '#10B981', accentFg: '#052E16',
      radius: '0.25rem', density: 'touch', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Transportista', partyPlural: 'Transportistas', orderSingular: 'Pase Garita', branchSingular: 'Garita' },
  },
  'omni-enterprise': {
    id: 'omni-enterprise',
    label: 'Omni Enterprise',
    tagline: 'Consola ejecutiva unificada · Todos los dominios activos',
    theme: {
      bg: '#F8F9FA', surface: '#FFFFFF', surfaceElevated: '#F1F3F5', border: '#E4E4E7',
      text: '#18181B', textMuted: '#52525B', accent: '#18181B', accentFg: '#FAFAFA',
      radius: '0.5rem', density: 'compact', fontDisplay: DISPLAY_FONT, fontMono: MONO_FONT,
    },
    vocabulary: { partySingular: 'Cuenta', partyPlural: 'Cuentas', orderSingular: 'Orden', branchSingular: 'Sucursal' },
  },
};

export function resolveVerticalPovId(presetId: string, override: VerticalPovId | null): VerticalPovId {
  if (override && override in VERTICAL_POV_META) return override;
  if (presetId in VERTICAL_POV_META) return presetId as VerticalPovId;
  return 'omni-enterprise';
}

export function filterNavItemsForProfile<T extends { moduleId?: string; allowedPresets?: readonly string[] }>(
  items: readonly T[],
  activeModules: readonly string[],
  presetId: string,
): T[] {
  return items.filter((item) => {
    if (item.moduleId && !activeModules.includes(item.moduleId)) return false;
    if (item.allowedPresets && !item.allowedPresets.includes(presetId)) return false;
    return true;
  });
}
