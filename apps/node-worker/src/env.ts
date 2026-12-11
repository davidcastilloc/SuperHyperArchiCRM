import { Agent } from 'agents';

/**
 * Dynamic Worker Loader binding compatible with Cloudflare Workers Loader
 * and `@cloudflare/codemode` sandbox execution.
 */
export interface WorkerLoaderBinding {
  get(id: string, callback: () => unknown): unknown;
  load?(options: unknown): Promise<unknown>;
}

/**
 * Cloudflare AI Search (AutoRAG) namespace binding.
 */
export interface AiSearchNamespaceBinding {
  get?(instanceName: string): unknown;
  [key: string]: unknown;
}

/**
 * Cloudflare native Rate Limiting binding.
 */
export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/**
 * Native Cloudflare AI Agent platform bindings configured on `@shac/node-worker`.
 */
export interface AiAgentPlatformBindings {
  LOADER?: WorkerLoaderBinding;
  AI_SEARCH?: AiSearchNamespaceBinding;
  PUBLIC_AI_RATE_LIMITER?: RateLimiterBinding;
  STAFF_COPILOT_AGENT?: DurableObjectNamespace;
  CUSTOMER_CONCIERGE_AGENT?: DurableObjectNamespace;
  AI_GATEWAY_ID?: string;
  BYOK_KEK_SECRET?: string;
}

export class StaffCopilotAgent extends Agent<
  Cloudflare.Env & AiAgentPlatformBindings
> {}

export class CustomerConciergeAgent extends Agent<
  Cloudflare.Env & AiAgentPlatformBindings
> {}

declare global {
  namespace Cloudflare {
    interface Env extends AiAgentPlatformBindings {}
  }
}
