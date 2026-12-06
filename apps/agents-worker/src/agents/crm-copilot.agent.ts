import { StatefulCrmAgent, callable } from '../runtime/agent-base'
import {
  authorizeAgentToolFeatures,
  getActiveAgentToolRegistry,
} from '../runtime/tool-port'

export interface CopilotMessage {
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly createdAt: string
}

export interface CrmCopilotState {
  readonly messages: readonly CopilotMessage[]
  readonly activeStreamId: string | null
}

export interface ListAuthorizedToolsInput {
  readonly grantedFeatures: readonly string[]
  readonly unrestricted?: boolean
}

export interface ResumeStreamInput {
  readonly streamId: string
  readonly afterSeq: number
}

export interface ResumedStreamResult {
  readonly streamId: string
  readonly chunks: Array<{ seq: number; delta: string }>
  readonly text: string
}

export class CrmCopilotAgent extends StatefulCrmAgent<CrmCopilotState> {
  readonly initialState: CrmCopilotState = {
    messages: [],
    activeStreamId: null,
  }

  protected override initializeCustomSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS copilot_stream_chunks (
        stream_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        delta TEXT NOT NULL,
        PRIMARY KEY (stream_id, seq)
      )
    `)
  }

  async appendStreamChunks(streamId: string, deltas: readonly string[]): Promise<void> {
    const maxRows = [
      ...this.ctx.storage.sql.exec<{ max_seq: number }>(
        'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM copilot_stream_chunks WHERE stream_id = ?',
        streamId,
      ),
    ]
    let seq = Number(maxRows[0]?.max_seq ?? 0) + 1
    for (const delta of deltas) {
      this.ctx.storage.sql.exec(
        'INSERT INTO copilot_stream_chunks (stream_id, seq, delta) VALUES (?, ?, ?)',
        streamId,
        seq,
        delta,
      )
      seq += 1
    }
    this.setState({
      ...this.state,
      activeStreamId: streamId,
    })
  }

  @callable()
  listAuthorizedTools(input: ListAuthorizedToolsInput): string[] {
    const authorizedNames: string[] = []
    const registry = getActiveAgentToolRegistry()
    for (const [toolName, definition] of registry.getTools().entries()) {
      const required = definition.requiredFeatures ?? []
      const allowed = authorizeAgentToolFeatures(required, {
        grantedFeatures: input.grantedFeatures,
        unrestricted: input.unrestricted,
      })
      if (allowed) {
        authorizedNames.push(toolName)
      }
    }
    return authorizedNames.sort((left, right) => left.localeCompare(right))
  }

  @callable()
  resumeStream(input: ResumeStreamInput): ResumedStreamResult {
    const rows = [
      ...this.ctx.storage.sql.exec<{ seq: number; delta: string }>(
        'SELECT seq, delta FROM copilot_stream_chunks WHERE stream_id = ? AND seq > ? ORDER BY seq ASC',
        input.streamId,
        input.afterSeq,
      ),
    ]
    const chunks = rows.map((row) => ({ seq: Number(row.seq), delta: String(row.delta) }))
    return {
      streamId: input.streamId,
      chunks,
      text: chunks.map((chunk) => chunk.delta).join(''),
    }
  }

  @callable()
  appendUserTurn(input: { content: string }): CrmCopilotState {
    const nextMessage: CopilotMessage = {
      role: 'user',
      content: input.content,
      createdAt: new Date().toISOString(),
    }
    const nextState: CrmCopilotState = {
      ...this.state,
      messages: [...this.state.messages, nextMessage],
    }
    this.setState(nextState)
    return nextState
  }
}
