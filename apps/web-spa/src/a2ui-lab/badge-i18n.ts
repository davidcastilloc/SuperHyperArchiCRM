import type { UiLocale } from '../lib/posLocale';
import type { VerticalPovId } from './vertical-pov-themes';

interface BiLabel {
  es: string;
  en: string;
}

const BADGE_LABELS: Record<string, BiLabel> = {
  PAID: { es: 'PAGADO', en: 'Paid' },
  OPEN: { es: 'ABIERTO', en: 'Open' },
  REFUND_PARTIAL: { es: 'DEV. PARCIAL', en: 'Partial refund' },
  DISPATCHED: { es: 'DESPACHADO', en: 'Dispatched' },
  PICKING: { es: 'EN PICKING', en: 'Picking' },
  CONFIRMED: { es: 'Confirmado', en: 'Confirmed' },
  INVOICED: { es: 'FACTURADO', en: 'Invoiced' },
  PENDING: { es: 'PENDIENTE', en: 'Pending' },
  IN_PROGRESS: { es: 'EN PROCESO', en: 'In progress' },
  APPROVED: { es: 'APROBADO', en: 'Approved' },
  COMPLETED: { es: 'Completado', en: 'Completed' },
  FULFILLED: { es: 'Completado', en: 'Fulfilled' },
  CANCELLED: { es: 'Cancelado', en: 'Cancelled' },
  CANCELED: { es: 'Cancelado', en: 'Cancelled' },
  CHECKED_IN: { es: 'CHECK-IN', en: 'Checked in' },
  CHECKED_OUT: { es: 'CHECK-OUT', en: 'Checked out' },
  OCCUPIED: { es: 'OCUPADA', en: 'Occupied' },
  CLEAN: { es: 'LIMPIA', en: 'Clean' },
  DIRTY: { es: 'SUCIA', en: 'Dirty' },
  ACTIVE: { es: 'ACTIVO', en: 'Active' },
  CLOSED: { es: 'CERRADO', en: 'Closed' },
  HIGH: { es: 'ALTA', en: 'High' },
  MEDIUM: { es: 'MEDIA', en: 'Medium' },
  LOW: { es: 'BAJA', en: 'Low' },
  CRITICAL: { es: 'CRÍTICA', en: 'Critical' },
  ONLINE: { es: 'EN LÍNEA', en: 'Online' },
  LOCKED: { es: 'BLOQUEADA', en: 'Locked' },
  NORMAL: { es: 'NORMAL', en: 'Normal' },
  AUTHORIZED: { es: 'AUTORIZADO', en: 'Authorized' },
  INSPECTION: { es: 'INSPECCIÓN', en: 'Inspection' },
  EXITED: { es: 'SALIDA', en: 'Exited' },
  FLAGGED: { es: 'ALERTA', en: 'Flagged' },
  BILLED: { es: 'FACTURADO', en: 'Billed' },
  READY: { es: 'LISTO', en: 'Ready' },
  WAITING_PARTS: { es: 'ESP. REPUESTO', en: 'Waiting parts' },
  PENDING_INSURANCE: { es: 'PEND. SEGURO', en: 'Pending insurance' },
  TRUST_APPLIED: { es: 'TRUST APLICADO', en: 'Trust applied' },
  IN_REVIEW: { es: 'EN REVISIÓN', en: 'In review' },
  DRAFT: { es: 'BORRADOR', en: 'Draft' },
  OVERDUE: { es: 'VENCIDO', en: 'Overdue' },
  PARTIAL: { es: 'PARCIAL', en: 'Partial' },
  ISSUED: { es: 'EMITIDO', en: 'Issued' },
  REQUESTED: { es: 'SOLICITADO', en: 'Requested' },
  RECEIVED: { es: 'RECIBIDO', en: 'Received' },
  REJECTED: { es: 'RECHAZADO', en: 'Rejected' },
  RESOLVED: { es: 'RESUELTO', en: 'Resolved' },
  CUSTOMER: { es: 'Cliente', en: 'Customer' },
  VIP: { es: 'VIP', en: 'VIP' },
  PATIENT: { es: 'Paciente', en: 'Patient' },
  INSURER: { es: 'Aseguradora', en: 'Insurer' },
  GUEST: { es: 'Huésped', en: 'Guest' },
  CORPORATE: { es: 'Corporativo', en: 'Corporate' },
  CLIENT: { es: 'Representado', en: 'Client' },
  OWNER: { es: 'Propietario', en: 'Owner' },
  TENANT: { es: 'Inquilino', en: 'Tenant' },
  COMMERCIAL: { es: 'Comercial', en: 'Commercial' },
  CARRIER: { es: 'Transportista', en: 'Carrier' },
  CONTRACTOR: { es: 'Contratista', en: 'Contractor' },
  ENTERPRISE: { es: 'Corporación', en: 'Enterprise' },
  SUBSIDIARY: { es: 'Filial', en: 'Subsidiary' },
  PROPERTY: { es: 'Condominio', en: 'Property' },
  NEGOTIATION: { es: 'En curso', en: 'In progress' },
  CLOSED_WON: { es: 'Cerrado', en: 'Closed won' },
  CLOSED_LOST: { es: 'Perdido', en: 'Closed lost' },
  PROPOSAL: { es: 'Propuesta', en: 'Proposal' },
};

export function localizeBadgeValue(raw: string, locale: UiLocale = 'es', povId?: VerticalPovId): string {
  const clean = raw.trim();
  if (!clean) return '—';
  const upper = clean.toUpperCase();
  if (povId === 'clinic-practice' && upper === 'CUSTOMER') {
    return locale === 'en' ? 'Patient' : 'Paciente';
  }
  const hit = BADGE_LABELS[upper];
  return hit ? hit[locale] : clean;
}
