import type { ShacD1Database } from '@shac/db-d1';
import { AppError, sha256Hex, type ExecutionContext } from '@shac/kernel';

export type ProposalBatchSummary = {
  total: number;
  succeeded: number;
  failed: number;
  errors: string[];
};

export type ProposalCommandDispatcher = (params: {
  targetCommandId: string;
  targetRecordId: string | null;
  clientMutationId: string;
  payload: Record<string, unknown>;
}) => Promise<unknown>;

export type ProposalAwareContext = ExecutionContext<ShacD1Database> & {
  proposalDispatcher?: ProposalCommandDispatcher;
};

export type ProposalExecutionOutcome = {
  disposition: 'APPROVED' | 'FAILED';
  executionStatus: 'EXECUTED' | 'FAILED' | 'PARTIAL';
  executedAt: number | null;
  executionError: string | null;
  batchSummary?: ProposalBatchSummary;
};

type ExtractedDiff =
  | { mode: 'single'; item: Record<string, unknown> }
  | { mode: 'batch'; items: unknown[] };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failedOutcome(
  executionError: string,
  batchSummary?: ProposalBatchSummary,
): ProposalExecutionOutcome {
  return {
    disposition: 'FAILED',
    executionStatus: 'FAILED',
    executedAt: null,
    executionError,
    ...(batchSummary ? { batchSummary } : {}),
  };
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return 'Proposal command execution failed';
}

function extractProposalDiff(parsed: unknown): ExtractedDiff | null {
  if (Array.isArray(parsed)) {
    return { mode: 'batch', items: parsed };
  }
  if (!isPlainRecord(parsed)) {
    return null;
  }
  if (Array.isArray(parsed.items)) {
    return { mode: 'batch', items: parsed.items };
  }
  if (isPlainRecord(parsed.after)) {
    return { mode: 'single', item: parsed.after };
  }
  return { mode: 'single', item: parsed };
}

async function deriveProposalMutationId(
  proposalId: string,
  suffix = '',
): Promise<string> {
  const raw = `prop:${proposalId}${suffix}`;
  if (raw.length <= 100) {
    return raw;
  }
  const digest = await sha256Hex(raw);
  return `prop:${digest.slice(0, 48)}${suffix}`.slice(0, 128);
}

/**
 * Executes an approved AI proposal card via the host-provided dispatcher.
 * Re-throws 403 RBAC/module-gate errors so the proposal stays PENDING.
 */
export async function executeApprovedProposal(
  ctx: ProposalAwareContext,
  proposal: {
    id: string;
    targetCommandId: string;
    targetRecordId: string | null;
    proposedDiffJson: string;
  },
  nowSec: number,
): Promise<ProposalExecutionOutcome> {
  if (!ctx.proposalDispatcher) {
    return {
      disposition: 'APPROVED',
      executionStatus: 'EXECUTED',
      executedAt: nowSec,
      executionError: null,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(proposal.proposedDiffJson);
  } catch {
    return failedOutcome('Invalid proposedDiffJson: malformed JSON');
  }

  const extracted = extractProposalDiff(parsed);
  if (!extracted) {
    return failedOutcome('Invalid proposedDiffJson: expected object or array');
  }

  if (extracted.mode === 'single') {
    const clientMutationId = await deriveProposalMutationId(proposal.id);
    try {
      await ctx.proposalDispatcher({
        targetCommandId: proposal.targetCommandId,
        targetRecordId: proposal.targetRecordId,
        clientMutationId,
        payload: extracted.item,
      });
      return {
        disposition: 'APPROVED',
        executionStatus: 'EXECUTED',
        executedAt: nowSec,
        executionError: null,
      };
    } catch (err) {
      if (err instanceof AppError && err.status === 403) {
        throw err;
      }
      return failedOutcome(formatErrorMessage(err));
    }
  }

  if (extracted.items.length === 0) {
    return failedOutcome('Empty proposal batch');
  }

  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < extracted.items.length; i += 1) {
    const rawItem = extracted.items[i];
    if (!isPlainRecord(rawItem)) {
      failed += 1;
      errors.push(`#${i}: Proposal batch item must be a JSON object`);
      continue;
    }
    const clientMutationId = await deriveProposalMutationId(proposal.id, `:${i}`);
    try {
      await ctx.proposalDispatcher({
        targetCommandId: proposal.targetCommandId,
        targetRecordId: proposal.targetRecordId,
        clientMutationId,
        payload: rawItem,
      });
      succeeded += 1;
    } catch (err) {
      if (err instanceof AppError && err.status === 403) {
        throw err;
      }
      failed += 1;
      errors.push(`#${i}: ${formatErrorMessage(err)}`);
    }
  }

  const batchSummary: ProposalBatchSummary = {
    total: extracted.items.length,
    succeeded,
    failed,
    errors,
  };

  if (succeeded === 0) {
    return failedOutcome(errors[0] ?? 'All proposal batch items failed', batchSummary);
  }

  return {
    disposition: 'APPROVED',
    executionStatus: failed > 0 ? 'PARTIAL' : 'EXECUTED',
    executedAt: nowSec,
    executionError: failed > 0 ? errors.join('; ') : null,
    batchSummary,
  };
}
