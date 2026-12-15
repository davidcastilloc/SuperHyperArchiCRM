import {
  createProfileLoader,
  type AiConfigRpcRequest, type AiKbRpcRequest, type AiPublicRpcRequest,
  type AiRpcResponse, type AiStaffRpcRequest, type AiTextCompletionRequest, type AiWorkerRpcContract,
} from '@shac/kernel';
import { handleCustomerConcierge, handleStaffCopilot, runTextCompletion } from './chat-handlers.js';
import {
  executeCustomerConciergeDoTurn, MAX_CONCIERGE_TURNS, type CustomerConciergeDoState,
} from './customer-concierge-agent.js';
import { toRpcFailure, type AiWorkerEnv, type WorkerLoaderBinding } from './env.js';
import { handleAiConfig, handleKbRequest } from './kb-and-config-handlers.js';
import {
  executeStaffCopilotTurn, type StaffCopilotDoState, type StaffCopilotTurnInput,
} from './staff-copilot-agent.js';

export {
  executeCustomerConciergeDoTurn, executeStaffCopilotTurn, MAX_CONCIERGE_TURNS,
  type AiWorkerEnv, type CustomerConciergeDoState, type StaffCopilotDoState,
  type StaffCopilotTurnInput, type WorkerLoaderBinding,
};

/** Creates an in-process `AiWorkerRpcContract` shim for unit/integration tests that wrap `node-worker`. */
export function createLocalAiWorkerRpc(env: AiWorkerEnv): AiWorkerRpcContract {
  const profileLoader = createProfileLoader(0);
  return {
    async handleStaffCopilot(req: AiStaffRpcRequest): Promise<AiRpcResponse> {
      try { return await handleStaffCopilot(env, profileLoader, req); }
      catch (err) { return toRpcFailure(err); }
    },
    async handleCustomerConcierge(req: AiPublicRpcRequest): Promise<AiRpcResponse> {
      try { return await handleCustomerConcierge(env, profileLoader, req); }
      catch (err) { return toRpcFailure(err); }
    },
    async handleKbRequest(req: AiKbRpcRequest): Promise<AiRpcResponse> {
      try { return await handleKbRequest(env, profileLoader, req); }
      catch (err) { return toRpcFailure(err); }
    },
    async handleAiConfig(req: AiConfigRpcRequest): Promise<AiRpcResponse> {
      try { return await handleAiConfig(env, profileLoader, req); }
      catch (err) { return toRpcFailure(err); }
    },
    async runTextCompletion(req: AiTextCompletionRequest): Promise<AiRpcResponse<{ readonly text: string }>> {
      try { return await runTextCompletion(env, req); }
      catch (err) { return toRpcFailure(err); }
    },
  };
}
