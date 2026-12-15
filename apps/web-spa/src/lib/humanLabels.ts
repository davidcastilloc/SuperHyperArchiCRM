import type { MarketVocabulary } from '@shac/kernel';
import type { UiLocale } from './posLocale';

const KIND_LABELS: Record<string, { es: string; en: string }> = {
  task: { es: 'Tarea', en: 'Task' },
  note: { es: 'Nota', en: 'Note' },
  call: { es: 'Llamada', en: 'Call' },
  meeting: { es: 'Reunión', en: 'Meeting' },
  interaction: { es: 'Interacción', en: 'Interaction' },
};

const PRIORITY_LABELS: Record<string, { es: string; en: string }> = {
  low: { es: 'Baja', en: 'Low' },
  normal: { es: 'Normal', en: 'Normal' },
  high: { es: 'Alta', en: 'High' },
  urgent: { es: 'Urgente', en: 'Urgent' },
};

const ROLE_LABELS: Record<string, { es: string; en: string }> = {
  customer: { es: 'Cliente', en: 'Customer' },
  supplier: { es: 'Proveedor', en: 'Supplier' },
  vendor: { es: 'Proveedor', en: 'Vendor' },
  lead: { es: 'Prospecto', en: 'Lead' },
  employee: { es: 'Empleado', en: 'Employee' },
  patient: { es: 'Paciente', en: 'Patient' },
  guest: { es: 'Huésped', en: 'Guest' },
  tenant_resident: { es: 'Residente', en: 'Resident' },
  legal_client: { es: 'Cliente Legal', en: 'Legal Client' },
  carrier: { es: 'Transportista', en: 'Carrier' },
};

const CLAIM_STATUS_LABELS: Record<string, { es: string; en: string }> = {
  REQUESTED: { es: 'Solicitado', en: 'Requested' },
  OPEN: { es: 'Abierto', en: 'Open' },
  APPROVED: { es: 'Aprobado', en: 'Approved' },
  IN_PROGRESS: { es: 'En progreso', en: 'In Progress' },
  RECEIVED: { es: 'Recibido', en: 'Received' },
  COMPLETED: { es: 'Completado', en: 'Completed' },
  REJECTED: { es: 'Rechazado', en: 'Rejected' },
  CANCELLED: { es: 'Cancelado', en: 'Cancelled' },
  RESOLVED: { es: 'Resuelto', en: 'Resolved' },
  REPLACED: { es: 'Reemplazado', en: 'Replaced' },
  CREDITED: { es: 'Acreditado', en: 'Credited' },
};

const EN_VOCAB_MAP: Record<string, string> = {
  Cuenta: 'Account',
  Cuentas: 'Accounts',
  'Cuenta Mayorista': 'Wholesale Account',
  'Cuentas Mayoristas': 'Wholesale Accounts',
  Cliente: 'Customer',
  Clientes: 'Customers',
  Comprador: 'Shopper',
  Compradores: 'Shoppers',
  Mayorista: 'Wholesaler',
  Mayoristas: 'Wholesalers',
  'Cliente Legal': 'Legal Client',
  'Clientes Legales': 'Legal Clients',
  Representado: 'Client',
  Representados: 'Clients',
  Paciente: 'Patient',
  Pacientes: 'Patients',
  Huésped: 'Guest',
  Huéspedes: 'Guests',
  Residente: 'Resident',
  Residentes: 'Residents',
  'Residente-Inquilino': 'Resident',
  'Residentes-Inquilinos': 'Residents',
  Transportista: 'Carrier',
  Transportistas: 'Carriers',
  'Residente-Chofer': 'Driver',
  'Residentes-Choferes': 'Drivers',
  Orden: 'Order',
  Órdenes: 'Orders',
  Pedido: 'Order',
  Pedidos: 'Orders',
  'Pedido B2B': 'B2B Order',
  'Ticket de Venta': 'Sales Ticket',
  'Ticket POS': 'POS Ticket',
  Operación: 'Operation',
  Operaciones: 'Operations',
  'Orden de Servicio': 'Service Order',
  'Orden Técnica': 'Service Order',
  'Orden de Despacho': 'Dispatch Order',
  'Reserva & Folio': 'Booking & Folio',
  'Superbill-Consulta': 'Visit Superbill',
  Consulta: 'Consultation',
  'Minuta Honorarios': 'Fee Statement',
  Actuación: 'Docket Action',
  'Estado de Cuenta': 'Account Statement',
  'Cuota HOA': 'HOA Fee',
  'Pase de Acceso': 'Gate Pass',
  'Pase Garita': 'Gate Pass',
  Sucursal: 'Branch',
  'Unidad de Negocio': 'Business Unit',
  'Sede Técnica': 'Service Center',
  Taller: 'Workshop',
  Tienda: 'Store',
  Propiedad: 'Property',
  'Sede Clínica': 'Clinic',
  Firma: 'Law Firm',
  Complejo: 'Complex',
  Parque: 'Industrial Park',
  Garita: 'Gatehouse',
  'Garita-Muelle': 'Gate / Dock',
  'Garantía RMA': 'Warranty RMA',
  Caso: 'Case',
  Expediente: 'Case',
  Reclamo: 'Claim',
  Historia: 'Clinical Record',
  'Historia Clínica': 'Clinical Record',
  'Ticket Mant.': 'Maint. Ticket',
  Incidente: 'Incident',
  Espacio: 'Space',
  Habitación: 'Room',
  Unidad: 'Unit',
  Consultorio: 'Exam Room',
  Despacho: 'Office',
  'Banco de Trabajo': 'Workbench',
  Andén: 'Dock',
  Caja: 'Register',
};

const PERM_SPECIAL_LABELS: Record<string, { es: string; en: string }> = {
  '*': { es: 'Acceso Total', en: 'Full Access' },
  'mcp.proposal_only': { es: 'MCP Solo Propuestas', en: 'MCP Proposal-Only' },
};

const ACTION_WORD_MAP: Record<string, { es: string; en: string }> = {
  read: { es: 'Lectura', en: 'Read' },
  write: { es: 'Escritura', en: 'Write' },
  approve: { es: 'Aprobar', en: 'Approve' },
  decide: { es: 'Decidir', en: 'Decide' },
  create: { es: 'Crear', en: 'Create' },
  admin: { es: 'Admin', en: 'Admin' },
};

/** Maps raw `customers:note` / `task` strings into localized human labels. */
export function formatInteractionKind(kind: string, locale: UiLocale): string {
  const clean = kind.trim().replace(/^customers:/i, '').toLowerCase();
  return KIND_LABELS[clean]?.[locale] ?? (clean || kind);
}

/** Maps `low` / `normal` / `high` / `urgent` (any casing) into localized human labels. */
export function formatPriorityLabel(priority: string, locale: UiLocale): string {
  const clean = priority.trim().toLowerCase();
  return PRIORITY_LABELS[clean]?.[locale] ?? priority;
}

/** Maps party role keys into localized human labels. */
export function formatPartyRole(role: string, locale: UiLocale): string {
  const clean = role.trim().toLowerCase();
  return ROLE_LABELS[clean]?.[locale] ?? role;
}

/** Maps raw claim / work-order status codes into localized human labels. */
export function formatClaimStatus(status: string, locale: UiLocale): string {
  const clean = status.trim().toUpperCase();
  return CLAIM_STATUS_LABELS[clean]?.[locale] ?? status;
}

/** Translates default Spanish KV vocabulary terms into English when active UI locale is `en`. */
export function localizeVocabulary(vocabulary: MarketVocabulary, locale: UiLocale): MarketVocabulary {
  if (locale !== 'en') return vocabulary;
  const tx = (v: string) => EN_VOCAB_MAP[v.trim()] ?? v;
  return {
    partySingular: tx(vocabulary.partySingular),
    partyPlural: tx(vocabulary.partyPlural),
    orderSingular: tx(vocabulary.orderSingular),
    branchSingular: tx(vocabulary.branchSingular),
    spaceSingular: tx(vocabulary.spaceSingular),
    caseSingular: tx(vocabulary.caseSingular),
  };
}

/** Safely parses an API key permissions JSON array string. */
export function parseApiKeyPermissions(rawJson: string): string[] {
  try {
    const parsed = JSON.parse(rawJson || '[]') as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
  } catch {
    return rawJson.trim() ? [rawJson.trim()] : [];
  }
}

/** Converts a single permission string (`*`, `mcp.proposal_only`, `customers.read`) into a readable badge label. */
export function formatApiKeyPermission(perm: string, locale: UiLocale): string {
  const clean = perm.trim();
  const special = PERM_SPECIAL_LABELS[clean];
  if (special) return special[locale];
  const segments = clean.split('.').filter(Boolean);
  if (segments.length === 0) return clean;
  const last = segments[segments.length - 1] ?? '';
  const action = ACTION_WORD_MAP[last.toLowerCase()];
  if (action && segments.length >= 2) {
    const scope = segments
      .slice(0, -1)
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(' ');
    return `${scope} · ${action[locale]}`;
  }
  return segments.map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
}
