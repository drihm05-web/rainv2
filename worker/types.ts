/**
 * Minimal Cloudflare Workers / Pages environment bindings (zero extra npm deps).
 * Configure secret values in Cloudflare Dashboard -> Settings -> Variables and Secrets.
 */

export interface CfAssetsFetcher {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

export interface CfKvNamespace {
  get(key: string, type?: 'text'): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface CfExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface CfAiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface CloudflareEnv {
  ASSETS?: CfAssetsFetcher;
  PROFILE_CACHE?: CfKvNamespace;
  AI?: CfAiBinding;

  APP_URL?: string;
  GOOGLE_PLACES_API_KEY?: string;
  GOOGLE_PLACE_ID?: string;
  GBP_SYNC_WEBHOOK_SECRET?: string;

  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_JWKS_URL?: string;
  // Legacy / alias Supabase key names (still supported automatically)
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_SERVICE_KEY?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;

  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;

  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  NOTIFICATION_WEBHOOK_URL?: string;
  NOTIFICATION_WEBHOOK_SECRET?: string;

  STUDIO_BANK_NAME?: string;
  STUDIO_BANK_ACCOUNT_NAME?: string;
  STUDIO_BANK_ACCOUNT_NUMBER?: string;
  STUDIO_BANK_BRANCH_CODE?: string;
}
