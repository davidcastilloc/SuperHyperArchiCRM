declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      LOADER?: unknown;
    }
  }
}

export {};
