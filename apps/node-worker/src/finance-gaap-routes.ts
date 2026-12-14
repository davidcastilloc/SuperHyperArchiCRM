import { AppError, type ProfileLoader } from '@shac/kernel';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticateWorkerActor, type HonoEnv } from './command-registry.js';
import { buildArInvoicesAndAging } from './finance-ar-helpers.js';

const CoaAccountSchema = z.object({
  accountCode: z.string().min(2).max(40),
  name: z.string().min(1).max(120),
  classification: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']).default('asset'),
  normalBalance: z.enum(['debit', 'credit']).default('debit'),
});

const ApBillSchema = z.object({
  billOrExpenseNo: z.string().min(1).max(64),
  vendorPartyId: z.string().min(1).optional(),
  dueAt: z.number().int().optional(),
  category: z.string().min(1).max(64).default('OPERATING'),
  totalMinor: z.number().int().nonnegative(),
  paidMinor: z.number().int().nonnegative().default(0),
  currency: z.string().length(3).default('USD'),
});

const ArInvoiceSchema = z.object({
  invoiceNo: z.string().min(1).max(64),
  partyId: z.string().min(1).optional(),
  dueAt: z.number().int().optional(),
  category: z.string().min(1).max(64).default('RECEIVABLE'),
  totalMinor: z.number().int().positive(),
  paidMinor: z.number().int().nonnegative().default(0),
  currency: z.string().length(3).default('USD'),
});

const BillPaymentSchema = z.object({
  amountMinor: z.number().int().positive(),
});

const ReconSchema = z.object({
  financialAccountId: z.string().min(1).max(64),
  statementBalanceMinor: z.number().int(),
  bookBalanceMinor: z.number().int(),
});

const ORG_SUBTREE_FILTER =
  `(org_id = ?4 OR org_id IN (SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND (tree_path = ?2 OR tree_path LIKE ?3)))`;

/** Mounts Full GAAP Accounting Suite: COA/Trial Balance, GL, AP Vendors, AR Aging & Collections, and Bank Recon. */
export function createFinanceGaapRoutes(profileLoader: ProfileLoader) {
  return new Hono<HonoEnv>()
    .get('/finance/overview', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'finance', 'finance.journal.read');
      const tid = auth.actor.tenantId;
      const op = auth.actor.orgPath;
      const opLike = `${op}/%`;
      const oid = auth.actor.orgId;
      const nowSec = Math.floor(Date.now() / 1000);
      const [coaRes, jeRes, apRes, arRes, orderArRes, reconRes, trustRes] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, account_code, name, classification, normal_balance, current_balance_minor, currency
           FROM fin_chart_of_accounts_and_periods
           WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND record_kind = 'gl_account' AND deleted_at IS NULL
           ORDER BY account_code ASC LIMIT 100`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, entry_number, entry_date, description, total_debit_minor, total_credit_minor, status
           FROM fin_journal_entries WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL
           ORDER BY entry_date DESC LIMIT 50`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT b.id, b.bill_or_expense_no, b.vendor_party_id, p.display_name AS vendorName,
                  b.category, b.currency, b.total_minor, b.paid_minor, b.balance_due_minor, b.status, b.issue_date, b.due_date
           FROM fin_ap_bills_and_expenses b
           LEFT JOIN crm_parties p ON p.id = b.vendor_party_id AND p.tenant_id = b.tenant_id
           WHERE b.tenant_id = ?1 AND b.record_kind = 'vendor_bill' AND (b.org_id = ?4 OR b.org_id IN (SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND (tree_path = ?2 OR tree_path LIKE ?3))) AND b.deleted_at IS NULL
           ORDER BY b.issue_date DESC LIMIT 50`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT b.id, b.bill_or_expense_no, b.vendor_party_id, p.display_name AS customerName,
                  b.currency, b.total_minor, b.paid_minor, b.balance_due_minor, b.status, b.issue_date, b.due_date
           FROM fin_ap_bills_and_expenses b
           LEFT JOIN crm_parties p ON p.id = b.vendor_party_id AND p.tenant_id = b.tenant_id
           WHERE b.tenant_id = ?1 AND b.record_kind = 'customer_invoice' AND (b.org_id = ?4 OR b.org_id IN (SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND (tree_path = ?2 OR tree_path LIKE ?3))) AND b.deleted_at IS NULL
           ORDER BY b.issue_date DESC LIMIT 50`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT o.id, o.order_number, o.party_id, p.display_name AS customerName,
                  o.currency, o.grand_total_minor, o.paid_total_minor, o.created_at, o.payment_status
           FROM com_orders o
           LEFT JOIN crm_parties p ON p.id = o.party_id AND p.tenant_id = o.tenant_id
           WHERE o.tenant_id = ?1 AND o.order_kind IN ('b2b_order', 'pos_sale') AND o.status != 'cancelled' AND o.payment_status != 'paid'
             AND (o.org_id = ?4 OR o.org_id IN (SELECT id FROM iam_organizations WHERE tenant_id = ?1 AND (tree_path = ?2 OR tree_path LIKE ?3))) AND o.deleted_at IS NULL
           ORDER BY o.created_at DESC LIMIT 50`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, financial_account_id, statement_date, statement_balance_minor, book_balance_minor, difference_minor, status
           FROM fin_bank_reconciliations WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL
           ORDER BY statement_date DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
        c.env.DB.prepare(
          `SELECT id, party_id, matter_or_lease_id, currency, balance_minor, status
           FROM fin_trust_escrow_ledgers WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL
           ORDER BY updated_at DESC LIMIT 40`,
        ).bind(tid, op, opLike, oid),
      ]);

      let finAccounts: unknown[] = [];
      try {
        const finAccRes = await c.env.DB.prepare(
          `SELECT id, code, name, currency, account_kind
           FROM fin_accounts WHERE tenant_id = ?1 AND ${ORG_SUBTREE_FILTER} AND deleted_at IS NULL
           ORDER BY code ASC LIMIT 40`,
        ).bind(tid, op, opLike, oid).all();
        finAccounts = finAccRes?.results ?? [];
      } catch {
        finAccounts = [];
      }

      const accounts = (coaRes?.results ?? []) as Array<{ normal_balance: string; current_balance_minor: number }>;
      let totalDebitMinor = 0;
      let totalCreditMinor = 0;
      for (const acc of accounts) {
        if (acc.normal_balance === 'credit') totalCreditMinor += acc.current_balance_minor;
        else totalDebitMinor += acc.current_balance_minor;
      }

      const { arInvoices, agingSummary } = buildArInvoicesAndAging(
        (arRes?.results ?? []) as never[],
        (orderArRes?.results ?? []) as never[],
        nowSec,
      );

      return c.json({
        accounts: coaRes?.results ?? [],
        journalEntries: jeRes?.results ?? [],
        apBills: apRes?.results ?? [],
        arInvoices,
        agingSummary,
        reconciliations: reconRes?.results ?? [],
        trustLedgers: trustRes?.results ?? [],
        finAccounts,
        trialBalanceTotals: {
          totalDebitMinor,
          totalCreditMinor,
          balanced: totalDebitMinor === totalCreditMinor,
        },
      });
    })
    .post('/finance/coa', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'finance', 'finance.journal.write');
      const parsed = CoaAccountSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid COA account', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `INSERT INTO fin_chart_of_accounts_and_periods
          (id, tenant_id, org_id, record_kind, account_code, name, classification, normal_balance, current_balance_minor, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'gl_account', ?4, ?5, ?6, ?7, 0, ?8, ?8)
         ON CONFLICT(tenant_id, record_kind, account_code) DO UPDATE SET
           name = excluded.name, classification = excluded.classification, normal_balance = excluded.normal_balance,
           updated_at = excluded.updated_at`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.accountCode.trim().toUpperCase(), d.name.trim(), d.classification, d.normalBalance, nowSec).run();
      return c.json({ ok: true, id, ...d, currentBalanceMinor: 0 }, 201);
    })
    .post('/finance/ap-bills', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'finance', 'finance.journal.write');
      const parsed = ApBillSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid AP bill payload', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const balanceDueMinor = Math.max(0, d.totalMinor - d.paidMinor);
      const status = balanceDueMinor === 0 ? 'PAID' : d.paidMinor > 0 ? 'PARTIAL' : 'OPEN';
      await c.env.DB.prepare(
        `INSERT INTO fin_ap_bills_and_expenses
          (id, tenant_id, org_id, record_kind, bill_or_expense_no, vendor_party_id, category, currency, subtotal_minor, total_minor, paid_minor, balance_due_minor, issue_date, due_date, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'vendor_bill', ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, ?11, ?12, ?13, ?11, ?11)`,
      ).bind(
        id, auth.actor.tenantId, auth.actor.orgId, d.billOrExpenseNo.trim(),
        d.vendorPartyId ?? null, d.category, d.currency, d.totalMinor, d.paidMinor, balanceDueMinor, nowSec, d.dueAt ?? null, status,
      ).run();
      return c.json({ ok: true, id, balanceDueMinor, status }, 201);
    })
    .post('/finance/ap-bills/:id/pay', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'finance', 'finance.journal.write');
      const id = c.req.param('id').trim();
      const parsed = BillPaymentSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid payment amount', parsed.error.flatten());
      const row = await c.env.DB.prepare(
        `SELECT id, total_minor, paid_minor FROM fin_ap_bills_and_expenses WHERE id = ?1 AND tenant_id = ?2 AND record_kind = 'vendor_bill' AND deleted_at IS NULL LIMIT 1`,
      ).bind(id, auth.actor.tenantId).first<{ id: string; total_minor: number; paid_minor: number }>();
      if (!row) throw new AppError('NOT_FOUND', 404, 'AP bill not found');
      const nextPaid = Math.min(row.total_minor, row.paid_minor + parsed.data.amountMinor);
      const nextDue = Math.max(0, row.total_minor - nextPaid);
      const nextStatus = nextDue === 0 ? 'PAID' : 'PARTIAL';
      const nowSec = Math.floor(Date.now() / 1000);
      await c.env.DB.prepare(
        `UPDATE fin_ap_bills_and_expenses SET paid_minor = ?1, balance_due_minor = ?2, status = ?3, updated_at = ?4 WHERE id = ?5 AND tenant_id = ?6`,
      ).bind(nextPaid, nextDue, nextStatus, nowSec, id, auth.actor.tenantId).run();
      return c.json({ ok: true, id, paidMinor: nextPaid, balanceDueMinor: nextDue, status: nextStatus });
    })
    .post('/finance/ar-invoices', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'finance', 'finance.journal.write');
      const parsed = ArInvoiceSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid AR invoice payload', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const balanceDueMinor = Math.max(0, d.totalMinor - d.paidMinor);
      const status = balanceDueMinor === 0 ? 'PAID' : d.paidMinor > 0 ? 'PARTIAL' : 'OPEN';
      await c.env.DB.prepare(
        `INSERT INTO fin_ap_bills_and_expenses
          (id, tenant_id, org_id, record_kind, bill_or_expense_no, vendor_party_id, category, currency, subtotal_minor, total_minor, paid_minor, balance_due_minor, issue_date, due_date, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'customer_invoice', ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, ?11, ?12, ?13, ?11, ?11)`,
      ).bind(
        id, auth.actor.tenantId, auth.actor.orgId, d.invoiceNo.trim(),
        d.partyId ?? null, d.category, d.currency, d.totalMinor, d.paidMinor, balanceDueMinor, nowSec, d.dueAt ?? null, status,
      ).run();
      return c.json({ ok: true, id, balanceDueMinor, status }, 201);
    })
    .post('/finance/ar-invoices/:id/collect', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'finance', 'finance.journal.write');
      const rawId = c.req.param('id').trim();
      const parsed = BillPaymentSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid collection amount', parsed.error.flatten());
      const nowSec = Math.floor(Date.now() / 1000);
      if (rawId.startsWith('ord_')) {
        const orderId = rawId.slice(4);
        const ord = await c.env.DB.prepare(
          `SELECT id, grand_total_minor, paid_total_minor FROM com_orders WHERE id = ?1 AND tenant_id = ?2 AND deleted_at IS NULL LIMIT 1`,
        ).bind(orderId, auth.actor.tenantId).first<{ id: string; grand_total_minor: number; paid_total_minor: number }>();
        if (!ord) throw new AppError('NOT_FOUND', 404, 'Order receivable not found');
        const nextPaid = Math.min(ord.grand_total_minor, ord.paid_total_minor + parsed.data.amountMinor);
        const nextPayStatus = nextPaid >= ord.grand_total_minor ? 'paid' : 'partial';
        await c.env.DB.prepare(
          `UPDATE com_orders SET paid_total_minor = ?1, payment_status = ?2, updated_at = ?3 WHERE id = ?4 AND tenant_id = ?5`,
        ).bind(nextPaid, nextPayStatus, nowSec, orderId, auth.actor.tenantId).run();
        return c.json({ ok: true, id: rawId, paidMinor: nextPaid, balanceDueMinor: Math.max(0, ord.grand_total_minor - nextPaid), status: nextPayStatus === 'paid' ? 'PAID' : 'PARTIAL' });
      }
      const row = await c.env.DB.prepare(
        `SELECT id, total_minor, paid_minor FROM fin_ap_bills_and_expenses WHERE id = ?1 AND tenant_id = ?2 AND record_kind = 'customer_invoice' AND deleted_at IS NULL LIMIT 1`,
      ).bind(rawId, auth.actor.tenantId).first<{ id: string; total_minor: number; paid_minor: number }>();
      if (!row) throw new AppError('NOT_FOUND', 404, 'AR invoice not found');
      const nextPaid = Math.min(row.total_minor, row.paid_minor + parsed.data.amountMinor);
      const nextDue = Math.max(0, row.total_minor - nextPaid);
      const nextStatus = nextDue === 0 ? 'PAID' : 'PARTIAL';
      await c.env.DB.prepare(
        `UPDATE fin_ap_bills_and_expenses SET paid_minor = ?1, balance_due_minor = ?2, status = ?3, updated_at = ?4 WHERE id = ?5 AND tenant_id = ?6`,
      ).bind(nextPaid, nextDue, nextStatus, nowSec, rawId, auth.actor.tenantId).run();
      return c.json({ ok: true, id: rawId, paidMinor: nextPaid, balanceDueMinor: nextDue, status: nextStatus });
    })
    .post('/finance/reconciliations', async (c) => {
      const auth = await authenticateWorkerActor(c.env, c.req.raw.headers, profileLoader, 'finance', 'finance.journal.write');
      const parsed = ReconSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 400, 'Invalid reconciliation payload', parsed.error.flatten());
      const d = parsed.data;
      const id = crypto.randomUUID();
      const nowSec = Math.floor(Date.now() / 1000);
      const differenceMinor = d.statementBalanceMinor - d.bookBalanceMinor;
      const status = differenceMinor === 0 ? 'RECONCILED' : 'DISCREPANCY';
      await c.env.DB.prepare(
        `INSERT INTO fin_bank_reconciliations
          (id, tenant_id, org_id, financial_account_id, statement_date, statement_balance_minor, book_balance_minor, difference_minor, reconciled_by_user_id, completed_at, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?5, ?10, ?5, ?5)`,
      ).bind(id, auth.actor.tenantId, auth.actor.orgId, d.financialAccountId.trim(), nowSec, d.statementBalanceMinor, d.bookBalanceMinor, differenceMinor, auth.actor.id || 'usr_cfo', status).run();
      return c.json({ ok: true, id, differenceMinor, status }, 201);
    });
}
