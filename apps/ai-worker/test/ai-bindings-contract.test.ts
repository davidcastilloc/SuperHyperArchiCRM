import { env } from 'cloudflare:test';
import { DurableObject } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { CustomerConciergeAgent, StaffCopilotAgent } from '../src/index.js';

describe('T-AI-01 Cloudflare AI bindings contract', () => {
  it('exports constructible StaffCopilotAgent and CustomerConciergeAgent classes extending DurableObject', () => {
    expect(typeof StaffCopilotAgent).toBe('function');
    expect(typeof CustomerConciergeAgent).toBe('function');
    expect(StaffCopilotAgent).not.toBe(CustomerConciergeAgent);
    expect(StaffCopilotAgent.prototype).toBeInstanceOf(DurableObject);
    expect(CustomerConciergeAgent.prototype).toBeInstanceOf(DurableObject);
  });

  it('exposes AI, LOADER, AI_SEARCH, and PUBLIC_AI_RATE_LIMITER bindings on env', async () => {
    expect(env.AI).toBeDefined();
    expect(env.LOADER).toBeDefined();
    expect(typeof env.LOADER?.get).toBe('function');
    expect(env.AI_SEARCH).toBeDefined();
    expect(env.PUBLIC_AI_RATE_LIMITER).toBeDefined();

    const rateResult = await env.PUBLIC_AI_RATE_LIMITER!.limit({ key: 't-ai-01-smoke' });
    expect(rateResult).toEqual({ success: true });
  });

  it('exposes distinct STAFF_COPILOT_AGENT and CUSTOMER_CONCIERGE_AGENT Durable Object namespaces', () => {
    expect(env.STAFF_COPILOT_AGENT).toBeDefined();
    expect(env.CUSTOMER_CONCIERGE_AGENT).toBeDefined();
    expect(env.STAFF_COPILOT_AGENT).not.toBe(env.CUSTOMER_CONCIERGE_AGENT);

    const staffId = env.STAFF_COPILOT_AGENT!.idFromName('ten_1:c1');
    const conciergeId = env.CUSTOMER_CONCIERGE_AGENT!.idFromName('ten_1:c1');
    expect(staffId.toString()).not.toBe(conciergeId.toString());
  });
});
