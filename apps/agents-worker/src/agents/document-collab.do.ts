import { DurableObject } from 'cloudflare:workers'
import type { OpenMercatoCloudflareEnv } from '@open-mercato/cloudflare-runtime'
import type { AgentSqlStateContext } from '../runtime/agent-base'

export interface StoredCollabUpdate {
  readonly seq: number
  readonly senderId: string
  readonly updateBase64: string
  readonly createdAt: string
}

export class DocumentCollabDO extends DurableObject<OpenMercatoCloudflareEnv> {
  constructor(
    ctx: AgentSqlStateContext,
    env: OpenMercatoCloudflareEnv,
  ) {
    super(ctx, env)
    void this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS collab_updates (
          seq INTEGER PRIMARY KEY,
          sender_id TEXT NOT NULL,
          update_base64 TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `)
    })
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'POST' && url.pathname === '/updates') {
      let body: { senderId?: unknown; updateBase64?: unknown }
      try {
        body = (await request.json()) as { senderId?: unknown; updateBase64?: unknown }
      } catch {
        return Response.json({ error: 'Invalid JSON payload' }, { status: 400 })
      }
      const senderId = typeof body.senderId === 'string' ? body.senderId.trim() : ''
      const updateBase64 = typeof body.updateBase64 === 'string' ? body.updateBase64.trim() : ''
      if (!senderId || !updateBase64) {
        return Response.json({ error: 'Missing senderId or updateBase64' }, { status: 400 })
      }
      const maxRows = [
        ...this.ctx.storage.sql.exec<{ max_seq: number }>(
          'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM collab_updates',
        ),
      ]
      const seq = Number(maxRows[0]?.max_seq ?? 0) + 1
      const createdAt = new Date().toISOString()
      this.ctx.storage.sql.exec(
        'INSERT INTO collab_updates (seq, sender_id, update_base64, created_at) VALUES (?, ?, ?, ?)',
        seq,
        senderId,
        updateBase64,
        createdAt,
      )
      return Response.json({ seq, createdAt }, { status: 201 })
    }

    if (request.method === 'GET' && url.pathname === '/updates') {
      const afterSeqRaw = url.searchParams.get('afterSeq') ?? '0'
      const afterSeq = Number.parseInt(afterSeqRaw, 10)
      const safeAfterSeq = Number.isFinite(afterSeq) && afterSeq >= 0 ? afterSeq : 0

      const rows = [
        ...this.ctx.storage.sql.exec<{
          seq: number
          sender_id: string
          update_base64: string
          created_at: string
        }>(
          'SELECT seq, sender_id, update_base64, created_at FROM collab_updates WHERE seq > ? ORDER BY seq ASC',
          safeAfterSeq,
        ),
      ]
      const updates: StoredCollabUpdate[] = rows.map((row) => ({
        seq: Number(row.seq),
        senderId: String(row.sender_id),
        updateBase64: String(row.update_base64),
        createdAt: String(row.created_at),
      }))
      return Response.json({ updates })
    }

    return Response.json({ error: 'Not Found' }, { status: 404 })
  }
}
