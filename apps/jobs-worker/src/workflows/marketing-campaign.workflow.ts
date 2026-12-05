export interface MarketingActionNode {
  readonly id: string
  readonly actionType: string
  readonly templateId?: string
  readonly payload?: Readonly<Record<string, unknown>>
}

export type MarketingCampaignStepSpec =
  | ({ readonly kind: 'action' } & MarketingActionNode)
  | {
      readonly id: string
      readonly kind: 'sleep'
      readonly duration: string
    }
  | {
      readonly id: string
      readonly kind: 'condition'
      readonly attribute: string
      readonly equals: string | number | boolean | null
      readonly thenAction?: MarketingActionNode
      readonly elseAction?: MarketingActionNode
    }

export interface MarketingCampaignWorkflowPayload {
  readonly campaignId: string
  readonly tenantId: string
  readonly organizationId?: string | null
  readonly recipientId: string
  readonly attributes: Readonly<Record<string, unknown>>
  readonly steps: readonly MarketingCampaignStepSpec[]
}

export interface CloudflareWorkflowStepRunner {
  do<TResult>(stepName: string, callback: () => Promise<TResult>): Promise<TResult>
  sleep(stepName: string, duration: string): Promise<void>
}

export type MarketingActionExecutor = (
  action: MarketingActionNode,
  context: {
    readonly campaignId: string
    readonly tenantId: string
    readonly recipientId: string
  },
) => Promise<void>

export interface MarketingCampaignWorkflowSummary {
  readonly campaignId: string
  readonly recipientId: string
  readonly completedStepIds: string[]
}

export async function runMarketingCampaignWorkflow(
  payload: MarketingCampaignWorkflowPayload,
  stepRunner: CloudflareWorkflowStepRunner,
  executeAction: MarketingActionExecutor,
): Promise<MarketingCampaignWorkflowSummary> {
  const completedStepIds: string[] = []
  const actionContext = {
    campaignId: payload.campaignId,
    tenantId: payload.tenantId,
    recipientId: payload.recipientId,
  }

  for (const node of payload.steps) {
    if (node.kind === 'sleep') {
      await stepRunner.sleep(node.id, node.duration)
      completedStepIds.push(node.id)
      continue
    }

    if (node.kind === 'action') {
      await stepRunner.do(node.id, async () => {
        await executeAction(node, actionContext)
        return { executed: node.id }
      })
      completedStepIds.push(node.id)
      continue
    }

    if (node.kind === 'condition') {
      await stepRunner.do(node.id, async () => {
        const currentValue = payload.attributes[node.attribute] ?? null
        const matched = currentValue === node.equals
        const chosenBranch = matched ? node.thenAction : node.elseAction
        if (chosenBranch) {
          await executeAction(chosenBranch, actionContext)
        }
        return { matched }
      })
      completedStepIds.push(node.id)
    }
  }

  return {
    campaignId: payload.campaignId,
    recipientId: payload.recipientId,
    completedStepIds,
  }
}
