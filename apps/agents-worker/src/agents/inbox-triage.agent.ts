import { WorkflowEntrypoint } from 'cloudflare:workers'
import { randomUUID } from 'node:crypto'
import type { OpenMercatoCloudflareEnv } from '@open-mercato/cloudflare-runtime'
import { QUEUE_DRIVER_CONTRACT_VERSION } from '@open-mercato/queue/driver'
import type { CloudflareQueueWireMessage } from '@open-mercato/queue-provider-cloudflare'
import { StatefulCrmAgent, callable } from '../runtime/agent-base'

export type InboxIntent = 'quote_request' | 'support' | 'billing' | 'general'
export type InboxUrgency = 'high' | 'normal' | 'low'
export type InboxTriageStatus =
  | 'idle'
  | 'awaiting_human_approval'
  | 'auto_replied'
  | 'approved_and_queued'
  | 'rejected'

export interface InboxTriageState {
  readonly tenantId: string | null
  readonly threadId: string | null
  readonly senderEmail: string | null
  readonly intent: InboxIntent
  readonly urgency: InboxUrgency
  readonly status: InboxTriageStatus
  readonly proposedDraft: string | null
  readonly reviewedBy: string | null
}

export interface TriageInboundMessageInput {
  readonly tenantId: string
  readonly threadId: string
  readonly senderEmail: string
  readonly subject: string
  readonly body: string
}

function classifyDeterministically(subject: string, body: string): {
  intent: InboxIntent
  urgency: InboxUrgency
  requiresHumanApproval: boolean
} {
  const combined = `${subject} ${body}`.toLowerCase()
  const isQuote =
    combined.includes('cotiza')
    || combined.includes('quote')
    || combined.includes('descuento')
    || combined.includes('discount')
    || combined.includes('licencia')
    || combined.includes('propuesta')
  const isSupport =
    combined.includes('error') || combined.includes('caido') || combined.includes('incidente')
  const isBilling = combined.includes('factura') || combined.includes('invoice')
  const isUrgent =
    combined.includes('urgente') || combined.includes('hoy') || combined.includes('urgent')

  const intent: InboxIntent = isQuote
    ? 'quote_request'
    : isSupport
      ? 'support'
      : isBilling
        ? 'billing'
        : 'general'
  const urgency: InboxUrgency = isUrgent || isQuote ? 'high' : 'normal'
  return {
    intent,
    urgency,
    requiresHumanApproval: intent === 'quote_request' || urgency === 'high',
  }
}

export class InboxOpsTriageAgent extends StatefulCrmAgent<InboxTriageState> {
  readonly initialState: InboxTriageState = {
    tenantId: null,
    threadId: null,
    senderEmail: null,
    intent: 'general',
    urgency: 'normal',
    status: 'idle',
    proposedDraft: null,
    reviewedBy: null,
  }

  async triageInboundMessage(input: TriageInboundMessageInput): Promise<InboxTriageState> {
    const classification = classifyDeterministically(input.subject, input.body)
    const draft =
      classification.intent === 'quote_request'
        ? `Hola (${input.senderEmail}), hemos preparado un borrador de propuesta comercial para revisión ejecutiva.`
        : `Hola (${input.senderEmail}), recibimos tu mensaje sobre "${input.subject}".`

    const nextState: InboxTriageState = {
      tenantId: input.tenantId,
      threadId: input.threadId,
      senderEmail: input.senderEmail,
      intent: classification.intent,
      urgency: classification.urgency,
      status: classification.requiresHumanApproval ? 'awaiting_human_approval' : 'auto_replied',
      proposedDraft: draft,
      reviewedBy: null,
    }

    this.setState(nextState)
    return nextState
  }

  @callable()
  async approveDraft(input: { reviewerId: string; editedBody?: string }): Promise<InboxTriageState> {
    if (this.state.status !== 'awaiting_human_approval') {
      throw new Error('[internal] Inbox draft is not awaiting human approval')
    }
    const finalBody = input.editedBody?.trim() || this.state.proposedDraft || ''

    if (this.env.CRM_QUEUE) {
      const wireMessage: CloudflareQueueWireMessage = {
        version: QUEUE_DRIVER_CONTRACT_VERSION,
        queueName: 'inbox_ops:send_approved_reply',
        encoded: JSON.stringify({
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          payload: {
            tenantId: this.state.tenantId,
            threadId: this.state.threadId,
            recipientEmail: this.state.senderEmail,
            reviewerId: input.reviewerId,
            body: finalBody,
          },
        }),
      }
      await this.env.CRM_QUEUE.send(wireMessage, { contentType: 'json' })
    }

    const updated: InboxTriageState = {
      ...this.state,
      status: 'approved_and_queued',
      proposedDraft: finalBody,
      reviewedBy: input.reviewerId,
    }
    this.setState(updated)
    return updated
  }

  @callable()
  rejectDraft(input: { reviewerId: string; reason?: string }): InboxTriageState {
    void input.reason
    const updated: InboxTriageState = {
      ...this.state,
      status: 'rejected',
      reviewedBy: input.reviewerId,
    }
    this.setState(updated)
    return updated
  }
}

export class InboxEnrichmentWorkflow extends WorkflowEntrypoint<
  OpenMercatoCloudflareEnv,
  TriageInboundMessageInput
> {
  override async run(
    event: { readonly payload: TriageInboundMessageInput },
    step: { do<TResult>(name: string, fn: () => Promise<TResult>): Promise<TResult> },
  ) {
    const classification = await step.do('classify-inbound-thread', async () =>
      classifyDeterministically(event.payload.subject, event.payload.body),
    )
    return {
      threadId: event.payload.threadId,
      ...classification,
    }
  }
}
