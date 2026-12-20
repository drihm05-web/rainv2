import { handleEdgeRequest } from './handler.ts';
import type { CfExecutionContext, CloudflareEnv } from './types.ts';

/**
 * Cloudflare Workers + Static Assets entrypoint (wrangler.toml main).
 * Ensures runtime variables & secrets can be attached in Cloudflare Dashboard.
 */
export default {
  async fetch(
    request: Request,
    env: CloudflareEnv,
    ctx: CfExecutionContext
  ): Promise<Response> {
    return handleEdgeRequest(request, env, ctx);
  },
};
