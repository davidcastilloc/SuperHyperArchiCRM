import {
  createProfileLoader,
  type AiConfigRpcRequest, type AiKbRpcRequest, type AiPublicRpcRequest,
  type AiRpcResponse, type AiStaffRpcRequest, type AiTextCompletionRequest, type AiWorkerRpcContract,
} from '@shac/kernel';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { handleCustomerConcierge, handleStaffCopilot, runTextCompletion } from './chat-handlers.js';
import { CustomerConciergeAgent } from './customer-concierge-agent.js';
import { toRpcFailure, type AiWorkerEnv } from './env.js';
import { handleAiConfig, handleKbRequest } from './kb-and-config-handlers.js';
import { StaffCopilotAgent } from './staff-copilot-agent.js';

export { CustomerConciergeAgent, StaffCopilotAgent };

/** Direct Service Binding RPC entrypoint for `shac-node-worker` -> `shac-ai-worker`. */
export class AiWorkerEntrypoint extends WorkerEntrypoint<AiWorkerEnv> implements AiWorkerRpcContract {
  private readonly profileLoader = createProfileLoader(0);

  async handleStaffCopilot(req: AiStaffRpcRequest): Promise<AiRpcResponse> {
    try { return await handleStaffCopilot(this.env, this.profileLoader, req); }
    catch (err) { return toRpcFailure(err); }
  }

  async handleCustomerConcierge(req: AiPublicRpcRequest): Promise<AiRpcResponse> {
    try { return await handleCustomerConcierge(this.env, this.profileLoader, req); }
    catch (err) { return toRpcFailure(err); }
  }

  async handleKbRequest(req: AiKbRpcRequest): Promise<AiRpcResponse> {
    try { return await handleKbRequest(this.env, this.profileLoader, req); }
    catch (err) { return toRpcFailure(err); }
  }

  async handleAiConfig(req: AiConfigRpcRequest): Promise<AiRpcResponse> {
    try { return await handleAiConfig(this.env, this.profileLoader, req); }
    catch (err) { return toRpcFailure(err); }
  }

  async runTextCompletion(req: AiTextCompletionRequest): Promise<AiRpcResponse<{ readonly text: string }>> {
    try { return await runTextCompletion(this.env, req); }
    catch (err) { return toRpcFailure(err); }
  }
}

export default {
  fetch(request: Request): Response {
    const url = new URL(request.url);
    if (request.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health')) {
      return Response.json({ ok: true, service: 'shac-ai-worker' }, { status: 200 });
    }
    return Response.json({ error: { code: 'NOT_FOUND', message: 'Use AI_WORKER Service Binding RPC' } }, { status: 404 });
  },
};
