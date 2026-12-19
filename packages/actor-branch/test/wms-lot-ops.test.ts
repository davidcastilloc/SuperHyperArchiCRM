import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type {
  AllocateFefoResult,
  BalancesResult,
  OutboxEvent,
  QuarantineLotResult,
  TransferLotResult,
} from '../src/index.js';

interface ErrorBody {
  ok: false;
  error: { code: string; status: number; message: string; details?: Record<string, unknown> };
}

async function postDo<T>(
  stub: DurableObjectStub,
  path: string,
  body: Record<string, unknown>,
): Promise<{ status: number; data: T }> {
  const res = await stub.fetch(`https://do.internal${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as T };
}

describe('@shac/actor-branch WMS lot quarantine & bin transfer', () => {
  const baseMs = 1_760_300_000_000;

  it('quarantines and releases a lot via POST /quarantine-lot, blocking/restoring FEFO and replaying idempotently', async () => {
    const stub = env.BRANCH_DO.getByName('branch-wms-quarantine-1');
    await stub.receiveLot({
      clientMutationId: 'rcv-q-1', lotId: 'LOT-Q1', lotCode: 'L-Q1', productId: 'SKU-COLD',
      binCode: 'COLD-A1', qty: 12, unitCostMinor: 450, expiryEpochMs: baseMs + 600_000, receivedAt: baseMs,
    });

    const qRes = await postDo<QuarantineLotResult>(stub, '/quarantine-lot', {
      clientMutationId: 'mut-q-1', lotId: 'LOT-Q1', targetStatus: 'QUARANTINE',
      reason: 'Cadena de frío fuera de rango', actorUserId: 'usr_wms_1', nowEpochMs: baseMs + 10_000,
    });
    expect(qRes.status).toBe(200);
    expect(qRes.data.quarantineStatus).toBe('QUARANTINE');
    expect(qRes.data.previousStatus).toBe('RELEASED');

    const blockedAlloc = await postDo<ErrorBody>(stub, '/allocate-fefo', {
      clientMutationId: 'alloc-blocked-1', productId: 'SKU-COLD', qtyRequested: 2, nowEpochMs: baseMs + 20_000,
    });
    expect(blockedAlloc.status).toBe(409);
    expect(blockedAlloc.data.error.code).toBe('INSUFFICIENT_STOCK');

    const qReplay = await postDo<QuarantineLotResult>(stub, '/quarantine-lot', {
      clientMutationId: 'mut-q-1', lotId: 'LOT-Q1', targetStatus: 'QUARANTINE',
      reason: 'Cadena de frío fuera de rango', actorUserId: 'usr_wms_1', nowEpochMs: baseMs + 25_000,
    });
    expect(qReplay.status).toBe(200);
    expect(qReplay.data).toEqual(qRes.data);

    const rRes = await postDo<QuarantineLotResult>(stub, '/quarantine-lot', {
      clientMutationId: 'mut-r-1', lotId: 'LOT-Q1', targetStatus: 'RELEASED',
      reason: 'Inspección QA aprobada', nowEpochMs: baseMs + 30_000,
    });
    expect(rRes.status).toBe(200);
    expect(rRes.data.quarantineStatus).toBe('RELEASED');

    const allocOk = (await stub.allocateFefo({
      clientMutationId: 'alloc-ok-1', productId: 'SKU-COLD', qtyRequested: 5, nowEpochMs: baseMs + 40_000,
    })) as AllocateFefoResult;
    expect(allocOk.qtyAllocated).toBe(5);
    expect(allocOk.allocations[0]?.lotId).toBe('LOT-Q1');

    const outbox = (await stub.listOutbox(20)) as OutboxEvent[];
    const types = outbox.map((ev) => ev.eventType);
    expect(types.filter((t) => t === 'INVENTORY_LOT_QUARANTINED')).toHaveLength(1);
    expect(types.filter((t) => t === 'INVENTORY_LOT_RELEASED')).toHaveLength(1);
  });

  it('rejects releasing an expired lot (409) and missing lot (404)', async () => {
    const stub = env.BRANCH_DO.getByName('branch-wms-quarantine-err');
    await stub.receiveLot({
      clientMutationId: 'rcv-exp-1', lotId: 'LOT-EXP', productId: 'SKU-EXP', binCode: 'BIN-1',
      qty: 5, unitCostMinor: 100, expiryEpochMs: baseMs + 50_000, quarantineStatus: 'QUARANTINE', receivedAt: baseMs,
    });

    const expiredRelease = await postDo<ErrorBody>(stub, '/quarantine-lot', {
      clientMutationId: 'mut-exp-rel', lotId: 'LOT-EXP', targetStatus: 'RELEASED',
      reason: 'Intento liberar vencido', nowEpochMs: baseMs + 50_000,
    });
    expect(expiredRelease.status).toBe(409);
    expect(expiredRelease.data.error.code).toBe('EXPIRED_LOT_CANNOT_RELEASE');

    const missingLot = await postDo<ErrorBody>(stub, '/quarantine-lot', {
      clientMutationId: 'mut-missing', lotId: 'LOT-DOES-NOT-EXIST',
      targetStatus: 'QUARANTINE', reason: 'Motivo válido',
    });
    expect(missingLot.status).toBe(404);
    expect(missingLot.data.error.code).toBe('LOT_NOT_FOUND');
  });

  it('transfers integer qty between bins preserving lotId & unitCostMinor, handles partial/full zeroing and idempotency', async () => {
    const stub = env.BRANCH_DO.getByName('branch-wms-transfer-1');
    await stub.receiveLot({
      clientMutationId: 'rcv-tr-1', lotId: 'LOT-TR1', lotCode: 'L-TR1', productId: 'SKU-TR',
      binCode: 'A1-01', qty: 10, unitCostMinor: 1299, receivedAt: baseMs,
    });

    const t1 = await postDo<TransferLotResult>(stub, '/transfer-lot', {
      clientMutationId: 'tr-mut-1', lotId: 'LOT-TR1', sourceBinCode: 'A1-01', destBinCode: 'B2-04',
      qty: 4, nowEpochMs: baseMs + 5_000,
    });
    expect(t1.status).toBe(200);
    expect(t1.data.qtyTransferred).toBe(4);
    expect(t1.data.unitCostMinor).toBe(1299);
    expect(t1.data.sourceAvailableQty).toBe(6);
    expect(t1.data.destAvailableQty).toBe(4);

    const t1Replay = await postDo<TransferLotResult>(stub, '/transfer-lot', {
      clientMutationId: 'tr-mut-1', lotId: 'LOT-TR1', sourceBinCode: 'A1-01', destBinCode: 'B2-04',
      qty: 4, nowEpochMs: baseMs + 6_000,
    });
    expect(t1Replay.status).toBe(200);
    expect(t1Replay.data).toEqual(t1.data);

    const t2 = (await stub.transferLot({
      clientMutationId: 'tr-mut-2', lotId: 'LOT-TR1', sourceBinCode: 'A1-01', destBinCode: 'B2-04',
      qty: 6, nowEpochMs: baseMs + 10_000,
    })) as TransferLotResult;
    expect(t2.sourceOnHandQty).toBe(0);
    expect(t2.sourceAvailableQty).toBe(0);
    expect(t2.destOnHandQty).toBe(10);
    expect(t2.destAvailableQty).toBe(10);

    const balances = (await stub.getBalances('SKU-TR')) as BalancesResult;
    const src = balances.lots.find((l) => l.binCode === 'A1-01');
    const dst = balances.lots.find((l) => l.binCode === 'B2-04');
    expect(src?.onHandQty).toBe(0);
    expect(src?.availableQty).toBe(0);
    expect(dst?.lotId).toBe('LOT-TR1');
    expect(dst?.unitCostMinor).toBe(1299);
    expect(dst?.availableQty).toBe(10);

    const outbox = (await stub.listOutbox(20)) as OutboxEvent[];
    expect(outbox.filter((ev) => ev.eventType === 'INVENTORY_LOT_TRANSFERRED')).toHaveLength(2);
  });

  it('rejects SAME_BIN_TRANSFER (400) and INSUFFICIENT_BIN_STOCK (409)', async () => {
    const stub = env.BRANCH_DO.getByName('branch-wms-transfer-err');
    await stub.receiveLot({
      clientMutationId: 'rcv-tr-err', lotId: 'LOT-TR-ERR', productId: 'SKU-TR-ERR',
      binCode: 'BIN-X', qty: 3, unitCostMinor: 500, receivedAt: baseMs,
    });

    const sameBin = await postDo<ErrorBody>(stub, '/transfer-lot', {
      clientMutationId: 'tr-same', lotId: 'LOT-TR-ERR', sourceBinCode: 'BIN-X', destBinCode: 'BIN-X', qty: 1,
    });
    expect(sameBin.status).toBe(400);
    expect(sameBin.data.error.code).toBe('SAME_BIN_TRANSFER');

    const overQty = await postDo<ErrorBody>(stub, '/transfer-lot', {
      clientMutationId: 'tr-over', lotId: 'LOT-TR-ERR', sourceBinCode: 'BIN-X', destBinCode: 'BIN-Y', qty: 5,
    });
    expect(overQty.status).toBe(409);
    expect(overQty.data.error.code).toBe('INSUFFICIENT_BIN_STOCK');
  });

  it('deduplicates receive_lot by (product_id, variant_id, lot_code) when lotId is omitted', async () => {
    const stub = env.BRANCH_DO.getByName('branch-wms-dedup-lot');
    const r1 = await stub.receiveLot({
      clientMutationId: 'rcv-dup-1', lotCode: 'LOT-MAIN-01', productId: 'SKU-CAF-500',
      binCode: 'MAIN', qty: 20, unitCostMinor: 400, receivedAt: baseMs,
    });
    const r2 = await stub.receiveLot({
      clientMutationId: 'rcv-dup-2', lotCode: 'LOT-MAIN-01', productId: 'SKU-CAF-500',
      binCode: 'MAIN', qty: 20, unitCostMinor: 400, receivedAt: baseMs + 1_000,
    });
    expect(r2.lotId).toBe(r1.lotId);
    const snap = (await stub.getBalances('SKU-CAF-500')) as BalancesResult;
    expect(snap.lots.filter((l) => l.lotCode === 'LOT-MAIN-01')).toHaveLength(1);
    expect(snap.lots[0]?.availableQty).toBe(40);
  });
});
