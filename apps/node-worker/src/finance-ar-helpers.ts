export interface ArInvoiceSummaryRow {
  id: string;
  invoice_no: string;
  party_id: string | null;
  customerName: string | null;
  source: 'customer_invoice' | 'order';
  currency: string;
  total_minor: number;
  paid_minor: number;
  balance_due_minor: number;
  issue_date: number;
  due_date: number | null;
  age_days: number;
  aging_bucket: '0-30' | '31-60' | '61-90' | '90+';
  status: string;
}

export interface AgingSummaryTotals {
  totalOpenMinor: number;
  bucket0_30: number;
  bucket31_60: number;
  bucket61_90: number;
  bucket90Plus: number;
}

export function classifyAgingBucket(ageDays: number): '0-30' | '31-60' | '61-90' | '90+' {
  if (ageDays <= 30) return '0-30';
  if (ageDays <= 60) return '31-60';
  if (ageDays <= 90) return '61-90';
  return '90+';
}

export function buildArInvoicesAndAging(
  rawInvoices: ReadonlyArray<{
    id: string;
    bill_or_expense_no: string;
    vendor_party_id: string | null;
    customerName?: string | null;
    currency: string;
    total_minor: number;
    paid_minor: number;
    balance_due_minor: number;
    issue_date: number;
    due_date: number | null;
    status: string;
  }>,
  rawOrders: ReadonlyArray<{
    id: string;
    order_number: string;
    party_id: string | null;
    customerName?: string | null;
    currency: string;
    grand_total_minor: number;
    paid_total_minor: number;
    created_at: number;
    payment_status: string;
  }>,
  nowSec: number,
): { arInvoices: ArInvoiceSummaryRow[]; agingSummary: AgingSummaryTotals } {
  const arInvoices: ArInvoiceSummaryRow[] = [];
  const agingSummary: AgingSummaryTotals = {
    totalOpenMinor: 0,
    bucket0_30: 0,
    bucket31_60: 0,
    bucket61_90: 0,
    bucket90Plus: 0,
  };

  const addBucket = (bucket: ArInvoiceSummaryRow['aging_bucket'], balance: number) => {
    if (balance <= 0) return;
    agingSummary.totalOpenMinor += balance;
    if (bucket === '0-30') agingSummary.bucket0_30 += balance;
    else if (bucket === '31-60') agingSummary.bucket31_60 += balance;
    else if (bucket === '61-90') agingSummary.bucket61_90 += balance;
    else agingSummary.bucket90Plus += balance;
  };

  for (const inv of rawInvoices) {
    const refDate = inv.due_date ?? inv.issue_date;
    const ageDays = Math.max(0, Math.floor((nowSec - refDate) / 86_400));
    const bucket = classifyAgingBucket(ageDays);
    addBucket(bucket, inv.balance_due_minor);
    arInvoices.push({
      id: inv.id,
      invoice_no: inv.bill_or_expense_no,
      party_id: inv.vendor_party_id,
      customerName: inv.customerName ?? null,
      source: 'customer_invoice',
      currency: inv.currency,
      total_minor: inv.total_minor,
      paid_minor: inv.paid_minor,
      balance_due_minor: inv.balance_due_minor,
      issue_date: inv.issue_date,
      due_date: inv.due_date,
      age_days: ageDays,
      aging_bucket: bucket,
      status: inv.status,
    });
  }

  for (const ord of rawOrders) {
    const balance = Math.max(0, ord.grand_total_minor - ord.paid_total_minor);
    if (balance <= 0) continue;
    const ageDays = Math.max(0, Math.floor((nowSec - ord.created_at) / 86_400));
    const bucket = classifyAgingBucket(ageDays);
    addBucket(bucket, balance);
    arInvoices.push({
      id: `ord_${ord.id}`,
      invoice_no: ord.order_number,
      party_id: ord.party_id,
      customerName: ord.customerName ?? null,
      source: 'order',
      currency: ord.currency,
      total_minor: ord.grand_total_minor,
      paid_minor: ord.paid_total_minor,
      balance_due_minor: balance,
      issue_date: ord.created_at,
      due_date: null,
      age_days: ageDays,
      aging_bucket: bucket,
      status: ord.paid_total_minor > 0 ? 'PARTIAL' : 'OPEN',
    });
  }

  return { arInvoices, agingSummary };
}
