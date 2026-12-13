import { AppError } from '@shac/kernel';

const INTERNAL_SPA_PATH_RE = /^\/(?!\/)[a-zA-Z0-9/_-]*(\?[a-zA-Z0-9_=&%-]*)?$/;

interface StaffSpaRoute {
  readonly path: string;
  readonly moduleId: string;
  readonly altModuleId?: string;
  readonly allowedPresets?: readonly string[];
  readonly label: string;
}

const STAFF_SPA_ROUTES: readonly StaffSpaRoute[] = [
  { path: '/', moduleId: 'core', label: 'Dashboard' },
  { path: '/pos', moduleId: 'pos', label: 'POS' },
  { path: '/orders', moduleId: 'catalog', altModuleId: 'pos', label: 'Sales & Orders / Ventas y Órdenes' },
  { path: '/kiosk/price-check', moduleId: 'pos', allowedPresets: ['retail-pos', 'omni-enterprise'], label: 'SmartCheck' },
  { path: '/parties', moduleId: 'customers', label: 'Customers & Parties / Clientes' },
  { path: '/tasks', moduleId: 'customers', label: 'Schedule & Tasks' },
  { path: '/deals', moduleId: 'customers', label: 'Deals Pipeline' },
  { path: '/quotes', moduleId: 'catalog', label: 'Quotes & PDF' },
  { path: '/catalog', moduleId: 'catalog', label: 'Products & Rates' },
  { path: '/categories', moduleId: 'catalog', label: 'Categories' },
  { path: '/promotions', moduleId: 'catalog', label: 'Promotions' },
  { path: '/wms', moduleId: 'wms', label: 'WMS Inventory' },
  { path: '/wms-locations', moduleId: 'wms', label: 'Bins & ASNs' },
  { path: '/labels-fleet', moduleId: 'wms', label: 'Labels & Fleet' },
  { path: '/eudr', moduleId: 'wms', label: 'EUDR' },
  { path: '/claims', moduleId: 'services', label: 'Claims & RMA' },
  { path: '/spaces', moduleId: 'spaces', allowedPresets: ['hospitality-pms', 'omni-enterprise'], label: 'Spaces & PMS' },
  { path: '/leases', moduleId: 'leases', allowedPresets: ['property-condo', 'omni-enterprise'], label: 'Leases & Condo' },
  { path: '/clinical-ehr', moduleId: 'cases', allowedPresets: ['clinic-practice', 'omni-enterprise'], label: 'Clinical EHR' },
  { path: '/legal-hub', moduleId: 'cases', allowedPresets: ['legal-psa', 'omni-enterprise'], label: 'Legal Hub' },
  { path: '/cases', moduleId: 'cases', allowedPresets: ['clinic-practice', 'legal-psa', 'omni-enterprise'], label: 'Cases' },
  { path: '/finance', moduleId: 'finance', label: 'Finance & GAAP' },
  { path: '/portal', moduleId: 'portal', label: 'Customer Portal' },
  { path: '/forms', moduleId: 'portal', label: 'Public Forms' },
  { path: '/staff', moduleId: 'iam', label: 'Staff Hub' },
  { path: '/projects', moduleId: 'iam', label: 'Projects' },
  { path: '/iam-admin', moduleId: 'iam', label: 'IAM Admin' },
  { path: '/audit-logs', moduleId: 'core', label: 'Audit Logs' },
  { path: '/custom-fields', moduleId: 'core', label: 'Custom Fields' },
  { path: '/workflows', moduleId: 'automation', label: 'Workflows' },
  { path: '/automation', moduleId: 'automation', label: 'Automation' },
  { path: '/integrations', moduleId: 'core', label: 'Integrations' },
  { path: '/physical', moduleId: 'physical', allowedPresets: ['industrial-gate', 'hospitality-pms', 'property-condo', 'omni-enterprise'], label: 'Physical & IoT' },
  { path: '/app-store', moduleId: 'core', label: 'App Store & Settings' },
  { path: '/ai-agents', moduleId: 'core', label: 'AI Agents' },
  { path: '/demo-sop', moduleId: 'core', label: 'Demo & SOP' },
];

const ROUTE_MAP = new Map(STAFF_SPA_ROUTES.map((r) => [r.path, r]));

const SPA_ROUTE_ALIASES: Readonly<Record<string, string>> = {
  '/sales': '/orders', '/ventas': '/orders', '/sales-orders': '/orders', '/ordenes': '/orders',
  '/pedidos': '/orders', '/tickets': '/orders', '/transactions': '/orders', '/transacciones': '/orders',
  '/checkout': '/pos', '/caja': '/pos', '/punto-de-venta': '/pos', '/register': '/pos',
  '/customers': '/parties', '/clientes': '/parties', '/clients': '/parties', '/contacts': '/parties',
  '/contactos': '/parties', '/directory': '/parties', '/directorio': '/parties',
  '/products': '/catalog', '/productos': '/catalog', '/items': '/catalog', '/sku': '/catalog',
  '/skus': '/catalog', '/pricing': '/catalog', '/precios': '/catalog',
  '/inventory': '/wms', '/inventario': '/wms', '/stock': '/wms', '/warehouse': '/wms',
  '/almacen': '/wms', '/warehouses': '/wms', '/almacenes': '/wms',
  '/rma': '/claims', '/warranty': '/claims', '/garantias': '/claims', '/services': '/claims',
  '/servicios': '/claims', '/work-orders': '/claims', '/reclamos': '/claims', '/support': '/claims', '/soporte': '/claims',
  '/cotizaciones': '/quotes', '/presupuestos': '/quotes',
  '/opportunities': '/deals', '/oportunidades': '/deals', '/pipeline': '/deals', '/crm': '/deals',
  '/agenda': '/tasks', '/tareas': '/tasks', '/schedule': '/tasks',
  '/accounting': '/finance', '/contabilidad': '/finance', '/finanzas': '/finance',
  '/invoices': '/finance', '/facturas': '/finance', '/payments': '/finance', '/pagos': '/finance',
  '/settings': '/app-store', '/config': '/app-store', '/configuracion': '/app-store',
  '/modules': '/app-store', '/modulos': '/app-store', '/presets': '/app-store',
  '/users': '/iam-admin', '/usuarios': '/iam-admin', '/branches': '/iam-admin',
  '/sucursales': '/iam-admin', '/roles': '/iam-admin', '/iam': '/iam-admin',
  '/dashboard': '/', '/home': '/', '/inicio': '/',
  '/agents': '/ai-agents', '/ai': '/ai-agents', '/copilot': '/ai-agents', '/assistant': '/ai-agents', '/asistente': '/ai-agents',
  '/rules': '/automation', '/reglas': '/automation', '/proposals': '/automation', '/propuestas': '/automation',
  '/security': '/physical', '/seguridad': '/physical', '/gates': '/physical', '/garita': '/physical', '/iot': '/physical',
  '/rooms': '/spaces', '/habitaciones': '/spaces', '/pms': '/spaces', '/bookings': '/spaces', '/reservas': '/spaces',
  '/condo': '/leases', '/condominio': '/leases', '/units': '/leases', '/unidades': '/leases', '/contracts': '/leases', '/contratos': '/leases',
  '/clinical': '/clinical-ehr', '/clinica': '/clinical-ehr', '/ehr': '/clinical-ehr', '/patients': '/clinical-ehr', '/pacientes': '/clinical-ehr',
  '/legal': '/legal-hub', '/matters': '/legal-hub', '/expedientes': '/legal-hub',
};

function isRouteEnabled(route: StaffSpaRoute, activeModules?: readonly string[], editionPreset?: string): boolean {
  if (editionPreset && route.allowedPresets && !route.allowedPresets.includes(editionPreset)) return false;
  if (!activeModules) return true;
  return route.moduleId === 'core' || activeModules.includes(route.moduleId) || Boolean(route.altModuleId && activeModules.includes(route.altModuleId));
}

/** Restricts SPA navigation targets strictly to safe relative `/...` paths. */
export function sanitizeInternalSpaPath(rawPath: string): string {
  if (typeof rawPath !== 'string') throw new AppError('INVALID_SPA_PATH', 400, 'INVALID_SPA_PATH: Path must be a string');
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('..') || /%2e/i.test(trimmed) || /[\r\n\\]/.test(trimmed) || !INTERNAL_SPA_PATH_RE.test(trimmed)) {
    throw new AppError('INVALID_SPA_PATH', 400, 'INVALID_SPA_PATH: Invalid internal SPA route path');
  }
  return trimmed;
}

/** Resolves an internal SPA path or common alias to a registered route enabled for the active profile. */
export function resolveStaffSpaPath(rawPath: string, activeModules?: readonly string[], editionPreset?: string): string {
  const safe = sanitizeInternalSpaPath(rawPath);
  const qIdx = safe.indexOf('?');
  const basePath = qIdx >= 0 ? safe.slice(0, qIdx) : safe;
  const query = qIdx >= 0 ? safe.slice(qIdx + 1) : '';
  const normalized = basePath.length > 1 ? basePath.replace(/\/+$/, '').toLowerCase() : '/';
  const canonical = SPA_ROUTE_ALIASES[normalized] ?? normalized;
  const route = ROUTE_MAP.get(canonical);
  if (!route) {
    const available = STAFF_SPA_ROUTES.filter((r) => isRouteEnabled(r, activeModules, editionPreset)).map((r) => r.path).join(', ');
    throw new AppError('INVALID_SPA_PATH', 400, `INVALID_SPA_PATH: Unknown SPA route '${basePath}'. Valid routes: ${available}`);
  }
  if (editionPreset && route.allowedPresets && !route.allowedPresets.includes(editionPreset)) {
    throw new AppError('INVALID_SPA_PATH', 400, `INVALID_SPA_PATH: Route '${route.path}' is not enabled for preset '${editionPreset}'`);
  }
  if (!isRouteEnabled(route, activeModules, editionPreset)) {
    throw new AppError('INVALID_SPA_PATH', 400, `INVALID_SPA_PATH: Route '${route.path}' requires module '${route.moduleId}' which is not enabled`);
  }
  return query ? `${route.path}?${query}` : route.path;
}

/** Formats enabled staff SPA routes as a concise system-prompt reference for Staff Copilot. */
export function formatValidStaffRoutesForPrompt(activeModules?: readonly string[], editionPreset?: string): string {
  const list = STAFF_SPA_ROUTES.filter((r) => isRouteEnabled(r, activeModules, editionPreset)).map((r) => `${r.path} (${r.label})`).join(', ');
  return `Valid SPA routes for ui_navigate (ONLY use these exact paths): ${list}`;
}
