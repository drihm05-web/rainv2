import { handleEdgeRequest } from '../worker/handler.ts';
import type { CloudflareEnv } from '../worker/types.ts';

/**
 * Cloudflare Pages Functions catch-all handler (classic Git Pages deployments).
 * Shares the exact same Edge SSR, crawl-file, and Supabase API runtime as worker/index.ts.
 */
export async function onRequest(context: {
  request: Request;
  env: CloudflareEnv;
  waitUntil: (promise: Promise<unknown>) => void;
}): Promise<Response> {
  return handleEdgeRequest(context.request, context.env, {
    waitUntil: context.waitUntil,
  });
}
