import { createElement, type ComponentType } from 'react';
import type { EditionPresetId, TenantMarketProfile } from '@shac/kernel';
import type { BranchOption, ShacNavItem } from '@shac/ui';
import { localizeVocabulary } from './lib/humanLabels';
import type { UiLocale } from './lib/posLocale';
import {
  BedDouble, Blocks, BookOpenCheck, Bot, Building2, ClipboardCheck, ClipboardList,
  Columns3, Database, FileSignature, FileSpreadsheet, FileText, FolderKanban,
  FolderTree, GitBranch, History, Landmark, LayoutDashboard, Leaf,
  MapPin, Package, Percent, Plug, QrCode, ReceiptText, Scale, ScanBarcode, ShieldCheck,
  Sparkles, Stethoscope, Truck, UserCheck, Users, Warehouse, Wrench,
} from 'lucide-react';

function navIcon(Icon: ComponentType<{ className?: string }>) {
  return createElement(Icon, { className: 'size-4' });
}

export const DEFAULT_PROFILE: Pick<
  TenantMarketProfile,
  'tenantId' | 'editionPreset' | 'activeModules' | 'vocabulary' | 'regionPack'
> = {
  tenantId: 'tenant-demo',
  editionPreset: 'omni-enterprise',
  regionPack: 've',
  activeModules: [
    'core', 'iam', 'customers', 'catalog', 'pos', 'wms', 'spaces',
    'leases', 'services', 'cases', 'finance', 'portal', 'automation', 'physical',
  ],
  vocabulary: {
    partySingular: 'Cliente', partyPlural: 'Clientes', orderSingular: 'Pedido',
    branchSingular: 'Sucursal', spaceSingular: 'Espacio', caseSingular: 'Expediente',
  },
};

export const DEFAULT_BRANCHES: BranchOption[] = [
  { id: 'branch-hq', name: 'Casa Matriz', orgPath: '/hq' },
];

type NavProfileInput = Pick<TenantMarketProfile, 'editionPreset' | 'activeModules' | 'vocabulary'>;

function resolveClaimsLabel(preset: EditionPresetId, defaultLabel: string, en: boolean): string {
  if (preset === 'property-condo') return en ? 'Maintenance Tickets' : 'Tickets Mantenimiento';
  if (preset === 'retail-pos') return en ? 'Returns & Credit Notes' : 'Devoluciones & NC';
  return defaultLabel;
}

/** Builds 5 collapsible role workstations filtered strictly by activeModules and allowedPresets (6–13 items/vertical). */
export function buildNavItems(profile: NavProfileInput, locale: UiLocale = 'es'): ShacNavItem[] {
  const voc = localizeVocabulary(profile.vocabulary, locale);
  const en = locale === 'en';
  const G_OPS = en ? 'MAIN OPERATIONS' : 'OPERACIÓN PRINCIPAL';
  const G_CRM = en ? 'DIRECTORY & SALES' : 'DIRECTORIO & COMERCIAL';
  const G_CAT = en ? 'CATALOG & LOGISTICS' : 'CATÁLOGO & LOGÍSTICA';
  const G_FIN = en ? 'FINANCE & TEAM' : 'FINANZAS & EQUIPO';
  const G_PLT = en ? 'PLATFORM' : 'PLATAFORMA';
  return [
    { id: 'home', label: 'Dashboard', href: '/', group: 'GENERAL', icon: navIcon(LayoutDashboard) },

    {
      id: 'pos', label: `POS · ${voc.orderSingular}`, href: '/pos', group: G_OPS, moduleId: 'pos',
      allowedPresets: ['retail-pos', 'tech-service', 'hospitality-pms', 'omni-enterprise'], shortcut: 'F2', icon: navIcon(ReceiptText),
    },
    {
      id: 'orders', label: voc.orderSingular, href: '/orders', group: G_OPS, moduleId: 'catalog',
      allowedPresets: ['retail-pos', 'distro-wms', 'tech-service', 'omni-enterprise'], icon: navIcon(FileSpreadsheet),
    },
    {
      id: 'kiosk', label: 'SmartCheck 10s', href: '/kiosk/price-check', group: G_OPS, moduleId: 'pos',
      allowedPresets: ['retail-pos', 'omni-enterprise'], shortcut: 'F4', icon: navIcon(ScanBarcode),
    },
    {
      id: 'spaces', label: en ? 'PMS Rack & Bookings' : 'Rack PMS & Reservas', href: '/spaces', group: G_OPS, moduleId: 'spaces',
      allowedPresets: ['hospitality-pms', 'omni-enterprise'], icon: navIcon(BedDouble),
    },
    {
      id: 'housekeeping', label: 'Housekeeping', href: '/spaces?tab=housekeeping', group: G_OPS, moduleId: 'spaces',
      allowedPresets: ['hospitality-pms'], icon: navIcon(ClipboardCheck),
    },
    {
      id: 'leases', label: en ? 'HOA & Leases' : 'Condominio & Leases', href: '/leases', group: G_OPS, moduleId: 'leases',
      allowedPresets: ['property-condo', 'omni-enterprise'], icon: navIcon(FileSignature),
    },
    {
      id: 'clinical-ehr', label: en ? 'Clinical EHR & AI Scribe' : 'Clínica EHR & AI Scribe', href: '/clinical-ehr', group: G_OPS, moduleId: 'cases',
      allowedPresets: ['clinic-practice', 'omni-enterprise'], icon: navIcon(Stethoscope),
    },
    {
      id: 'legal-hub', label: en ? 'Legal, Dockets & IOLTA' : 'Legal, Dockets & IOLTA', href: '/legal-hub', group: G_OPS, moduleId: 'cases',
      allowedPresets: ['legal-psa', 'omni-enterprise'], icon: navIcon(Scale),
    },
    {
      id: 'physical', label: en ? 'Helios IoT · Gate & LPR' : 'Helios IoT · Garita & LPR', href: '/physical', group: G_OPS, moduleId: 'physical',
      allowedPresets: ['industrial-gate', 'hospitality-pms', 'property-condo', 'omni-enterprise'], icon: navIcon(QrCode),
    },
    {
      id: 'claims', label: resolveClaimsLabel(profile.editionPreset, voc.caseSingular, en), href: '/claims', group: G_OPS, moduleId: 'services',
      allowedPresets: ['retail-pos', 'distro-wms', 'tech-service', 'property-condo', 'legal-psa', 'omni-enterprise'],
      icon: navIcon(Wrench),
    },

    { id: 'parties', label: voc.partyPlural, href: '/parties', group: G_CRM, moduleId: 'customers', icon: navIcon(Building2) },
    {
      id: 'deals', label: en ? 'Deals Pipeline' : 'Oportunidades Deals', href: '/deals', group: G_CRM, moduleId: 'customers',
      allowedPresets: ['distro-wms', 'legal-psa', 'omni-enterprise'], icon: navIcon(Columns3),
    },
    {
      id: 'tasks', label: en ? 'Schedule & Tasks' : 'Agenda & Tareas', href: '/tasks', group: G_CRM, moduleId: 'customers',
      allowedPresets: ['tech-service', 'hospitality-pms', 'property-condo', 'clinic-practice', 'legal-psa', 'omni-enterprise'], icon: navIcon(ClipboardCheck),
    },
    {
      id: 'quotes', label: en ? 'Quotes & PDF' : 'Cotizaciones & PDF', href: '/quotes', group: G_CRM, moduleId: 'catalog',
      allowedPresets: ['distro-wms', 'tech-service', 'omni-enterprise'], icon: navIcon(FileText),
    },
    {
      id: 'portal', label: `${voc.partySingular} Portal`, href: '/portal', group: G_CRM, moduleId: 'portal',
      allowedPresets: ['tech-service', 'property-condo', 'clinic-practice', 'legal-psa', 'omni-enterprise'], icon: navIcon(ShieldCheck),
    },
    {
      id: 'forms', label: en ? 'Public Forms' : 'Formularios Públicos', href: '/forms', group: G_CRM, moduleId: 'portal',
      allowedPresets: ['property-condo', 'clinic-practice', 'legal-psa', 'omni-enterprise'], icon: navIcon(ClipboardList),
    },

    {
      id: 'catalog', label: en ? 'Products & Rates' : 'Productos y Tarifas', href: '/catalog', group: G_CAT, moduleId: 'catalog',
      allowedPresets: ['retail-pos', 'distro-wms', 'tech-service', 'hospitality-pms', 'clinic-practice', 'omni-enterprise'], icon: navIcon(Package),
    },
    {
      id: 'categories', label: en ? 'Categories & Variants' : 'Categorías & Variantes', href: '/categories', group: G_CAT, moduleId: 'catalog',
      allowedPresets: ['retail-pos', 'omni-enterprise'], icon: navIcon(FolderTree),
    },
    {
      id: 'promotions', label: en ? 'Promotions & Coupons' : 'Promociones & Cupones', href: '/promotions', group: G_CAT, moduleId: 'catalog',
      allowedPresets: ['retail-pos', 'omni-enterprise'], icon: navIcon(Percent),
    },
    {
      id: 'wms', label: `WMS · ${voc.branchSingular}`, href: '/wms', group: G_CAT, moduleId: 'wms',
      allowedPresets: ['retail-pos', 'distro-wms', 'tech-service', 'omni-enterprise'], shortcut: 'F6', icon: navIcon(Warehouse),
    },
    {
      id: 'wms-locations', label: en ? 'Warehouses, Bins & ASNs' : 'Almacenes, Bins & ASNs', href: '/wms-locations', group: G_CAT, moduleId: 'wms',
      allowedPresets: ['distro-wms', 'omni-enterprise'], icon: navIcon(MapPin),
    },
    {
      id: 'labels-fleet', label: en ? 'Labels, CSV & Fleet' : 'Etiquetas, CSV & Flota', href: '/labels-fleet', group: G_CAT, moduleId: 'wms',
      allowedPresets: ['distro-wms', 'omni-enterprise'], icon: navIcon(Truck),
    },
    {
      id: 'eudr', label: en ? 'EUDR Traceability' : 'EUDR Trazabilidad', href: '/eudr', group: G_CAT, moduleId: 'wms',
      allowedPresets: ['omni-enterprise'], icon: navIcon(Leaf),
    },

    {
      id: 'finance', label: en ? 'Finance · Trust/GAAP' : 'Finanzas · Trust/GAAP', href: '/finance', group: G_FIN, moduleId: 'finance',
      allowedPresets: ['distro-wms', 'hospitality-pms', 'property-condo', 'clinic-practice', 'legal-psa', 'omni-enterprise'], icon: navIcon(Landmark),
    },
    {
      id: 'staff', label: en ? 'Staff, Leave & Hours' : 'Staff, Ausencias & Horas', href: '/staff', group: G_FIN, moduleId: 'iam',
      allowedPresets: ['legal-psa', 'omni-enterprise'], icon: navIcon(UserCheck),
    },
    {
      id: 'projects', label: en ? 'PSA Projects' : 'Proyectos PSA', href: '/projects', group: G_FIN, moduleId: 'iam',
      allowedPresets: ['legal-psa', 'tech-service', 'omni-enterprise'], icon: navIcon(FolderKanban),
    },

    { id: 'iam-admin', label: en ? 'Users, Branches & PIN' : 'Usuarios, Sucursales & PIN', href: '/iam-admin', group: G_PLT, moduleId: 'iam', icon: navIcon(Users) },
    { id: 'automation', label: en ? 'Automation & Proposals' : 'Automatización & Propuestas', href: '/automation', group: G_PLT, moduleId: profile.activeModules.includes('automation') ? 'automation' : 'core', allowedPresets: ['industrial-gate', 'omni-enterprise'], icon: navIcon(Sparkles) },
    { id: 'ai-agents', label: en ? 'AI Agents & White-Label' : 'Agentes IA & White-Label', href: '/ai-agents', group: G_PLT, moduleId: 'core', allowedPresets: ['omni-enterprise'], icon: navIcon(Bot) },
    { id: 'app-store', label: en ? 'App Store & Region' : 'App Store & Región', href: '/app-store', group: G_PLT, moduleId: 'core', icon: navIcon(Blocks) },
    { id: 'audit-logs', label: 'Audit Logs', href: '/audit-logs', group: G_PLT, moduleId: 'core', allowedPresets: ['omni-enterprise'], icon: navIcon(History) },
    { id: 'custom-fields', label: en ? 'Custom Fields (v_cf)' : 'Campos Custom (v_cf)', href: '/custom-fields', group: G_PLT, moduleId: 'core', allowedPresets: ['omni-enterprise'], icon: navIcon(Database) },
    { id: 'workflows', label: en ? 'Visual Workflows' : 'Workflows Visuales', href: '/workflows', group: G_PLT, moduleId: 'automation', allowedPresets: ['omni-enterprise'], icon: navIcon(GitBranch) },
    { id: 'integrations', label: en ? 'Integrations & Gateways' : 'Integraciones & Gateways', href: '/integrations', group: G_PLT, moduleId: 'core', allowedPresets: ['omni-enterprise'], icon: navIcon(Plug) },
    { id: 'demo-sop', label: en ? 'Demo Runner & SOP' : 'Simulador Demo & SOP', href: '/demo-sop', group: G_PLT, moduleId: 'core', allowedPresets: ['omni-enterprise'], icon: navIcon(BookOpenCheck) },
  ];
}

export function getDefaultCollapsedGroups(presetId: EditionPresetId): Record<string, boolean> {
  if (presetId === 'omni-enterprise') {
    return {
      'CATÁLOGO & LOGÍSTICA': true, 'FINANZAS & EQUIPO': true, PLATAFORMA: true,
      'CATALOG & LOGISTICS': true, 'FINANCE & TEAM': true, PLATFORM: true,
    };
  }
  return {};
}
