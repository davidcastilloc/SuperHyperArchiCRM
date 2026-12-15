import type { AiWorkerEnv } from '../src/env.js';

declare global {
  namespace Cloudflare {
    interface Env extends AiWorkerEnv {}
  }
}
