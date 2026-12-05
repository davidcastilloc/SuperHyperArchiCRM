import { randomUUID } from 'node:crypto'
import { QUEUE_DRIVER_CONTRACT_VERSION } from '@open-mercato/queue/driver'
import type { CloudflareQueueWireMessage } from '@open-mercato/queue-provider-cloudflare'
import { StatefulCrmAgent, callable } from '../runtime/agent-base'

export type DealStage = 'discovery' | 'qualification' | 'proposal' | 'negotiation' | 'closed_won' | 'closed_lost'

export interface DealPipelineState {
  readonly tenantId: string | null
  readonly dealId: string | null
  readonly stage: DealStage
  readonly winProbability: number
  readonly daysSinceLastTouch: number
  readonly nextFollowUpAlarmAt: number | null
}

export interface EvaluateDealInput {
  readonly tenantId: string
  readonly dealId: string
  readonly stage: DealStage
  readonly amountUsd: number
  readonly daysSinceLastTouch: number
  readonly positiveSignals: number
  readonly followUpInHours?: number
}

const STAGE_BASE_SCORE: Record<DealStage, number> = {
  discovery: 20,
  qualification: 35,
  proposal: 55,
  negotiation: 72,
  closed_won: 100,
  closed_lost: 0,
}

export class DealPipelineAgent extends StatefulCrmAgent<DealPipelineState> {
  readonly initialState: DealPipelineState = {
    tenantId: null,
    dealId: null,
    stage: 'discovery',
    winProbability: 20,
    daysSinceLastTouch: 0,
    nextFollowUpAlarmAt: null,
  }

  @callable()
  async evaluateDeal(input: EvaluateDealInput): Promise<DealPipelineState> {
    const base = STAGE_BASE_SCORE[input.stage]
    const signalBoost = Math.min(20, Math.max(0, input.positiveSignals * 5))
    const inactivityPenalty = Math.min(35, Math.max(0, (input.daysSinceLastTouch - 5) * 3))
    const rawScore =
      input.stage === 'closed_won' || input.stage === 'closed_lost'
        ? base
        : base + signalBoost - inactivityPenalty
    const winProbability = Math.max(1, Math.min(99, Math.round(rawScore)))

    let nextFollowUpAlarmAt: number | null = null
    if (input.followUpInHours && input.followUpInHours > 0) {
      nextFollowUpAlarmAt = await this.scheduleAlarmInMs(input.followUpInHours * 3_600_000)
    }

    const updated: DealPipelineState = {
      tenantId: input.tenantId,
      dealId: input.dealId,
      stage: input.stage,
      winProbability,
      daysSinceLastTouch: input.daysSinceLastTouch,
      nextFollowUpAlarmAt,
    }
    this.setState(updated)
    return updated
  }

  async alarm(): Promise<void> {
    const current = this.state
    if (!current.tenantId || !current.dealId) return
    if (current.stage === 'closed_won' || current.stage === 'closed_lost') return

    if (this.env.CRM_QUEUE) {
      const wireMessage: CloudflareQueueWireMessage = {
        version: QUEUE_DRIVER_CONTRACT_VERSION,
        queueName: 'planner:deal_stalled_nudge',
        encoded: JSON.stringify({
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          payload: {
            tenantId: current.tenantId,
            dealId: current.dealId,
            stage: current.stage,
            winProbability: current.winProbability,
            daysSinceLastTouch: current.daysSinceLastTouch,
          },
        }),
      }
      await this.env.CRM_QUEUE.send(wireMessage, { contentType: 'json' })
    }
  }
}
