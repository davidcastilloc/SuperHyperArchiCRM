import { AppError } from '@shac/kernel';
import { z } from 'zod';
import {
  checkIdempotencySync,
  hashCommandPayload,
  insertOutboxEventSync,
  parseInput,
  recordIdempotencySync,
} from './idempotency.js';

export const quarantineLotInputSchema = z.object({
  clientMutationId: z.string().min(1),
  lotId: z.string().min(1),
  targetStatus: z.enum(['RELEASED', 'QUARANTINE']),
  reason: z.string().trim().min(3).max(500),
  actorUserId: z.string().min(1).optional(),
  nowEpochMs: z.number().int().nonnegative().optional(),
});
export type QuarantineLotInput = z.input<typeof quarantineLotInputSchema>;

export interface QuarantineLotResult {
  ok: true;
  clientMutationId: string;
  lotId: string;
  lotCode: string;
  productId: string;
  variantId: string;
  previousStatus: string;
  quarantineStatus: 'RELEASED' | 'QUARANTINE';
  reason: string;
  expiryEpochMs: number | null;
  outboxSeqId: number;
  updatedAtMs: number;
}

export const transferLotInputSchema = z.object({
  clientMutationId: z.string().min(1),
  lotId: z.string().min(1),
  productId: z.string().min(1).optional(),
  variantId: z.string().min(1).optional(),
  sourceBinCode: z.string().trim().min(1),
  destBinCode: z.string().trim().min(1),
  qty: z.number().int().safe().positive(),
  reason: z.string().trim().min(1).max(500).optional(),
  actorUserId: z.string().min(1).optional(),
  nowEpochMs: z.number().int().nonnegative().optional(),
});
export type TransferLotInput = z.input<typeof transferLotInputSchema>;

export interface TransferLotResult {
  ok: true;
  clientMutationId: string;
  lotId: string;
  lotCode: string;
  productId: string;
  variantId: string;
  sourceBinCode: string;
  destBinCode: string;
  qtyTransferred: number;
  unitCostMinor: number;
  sourceOnHandQty: number;
  sourceAvailableQty: number;
  destOnHandQty: number;
  destAvailableQty: number;
  outboxSeqId: number;
  transferredAtMs: number;
}

type LotRow = {
  lot_id: string;
  lot_code: string;
  product_id: string;
  variant_id: string;
  quarantine_status: string;
  expiry_epoch_ms: number | null;
};

function findLotOrThrow(sql: SqlStorage, lotId: string): LotRow {
  const lot = sql
    .exec<LotRow>(
      `SELECT lot_id, lot_code, product_id, variant_id, quarantine_status, expiry_epoch_ms
       FROM hot_inventory_lots WHERE lot_id = ? LIMIT 1`,
      lotId,
    )
    .toArray()[0];
  if (!lot) throw new AppError('LOT_NOT_FOUND', 404, `Lot ${lotId} not found`);
  return lot;
}

/**
 * Transitions a lot between RELEASED and QUARANTINE with expiry guard, idempotency, and outbox emission.
 */
export function quarantineLotInTx(sql: SqlStorage, rawInput: QuarantineLotInput): QuarantineLotResult {
  const input = parseInput(quarantineLotInputSchema, rawInput);
  const commandId = 'branch.inventory.quarantine_lot';
  const requestHash = hashCommandPayload(commandId, {
    lotId: input.lotId,
    targetStatus: input.targetStatus,
    reason: input.reason,
    actorUserId: input.actorUserId ?? null,
  });
  const replay = checkIdempotencySync<QuarantineLotResult>(sql, input.clientMutationId, commandId, requestHash);
  if (replay) return replay;

  const nowMs = input.nowEpochMs ?? Date.now();
  const lot = findLotOrThrow(sql, input.lotId);
  if (input.targetStatus === 'RELEASED' && lot.expiry_epoch_ms !== null && lot.expiry_epoch_ms <= nowMs) {
    throw new AppError('EXPIRED_LOT_CANNOT_RELEASE', 409, `Lot ${input.lotId} is expired and cannot be released`, {
      lotId: input.lotId,
      expiryEpochMs: lot.expiry_epoch_ms,
      nowEpochMs: nowMs,
    });
  }

  sql.exec(`UPDATE hot_inventory_lots SET quarantine_status = ? WHERE lot_id = ?`, input.targetStatus, input.lotId);
  const eventType = input.targetStatus === 'QUARANTINE' ? 'INVENTORY_LOT_QUARANTINED' : 'INVENTORY_LOT_RELEASED';
  const outboxSeqId = insertOutboxEventSync(sql, {
    eventType,
    aggregateId: input.lotId,
    payload: {
      clientMutationId: input.clientMutationId, lotId: lot.lot_id, lotCode: lot.lot_code,
      productId: lot.product_id, variantId: lot.variant_id, previousStatus: lot.quarantine_status,
      quarantineStatus: input.targetStatus, reason: input.reason, actorUserId: input.actorUserId ?? null,
    },
    nowMs,
  });

  const result: QuarantineLotResult = {
    ok: true, clientMutationId: input.clientMutationId, lotId: lot.lot_id, lotCode: lot.lot_code,
    productId: lot.product_id, variantId: lot.variant_id, previousStatus: lot.quarantine_status,
    quarantineStatus: input.targetStatus, reason: input.reason, expiryEpochMs: lot.expiry_epoch_ms,
    outboxSeqId, updatedAtMs: nowMs,
  };
  recordIdempotencySync(sql, {
    clientMutationId: input.clientMutationId, commandId, requestHash, responseStatus: 200,
    responseJson: JSON.stringify(result), nowMs,
  });
  return result;
}

/**
 * Atomically transfers integer lot quantity from sourceBinCode to destBinCode preserving unitCostMinor.
 */
export function transferLotInTx(sql: SqlStorage, rawInput: TransferLotInput): TransferLotResult {
  const input = parseInput(transferLotInputSchema, rawInput);
  if (input.sourceBinCode === input.destBinCode) {
    throw new AppError('SAME_BIN_TRANSFER', 400, 'sourceBinCode and destBinCode must be different');
  }

  const commandId = 'branch.inventory.transfer_lot';
  const requestHash = hashCommandPayload(commandId, {
    lotId: input.lotId, productId: input.productId ?? null, variantId: input.variantId ?? null,
    sourceBinCode: input.sourceBinCode, destBinCode: input.destBinCode, qty: input.qty,
    reason: input.reason ?? null, actorUserId: input.actorUserId ?? null,
  });
  const replay = checkIdempotencySync<TransferLotResult>(sql, input.clientMutationId, commandId, requestHash);
  if (replay) return replay;

  const nowMs = input.nowEpochMs ?? Date.now();
  const lot = findLotOrThrow(sql, input.lotId);
  if ((input.productId && input.productId !== lot.product_id) || (input.variantId && input.variantId !== lot.variant_id)) {
    throw new AppError('LOT_CONFLICT', 409, `lotId ${input.lotId} belongs to a different product or variant`);
  }

  const src = sql
    .exec<{ on_hand_qty: number; available_qty: number; unit_cost_minor: number }>(
      `SELECT on_hand_qty, available_qty, unit_cost_minor FROM hot_bin_balances
       WHERE product_id = ? AND variant_id = ? AND bin_code = ? AND lot_id = ? LIMIT 1`,
      lot.product_id, lot.variant_id, input.sourceBinCode, input.lotId,
    )
    .toArray()[0];

  if (!src || src.available_qty < input.qty || src.on_hand_qty < input.qty) {
    throw new AppError('INSUFFICIENT_BIN_STOCK', 409, `Insufficient stock in bin ${input.sourceBinCode} for lot ${input.lotId}`, {
      lotId: input.lotId, sourceBinCode: input.sourceBinCode, requestedQty: input.qty, availableQty: src?.available_qty ?? 0,
    });
  }

  const updSrc = sql
    .exec<{ on_hand_qty: number; available_qty: number }>(
      `UPDATE hot_bin_balances SET on_hand_qty = on_hand_qty - ?, available_qty = available_qty - ?, updated_at = ?
       WHERE product_id = ? AND variant_id = ? AND bin_code = ? AND lot_id = ? AND on_hand_qty >= ? AND available_qty >= ?
       RETURNING on_hand_qty, available_qty`,
      input.qty, input.qty, nowMs, lot.product_id, lot.variant_id, input.sourceBinCode, input.lotId, input.qty, input.qty,
    )
    .toArray()[0];
  if (!updSrc) throw new AppError('INSUFFICIENT_BIN_STOCK', 409, 'Source bin balance guard failed');

  const updDst = sql
    .exec<{ on_hand_qty: number; available_qty: number; unit_cost_minor: number }>(
      `INSERT INTO hot_bin_balances (
         product_id, variant_id, bin_code, lot_id, on_hand_qty, reserved_qty, available_qty, unit_cost_minor, updated_at
       ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT (product_id, variant_id, bin_code, lot_id) DO UPDATE SET
         on_hand_qty = hot_bin_balances.on_hand_qty + excluded.on_hand_qty,
         available_qty = hot_bin_balances.available_qty + excluded.available_qty,
         unit_cost_minor = excluded.unit_cost_minor, updated_at = excluded.updated_at
       RETURNING on_hand_qty, available_qty, unit_cost_minor`,
      lot.product_id, lot.variant_id, input.destBinCode, input.lotId, input.qty, input.qty, src.unit_cost_minor, nowMs,
    )
    .one();

  const outboxSeqId = insertOutboxEventSync(sql, {
    eventType: 'INVENTORY_LOT_TRANSFERRED',
    aggregateId: input.lotId,
    payload: {
      clientMutationId: input.clientMutationId,
      lotId: lot.lot_id, lotCode: lot.lot_code, productId: lot.product_id, variantId: lot.variant_id,
      sourceBinCode: input.sourceBinCode, destBinCode: input.destBinCode, qtyTransferred: input.qty,
      unitCostMinor: updDst.unit_cost_minor, reason: input.reason ?? null, actorUserId: input.actorUserId ?? null,
    },
    nowMs,
  });

  const result: TransferLotResult = {
    ok: true, clientMutationId: input.clientMutationId, lotId: lot.lot_id, lotCode: lot.lot_code,
    productId: lot.product_id, variantId: lot.variant_id, sourceBinCode: input.sourceBinCode, destBinCode: input.destBinCode,
    qtyTransferred: input.qty, unitCostMinor: updDst.unit_cost_minor, sourceOnHandQty: updSrc.on_hand_qty,
    sourceAvailableQty: updSrc.available_qty, destOnHandQty: updDst.on_hand_qty, destAvailableQty: updDst.available_qty,
    outboxSeqId, transferredAtMs: nowMs,
  };
  recordIdempotencySync(sql, {
    clientMutationId: input.clientMutationId, commandId, requestHash, responseStatus: 200,
    responseJson: JSON.stringify(result), nowMs,
  });
  return result;
}
