import { WorkerEntrypoint } from 'cloudflare:workers';

/** Minimal RPC mock of `shac-node-worker` for `StaffCopilotAgent` DO tests in `apps/ai-worker`. */
export class NodeWorkerCommandEntrypoint extends WorkerEntrypoint {
  async executeStaffGreenCommand(req) {
    if (req.commandId !== 'customers.parties.list') {
      return { ok: false, status: 404, code: 'COMMAND_NOT_FOUND', message: `Unsupported mock command: ${req.commandId}` };
    }
    const rawLimit = typeof req.args?.limit === 'number' ? req.args.limit : 20;
    const limit = Math.max(1, Math.min(50, Math.trunc(rawLimit)));
    const rows = await this.env.DB.prepare(
      'SELECT id, tenant_id AS tenantId, org_id AS orgId, display_name AS displayName FROM crm_parties WHERE tenant_id = ?1 AND org_id = ?2 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT ?3',
    ).bind(req.actor.tenantId, req.actor.orgId, limit).all();
    return { ok: true, status: 200, data: { items: rows.results ?? [] } };
  }

  async queryPublicStock() {
    return {};
  }
}

export default {
  fetch() {
    return new Response('ok');
  },
};
