import { BUSINESS_CONFIG } from '../src/config/business.ts';
import type {
  AdminBookingView,
  AuditLogEntry,
  BlockedSlot,
  BookingStatus,
  ClientAccountProfile,
  DisclosureFormRecord,
  GoogleBusinessProfileData,
  GoogleReview,
  HealedPhotoSubmission,
} from '../src/types/studio.ts';
import { DEFAULT_CMS_CONTENT } from '../src/config/defaultCms.ts';
import type { CmsContent } from '../src/types/cms.ts';
import { redactPublicCms, sanitizeCmsContent } from '../server/cmsSanitize.ts';
import { dispatchStudioNotification } from '../server/notifications.ts';
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildMarkdownPage,
  buildRobotsTxt,
  buildSecurityTxt,
  buildSitemapXml,
  getCanonicalRedirect,
  getRouteStatusCode,
  getSecurityHeaders,
  injectSsrHtml,
  resolveCanonicalBaseUrl,
  wantsMarkdownResponse,
} from '../server/ssr.ts';
import type { CfExecutionContext, CloudflareEnv } from './types.ts';

const CMS_CACHE_KEY = 'cms_content_v1';
const CLIENT_ACCOUNTS_KV_KEY = '__client_accounts_v1';
const DISCLOSURES_KV_KEY = '__disclosures_v1';
const HEALED_KV_KEY = '__healed_submissions_v1';

const EDGE_CMS_CACHE_URL = 'https://rainsmilesink.co.za/__edge_cache/cms_v2';
const EDGE_PROFILE_CACHE_URL = 'https://rainsmilesink.co.za/__edge_cache/profile_v2';
const EDGE_SSR_HTML_CACHE_PREFIX = 'https://rainsmilesink.co.za/__edge_ssr_html_v2';
const PUBLIC_SSR_CACHE_ROUTES = new Set([
  '/',
  '/styles',
  '/about',
  '/contact',
  '/aftercare',
  '/healing-timeline',
  '/faq',
  '/privacy-policy',
  '/terms',
]);

const BOOKING_REF_REGEX = /^Tattoo-\d{6}$/i;
const edgeTrackLookupHits = new Map<string, number[]>();

function isEdgePrivateRoute(pathname: string): boolean {
  return (
    pathname === '/track' ||
    pathname.startsWith('/track/') ||
    pathname === '/account' ||
    pathname.startsWith('/account/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  );
}

function checkEdgeTrackRateLimit(request: Request): boolean {
  const ip =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const recent = (edgeTrackLookupHits.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 15) {
    edgeTrackLookupHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  edgeTrackLookupHits.set(ip, recent);
  return true;
}

async function isAuthorizedForEdgeBooking(
  request: Request,
  env: CloudflareEnv,
  booking: AdminBookingView,
  suppliedEmail?: string | null
): Promise<boolean> {
  const adminSession = await getAdminSession(request, env);
  if (adminSession) return true;

  const cookies = parseCookies(request.headers.get('cookie'));
  const clientSession = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
  if (
    clientSession &&
    ((booking.clientId && booking.clientId === clientSession.clientId) ||
      booking.clientEmail.toLowerCase() === clientSession.email.toLowerCase())
  ) {
    return true;
  }

  const candidate = (suppliedEmail || '').trim().toLowerCase();
  if (candidate && booking.clientEmail) {
    return timingSafeEqualStr(candidate, booking.clientEmail.trim().toLowerCase());
  }
  return false;
}

let memCmsCache: { data: CmsContent; expiresAt: number } | null = null;
let memProfileCache: { data: GoogleBusinessProfileData; expiresAt: number } | null = null;

function getEdgeCacheStorage(): Cache | null {
  try {
    const c = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
    return c?.default || null;
  } catch {
    return null;
  }
}

async function readEdgeCacheJson<T>(url: string): Promise<T | null> {
  const cache = getEdgeCacheStorage();
  if (!cache) return null;
  try {
    const hit = await cache.match(url);
    if (!hit) return null;
    return (await hit.json()) as T;
  } catch {
    return null;
  }
}

function writeEdgeCacheJson(
  url: string,
  payload: unknown,
  ttlSeconds: number,
  ctx?: CfExecutionContext
): void {
  const cache = getEdgeCacheStorage();
  if (!cache) return;
  const res = new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${ttlSeconds}`,
    },
  });
  const p = cache.put(url, res).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(p);
}

async function purgeEdgePublicHtmlCaches(
  ctx?: CfExecutionContext,
  includeCmsCacheUrl = true
): Promise<void> {
  const cache = getEdgeCacheStorage();
  if (!cache) return;
  const ops = [
    ...(includeCmsCacheUrl ? [cache.delete(EDGE_CMS_CACHE_URL).catch(() => {})] : []),
    ...Array.from(PUBLIC_SSR_CACHE_ROUTES).map((route) =>
      cache.delete(`${EDGE_SSR_HTML_CACHE_PREFIX}${route}`).catch(() => {})
    ),
  ];
  const all = Promise.all(ops);
  if (ctx?.waitUntil) ctx.waitUntil(all);
  else await all;
}

function fetchWithTimeout(input: string, init: RequestInit = {}, ms = 1500): Promise<Response> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  return fetch(input, ctrl ? { ...init, signal: ctrl.signal } : init).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const SESSION_COOKIE_NAME = 'rsi_admin_session';
const CLIENT_SESSION_COOKIE_NAME = 'rsi_client_session';
const CONSENT_COOKIE_NAME = 'rsi_consent_pref';
const PROFILE_CACHE_KEY = 'google_profile_v1';
const PROFILE_CACHE_TTL_SECONDS = 18 * 60 * 60; // 18 hours
const MAX_FILE_BYTES = BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

// Consistent session secret across edge isolates when SESSION_SECRET env var is unset
let ephemeralSecret: string | null = null;
async function getSessionSecret(env: CloudflareEnv): Promise<string> {
  if (env.SESSION_SECRET && env.SESSION_SECRET.trim().length >= 16) {
    return env.SESSION_SECRET.trim();
  }
  if (ephemeralSecret) return ephemeralSecret;

  const serverRoot =
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || env.ADMIN_PASSWORD || '').trim();
  if (serverRoot.length >= 12) {
    const key = await crypto.subtle.importKey(
      'raw',
      ENCODER.encode(serverRoot),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const derived = await crypto.subtle.sign(
      'HMAC',
      key,
      ENCODER.encode('rainsmiles-worker-session-secret-v1')
    );
    ephemeralSecret = bytesToBase64Url(new Uint8Array(derived));
    return ephemeralSecret;
  }

  if (env.PROFILE_CACHE) {
    const kvSecret = await env.PROFILE_CACHE.get('__session_secret_v1').catch(() => null);
    if (kvSecret && kvSecret.length >= 32) {
      ephemeralSecret = kvSecret;
      return ephemeralSecret;
    }
  }

  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  ephemeralSecret = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (env.PROFILE_CACHE) {
    await env.PROFILE_CACHE.put('__session_secret_v1', ephemeralSecret).catch(() => {});
  }
  return ephemeralSecret;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const binary = atob(input.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function base64ToBytes(input: string): Uint8Array {
  const clean = input.includes(',') ? input.split(',')[1] ?? '' : input;
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = ENCODER.encode(a);
  const bb = ENCODER.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i]! ^ bb[i]!;
  }
  return diff === 0;
}

async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    ENCODER.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, ENCODER.encode(data));
  return bytesToBase64Url(new Uint8Array(sig));
}

interface SessionPayload {
  email: string;
  role: 'admin' | 'artist';
  exp: number;
}

async function signSessionToken(
  env: CloudflareEnv,
  email: string,
  role: 'admin' | 'artist',
  ttlHours = 12
): Promise<string> {
  const payload: SessionPayload = {
    email,
    role,
    exp: Date.now() + ttlHours * 60 * 60 * 1000,
  };
  const encoded = bytesToBase64Url(ENCODER.encode(JSON.stringify(payload)));
  const secret = await getSessionSecret(env);
  const sig = await hmacSign(secret, encoded);
  return `${encoded}.${sig}`;
}

async function verifySessionToken(
  env: CloudflareEnv,
  token: string | null | undefined
): Promise<SessionPayload | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const secret = await getSessionSecret(env);
  const expected = await hmacSign(secret, encoded);
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const parsed = JSON.parse(DECODER.decode(base64UrlToBytes(encoded))) as SessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!parsed.email || (parsed.role !== 'admin' && parsed.role !== 'artist')) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function makeCookie(name: string, value: string, maxAgeSeconds: number): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ].join('; ');
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      ...extraHeaders,
    },
  });
}

function hasValidCsrfOrigin(request: Request): boolean {
  if (request.headers.get('x-requested-with') === 'RainSmilesStudio') return true;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const expectedHost =
    request.headers.get('x-forwarded-host') || new URL(request.url).host;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

async function getAdminSession(
  request: Request,
  env: CloudflareEnv
): Promise<SessionPayload | null> {
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE_NAME];
  if (token) {
    const verified = await verifySessionToken(env, token);
    if (verified) return verified;
  }
  const auth = request.headers.get('authorization');
  if (auth && auth.startsWith('Bearer ')) {
    return verifySessionToken(env, auth.slice(7).trim());
  }
  return null;
}

function getBaseUrl(request: Request, env: CloudflareEnv): string {
  return resolveCanonicalBaseUrl({
    rawUrl: request.url,
    hostHeader: request.headers.get('host'),
    forwardedHostHeader: request.headers.get('x-forwarded-host'),
    forwardedProtoHeader: request.headers.get('x-forwarded-proto'),
    configuredAppUrl: env.APP_URL,
  });
}

interface ClientSessionPayload {
  clientId: string;
  email: string;
  exp: number;
}

async function signClientSessionToken(
  env: CloudflareEnv,
  clientId: string,
  email: string,
  ttlDays = 14
): Promise<string> {
  const payload: ClientSessionPayload = {
    clientId,
    email,
    exp: Date.now() + ttlDays * 24 * 60 * 60 * 1000,
  };
  const encoded = bytesToBase64Url(ENCODER.encode(JSON.stringify(payload)));
  const secret = await getSessionSecret(env);
  const sig = await hmacSign(secret, `client:${encoded}`);
  return `${encoded}.${sig}`;
}

async function verifyClientSessionToken(
  env: CloudflareEnv,
  token: string | null | undefined
): Promise<ClientSessionPayload | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const secret = await getSessionSecret(env);
  const expected = await hmacSign(secret, `client:${encoded}`);
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const parsed = JSON.parse(DECODER.decode(base64UrlToBytes(encoded))) as ClientSessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!parsed.clientId || !parsed.email) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface ClientPasswordResetPayload {
  clientId: string;
  email: string;
  pwfp: string;
  exp: number;
}

async function fingerprintEdgePasswordHash(passwordHash: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', ENCODER.encode(passwordHash));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

async function signEdgePasswordResetToken(
  env: CloudflareEnv,
  clientId: string,
  email: string,
  passwordHash: string,
  ttlMinutes = 30
): Promise<string> {
  const payload: ClientPasswordResetPayload = {
    clientId,
    email: email.toLowerCase(),
    pwfp: await fingerprintEdgePasswordHash(passwordHash),
    exp: Date.now() + ttlMinutes * 60 * 1000,
  };
  const encoded = bytesToBase64Url(ENCODER.encode(JSON.stringify(payload)));
  const secret = await getSessionSecret(env);
  const sig = await hmacSign(secret, `reset:${encoded}`);
  return `${encoded}.${sig}`;
}

async function verifyEdgePasswordResetToken(
  env: CloudflareEnv,
  token: string | null | undefined
): Promise<ClientPasswordResetPayload | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const secret = await getSessionSecret(env);
  const expected = await hmacSign(secret, `reset:${encoded}`);
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const parsed = JSON.parse(
      DECODER.decode(base64UrlToBytes(encoded))
    ) as ClientPasswordResetPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!parsed.clientId || !parsed.email || !parsed.pwfp) return null;
    return parsed;
  } catch {
    return null;
  }
}

const edgeResetEmailCooldown = new Map<string, number>();
const edgeResetIpHits = new Map<string, number[]>();

async function hashEdgePassword(password: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToBase64Url(saltBytes);
  const key = await crypto.subtle.importKey('raw', ENCODER.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: ENCODER.encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return `pbkdf2$${salt}$${bytesToBase64Url(new Uint8Array(bits))}`;
}

async function verifyEdgePassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const [, salt, expectedHash] = parts;
  if (!salt || !expectedHash) return false;
  const key = await crypto.subtle.importKey('raw', ENCODER.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: ENCODER.encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return timingSafeEqualStr(bytesToBase64Url(new Uint8Array(bits)), expectedHash);
}

function isAtLeast18Edge(dob: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false;
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return false;
  const today = new Date();
  let age = today.getUTCFullYear() - birth.getUTCFullYear();
  const m = today.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < birth.getUTCDate())) {
    age -= 1;
  }
  return age >= BUSINESS_CONFIG.bookingPolicy.minimumAge && age <= 120;
}

function cleanEnvSecret(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getSupabaseUrl(env: CloudflareEnv): string {
  return cleanEnvSecret(env.SUPABASE_URL || env.VITE_SUPABASE_URL).replace(/\/+$/, '');
}

function getSupabaseSecretKey(env: CloudflareEnv): string {
  return cleanEnvSecret(
    env.SUPABASE_SECRET_KEY ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SERVICE_KEY
  );
}

function getSupabasePublishableKey(env: CloudflareEnv): string {
  return cleanEnvSecret(
    env.SUPABASE_PUBLISHABLE_KEY ||
      env.SUPABASE_ANON_KEY ||
      env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      env.VITE_SUPABASE_ANON_KEY
  );
}

function diagnoseSupabaseKeyIssue(env: CloudflareEnv): string | null {
  const key = getSupabaseSecretKey(env);
  if (!key) return null;
  if (key.startsWith('sb_publishable_')) {
    return 'SUPABASE_SECRET_KEY is set to a Supabase Publishable key (sb_publishable_...). Replace it in Cloudflare Pages -> Settings -> Variables and Secrets with your Supabase Secret key (sb_secret_... or service_role JWT).';
  }
  if (key.startsWith('sbp_')) {
    return 'SUPABASE_SECRET_KEY is set to a Supabase personal access token (sbp_...) instead of the project Secret/service_role API key.';
  }
  if (key.split('.').length === 3) {
    try {
      const payload = JSON.parse(DECODER.decode(base64UrlToBytes(key.split('.')[1]!))) as {
        role?: string;
      };
      if (payload.role === 'anon' || payload.role === 'authenticated') {
        return `SUPABASE_SECRET_KEY is a "${payload.role}" JWT instead of a "service_role" / "sb_secret_..." key, so Row-Level Security blocks database writes.`;
      }
    } catch {
      // ignore non-standard JWT payload
    }
  }
  return null;
}

function hasSupabaseService(env: CloudflareEnv): boolean {
  const url = getSupabaseUrl(env);
  return Boolean(url && /^https:\/\//i.test(url) && getSupabaseSecretKey(env));
}

function missingSupabaseDiagnostic(env: CloudflareEnv): string {
  const missing: string[] = [];
  const url = getSupabaseUrl(env);
  if (!url || !/^https:\/\//i.test(url)) missing.push('SUPABASE_URL');
  if (!getSupabaseSecretKey(env)) missing.push('SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)');
  return `Cloudflare Pages environment is missing ${missing.join(' & ')}. Add them under Pages -> Settings -> Variables and Secrets (for both Production and Preview) and redeploy.`;
}

function supabaseHeaders(env: CloudflareEnv, extra: Record<string, string> = {}): Record<string, string> {
  const key = getSupabaseSecretKey(env) || getSupabasePublishableKey(env);
  const headers: Record<string, string> = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extra,
  };
  // Legacy JWT keys expect Authorization: Bearer; new opaque sb_ keys must use apikey only.
  if (key && !key.startsWith('sb_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function storageAuthHeaders(env: CloudflareEnv, extra: Record<string, string> = {}): Record<string, string> {
  const key = getSupabaseSecretKey(env) || getSupabasePublishableKey(env);
  const headers: Record<string, string> = {
    apikey: key,
    ...extra,
  };
  if (key && !key.startsWith('sb_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function sbUrl(env: CloudflareEnv, pathAndQuery: string): string {
  return `${getSupabaseUrl(env)}${pathAndQuery}`;
}

async function parseSupabaseError(res: Response, fallback: string): Promise<string> {
  const raw = await res.text().catch(() => '');
  if (!raw) return `${fallback} (HTTP ${res.status})`;
  try {
    const parsed = JSON.parse(raw) as {
      message?: string;
      error?: string;
      error_description?: string;
      hint?: string;
      details?: string;
      code?: string;
    };
    const msg = parsed.message || parsed.error_description || parsed.error || raw;
    const suffixParts = [
      parsed.code ? `code ${parsed.code}` : '',
      parsed.hint ? parsed.hint : '',
    ].filter(Boolean);
    return `${msg}${suffixParts.length ? ` (${suffixParts.join(' · ')})` : ''}`.slice(0, 300);
  } catch {
    return `${raw.slice(0, 260)} (HTTP ${res.status})`;
  }
}

interface StoredEdgeClient extends ClientAccountProfile {
  passwordHash: string;
}

async function readEdgeClients(env: CloudflareEnv): Promise<StoredEdgeClient[]> {
  if (hasSupabaseService(env)) {
    try {
      const res = await fetch(
        sbUrl(
          env,
          '/rest/v1/client_accounts?select=id,first_name,last_name,phone,email,date_of_birth,password_hash,created_at&limit=500'
        ),
        { headers: supabaseHeaders(env) }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        return rows.map((r) => ({
          id: String(r.id),
          firstName: String(r.first_name || ''),
          lastName: String(r.last_name || ''),
          phone: String(r.phone || ''),
          email: String(r.email || '').toLowerCase(),
          dateOfBirth: String(r.date_of_birth || ''),
          passwordHash: String(r.password_hash || ''),
          createdAt: String(r.created_at || ''),
        }));
      }
    } catch {
      // fall through to audit_logs / KV fallback
    }
    try {
      const sysRes = await fetch(
        sbUrl(
          env,
          '/rest/v1/audit_logs?select=details&actor=eq.__sys_client__&action=eq.sys_client_account&order=created_at.desc&limit=500'
        ),
        { headers: supabaseHeaders(env) }
      );
      if (sysRes.ok) {
        const rows = (await sysRes.json()) as Array<{ details?: string }>;
        const out: StoredEdgeClient[] = [];
        const seen = new Set<string>();
        for (const row of rows) {
          if (!row.details) continue;
          try {
            const parsed = JSON.parse(row.details) as StoredEdgeClient;
            if (parsed.email && !seen.has(parsed.email)) {
              seen.add(parsed.email);
              out.push(parsed);
            }
          } catch {
            // ignore invalid row
          }
        }
        if (out.length > 0) return out;
      }
    } catch {
      // fall through to KV
    }
  }
  if (env.PROFILE_CACHE) {
    const cached = await env.PROFILE_CACHE.get(CLIENT_ACCOUNTS_KV_KEY).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as StoredEdgeClient[];
      } catch {
        return [];
      }
    }
  }
  return [];
}

async function saveEdgeClient(env: CloudflareEnv, client: StoredEdgeClient): Promise<void> {
  let savedInDb = false;
  if (hasSupabaseService(env)) {
    const res = await fetch(sbUrl(env, '/rest/v1/client_accounts'), {
      method: 'POST',
      headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
      body: JSON.stringify({
        id: client.id,
        first_name: client.firstName,
        last_name: client.lastName,
        phone: client.phone,
        email: client.email,
        date_of_birth: client.dateOfBirth,
        password_hash: client.passwordHash,
        created_at: client.createdAt,
      }),
    }).catch(() => null);
    if (res && res.ok) {
      savedInDb = true;
    } else {
      const sysRes = await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          booking_id: null,
          booking_reference: null,
          actor: '__sys_client__',
          action: 'sys_client_account',
          details: JSON.stringify(client),
        }),
      }).catch(() => null);
      if (sysRes && sysRes.ok) savedInDb = true;
    }
  }
  if (env.PROFILE_CACHE) {
    const existing = await readEdgeClients(env);
    if (!existing.some((c) => c.email === client.email)) {
      existing.unshift(client);
    }
    await env.PROFILE_CACHE.put(CLIENT_ACCOUNTS_KV_KEY, JSON.stringify(existing));
    savedInDb = true;
  }
  if (!savedInDb && hasSupabaseService(env)) {
    throw new Error('Could not persist client account in Supabase.');
  }
}

async function updateEdgeClientPasswordHash(
  env: CloudflareEnv,
  client: StoredEdgeClient,
  nextPasswordHash: string
): Promise<StoredEdgeClient> {
  const updated: StoredEdgeClient = { ...client, passwordHash: nextPasswordHash };
  let persisted = false;
  if (hasSupabaseService(env)) {
    const patchRes = await fetch(
      sbUrl(env, `/rest/v1/client_accounts?id=eq.${encodeURIComponent(client.id)}`),
      {
        method: 'PATCH',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({ password_hash: nextPasswordHash }),
      }
    ).catch(() => null);
    if (patchRes && patchRes.ok) {
      persisted = true;
    } else {
      const sysRes = await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          booking_id: null,
          booking_reference: null,
          actor: '__sys_client__',
          action: 'sys_client_account',
          details: JSON.stringify(updated),
        }),
      }).catch(() => null);
      if (sysRes && sysRes.ok) persisted = true;
    }
    await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
      method: 'POST',
      headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
      body: JSON.stringify({
        booking_id: null,
        booking_reference: null,
        actor: client.email,
        action: 'client_password_reset',
        details: 'Client reset account password via email reset link.',
      }),
    }).catch(() => {});
  }
  if (env.PROFILE_CACHE) {
    const cachedRaw = await env.PROFILE_CACHE.get(CLIENT_ACCOUNTS_KV_KEY).catch(() => null);
    if (cachedRaw) {
      try {
        const list = JSON.parse(cachedRaw) as StoredEdgeClient[];
        const idx = list.findIndex((c) => c.id === client.id || c.email === client.email);
        if (idx >= 0) {
          list[idx] = updated;
          await env.PROFILE_CACHE.put(CLIENT_ACCOUNTS_KV_KEY, JSON.stringify(list));
          persisted = true;
        }
      } catch {
        // ignore invalid KV cache
      }
    }
  }
  if (!persisted && hasSupabaseService(env)) {
    throw new Error('Could not update client password in Supabase.');
  }
  return updated;
}

async function resolveDisclosureSignedUrls(
  env: CloudflareEnv,
  list: DisclosureFormRecord[]
): Promise<DisclosureFormRecord[]> {
  if (!hasSupabaseService(env)) return list;
  const resolveRef = async (raw?: string | null): Promise<string | null> => {
    if (!raw) return null;
    const sbMatch = raw.match(/^sb:\/\/(proofs-of-payment|booking-references)\/(.+)$/);
    if (!sbMatch) return raw;
    const signed = await createSupabaseSignedUrl(
      env,
      sbMatch[1] as 'proofs-of-payment' | 'booking-references',
      sbMatch[2]!
    );
    return signed || null;
  };

  return Promise.all(
    list.map(async (d) => ({
      ...d,
      signatureSignedUrl: await resolveRef(d.signatureSignedUrl),
      signedDocumentUrl: await resolveRef(d.signedDocumentUrl),
    }))
  );
}

async function readEdgeDisclosuresRaw(env: CloudflareEnv): Promise<DisclosureFormRecord[]> {
  let metaOverlay = new Map<string, DisclosureFormRecord>();
  if (env.PROFILE_CACHE) {
    const cached = await env.PROFILE_CACHE.get(DISCLOSURES_KV_KEY).catch(() => null);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as DisclosureFormRecord[];
        metaOverlay = new Map(parsed.map((d) => [d.id, d]));
      } catch {
        // ignore
      }
    }
  }
  if (hasSupabaseService(env)) {
    try {
      const sysRes = await fetch(
        sbUrl(
          env,
          '/rest/v1/audit_logs?select=details&actor=eq.__sys_disclosure__&action=eq.sys_disclosures_v1&order=created_at.desc&limit=1'
        ),
        { headers: supabaseHeaders(env) }
      );
      if (sysRes.ok) {
        const rows = (await sysRes.json()) as Array<{ details?: string }>;
        if (rows[0]?.details) {
          const parsed = JSON.parse(rows[0].details) as DisclosureFormRecord[];
          for (const d of parsed) {
            if (!metaOverlay.has(d.id)) metaOverlay.set(d.id, d);
          }
        }
      }
    } catch {
      // ignore
    }
    try {
      const res = await fetch(
        sbUrl(env, '/rest/v1/disclosures?select=*&order=sent_at.desc&limit=500'),
        { headers: supabaseHeaders(env) }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        return rows.map((r) => {
          const id = String(r.id);
          const extra = metaOverlay.get(id);
          return {
            id,
            bookingId: r.booking_id ? String(r.booking_id) : null,
            bookingReference: String(r.booking_reference || ''),
            clientId: r.client_id ? String(r.client_id) : null,
            clientEmail: String(r.client_email || '').toLowerCase(),
            title: String(r.title || ''),
            instructions: String(r.instructions || ''),
            fileUrl: String(r.file_url || ''),
            fileName: String(r.file_name || ''),
            status: r.status === 'acknowledged' ? 'acknowledged' : 'sent',
            completionMethod:
              r.completion_method === 'printed_upload'
                ? 'printed_upload'
                : r.completion_method === 'digital'
                ? 'digital'
                : null,
            sentAt: String(r.sent_at || ''),
            sentBy: String(r.sent_by || 'admin'),
            acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
            signatureName: r.signature_name ? String(r.signature_name) : null,
            attestedConsent: Boolean(r.attested_consent),
            requiresBeforeSession: r.requires_before_session !== false,
            signedFields: extra?.signedFields ?? null,
            signedIp: r.signed_ip ? String(r.signed_ip) : null,
            signedUserAgent: r.signed_user_agent ? String(r.signed_user_agent) : null,
            signatureSignedUrl: r.signature_data_url
              ? String(r.signature_data_url)
              : extra?.signatureSignedUrl ?? null,
            signedDocumentUrl: r.signed_document_url
              ? String(r.signed_document_url)
              : extra?.signedDocumentUrl ?? null,
          };
        });
      }
    } catch {
      // fall through
    }
  }
  if (metaOverlay.size > 0) {
    return Array.from(metaOverlay.values());
  }
  return [];
}

async function readEdgeDisclosures(env: CloudflareEnv): Promise<DisclosureFormRecord[]> {
  const raw = await readEdgeDisclosuresRaw(env);
  return resolveDisclosureSignedUrls(env, raw);
}

async function persistEdgeDisclosures(
  env: CloudflareEnv,
  list: DisclosureFormRecord[]
): Promise<void> {
  if (env.PROFILE_CACHE) {
    await env.PROFILE_CACHE.put(DISCLOSURES_KV_KEY, JSON.stringify(list));
  }
  if (hasSupabaseService(env)) {
    await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
      method: 'POST',
      headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
      body: JSON.stringify({
        booking_id: null,
        booking_reference: null,
        actor: '__sys_disclosure__',
        action: 'sys_disclosures_v1',
        details: JSON.stringify(list.slice(0, 200)),
      }),
    }).catch(() => {});
  }
}

async function readEdgeHealedRaw(env: CloudflareEnv): Promise<HealedPhotoSubmission[]> {
  if (env.PROFILE_CACHE) {
    const raw = await env.PROFILE_CACHE.get(HEALED_KV_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as HealedPhotoSubmission[];
      } catch {
        // ignore bad KV entry
      }
    }
  }
  if (hasSupabaseService(env)) {
    try {
      const res = await fetch(
        sbUrl(
          env,
          '/rest/v1/audit_logs?select=details&actor=eq.__sys_healed__&action=eq.sys_healed_v1&order=created_at.desc&limit=1'
        ),
        { headers: supabaseHeaders(env) }
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{ details?: string }>;
        if (rows[0]?.details) {
          const parsed = JSON.parse(rows[0].details);
          if (Array.isArray(parsed)) return parsed as HealedPhotoSubmission[];
        }
      }
    } catch {
      // ignore fallback read failure
    }
  }
  return [];
}

async function persistEdgeHealed(
  env: CloudflareEnv,
  list: HealedPhotoSubmission[]
): Promise<void> {
  if (env.PROFILE_CACHE) {
    await env.PROFILE_CACHE.put(HEALED_KV_KEY, JSON.stringify(list));
  }
  if (hasSupabaseService(env)) {
    await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
      method: 'POST',
      headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
      body: JSON.stringify({
        booking_id: null,
        booking_reference: null,
        actor: '__sys_healed__',
        action: 'sys_healed_v1',
        details: JSON.stringify(list.slice(0, 120)),
      }),
    }).catch(() => {});
  }
}

async function resolveHealedSignedUrls(
  env: CloudflareEnv,
  items: HealedPhotoSubmission[]
): Promise<HealedPhotoSubmission[]> {
  return Promise.all(
    items.map(async (item) => {
      const ref = item.previewSignedUrl || '';
      if (ref.startsWith('sb://')) {
        const rest = ref.slice('sb://'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx > 0) {
          const bucket = rest.slice(0, slashIdx);
          const objPath = rest.slice(slashIdx + 1);
          if (bucket === 'proofs-of-payment' || bucket === 'booking-references') {
            const signed = await createSupabaseSignedUrl(env, bucket, objPath);
            if (signed) return { ...item, previewSignedUrl: signed };
          }
        }
      }
      return item;
    })
  );
}

type BookingMetaOverlay = Partial<
  Pick<
    AdminBookingView,
    | 'status'
    | 'quotedTotalZar'
    | 'depositPercent'
    | 'depositZar'
    | 'finalBalanceZar'
    | 'quoteNotes'
    | 'quotedAt'
    | 'quotedBy'
    | 'clientAcceptedAt'
    | 'clientDeclinedReason'
    | 'completedAt'
    | 'finalBalancePaidAt'
    | 'finalBalanceMethod'
    | 'finalBalanceStatus'
    | 'finalBalanceNotes'
    | 'hasFinalBalanceReceipt'
    | 'finalReceiptOriginalName'
    | 'googleCalendarEventId'
  >
>;

async function readBookingMetaMap(
  env: CloudflareEnv,
  bookingReference?: string | string[]
): Promise<Map<string, BookingMetaOverlay>> {
  const map = new Map<string, BookingMetaOverlay>();
  if (!hasSupabaseService(env)) return map;
  try {
    let filter = '';
    if (typeof bookingReference === 'string' && bookingReference) {
      filter = `&booking_reference=ilike.${encodeURIComponent(bookingReference)}`;
    } else if (Array.isArray(bookingReference) && bookingReference.length > 0 && bookingReference.length <= 25) {
      const cleaned = Array.from(new Set(bookingReference.filter(Boolean)));
      if (cleaned.length > 0) {
        const listExpr = cleaned.map((r) => `"${r.replace(/"/g, '')}"`).join(',');
        filter = `&booking_reference=in.(${encodeURIComponent(listExpr)})`;
      }
    }
    const res = await fetchWithTimeout(
      sbUrl(
        env,
        `/rest/v1/audit_logs?select=booking_reference,details&actor=eq.__sys_bk_meta__&action=eq.sys_bk_meta${filter}&order=created_at.asc&limit=500`
      ),
      { headers: supabaseHeaders(env) },
      6500
    );
    if (!res.ok) return map;
    const rows = (await res.json()) as Array<{ booking_reference?: string; details?: string }>;
    for (const row of rows) {
      const ref = row.booking_reference?.toLowerCase();
      if (!ref || !row.details) continue;
      try {
        const patch = JSON.parse(row.details) as BookingMetaOverlay;
        map.set(ref, { ...(map.get(ref) || {}), ...patch });
      } catch {
        // ignore invalid json
      }
    }
  } catch {
    // ignore
  }
  return map;
}

async function writeBookingMeta(
  env: CloudflareEnv,
  bookingId: string | null,
  bookingReference: string,
  patch: BookingMetaOverlay
): Promise<void> {
  if (!hasSupabaseService(env)) return;
  await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
    method: 'POST',
    headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
    body: JSON.stringify({
      booking_id: bookingId,
      booking_reference: bookingReference,
      actor: '__sys_bk_meta__',
      action: 'sys_bk_meta',
      details: JSON.stringify(patch),
    }),
  }).catch(() => {});
}

function applyBookingMeta(
  base: AdminBookingView,
  meta?: BookingMetaOverlay
): AdminBookingView {
  if (!meta) return base;
  return { ...base, ...meta };
}

function detectMime(bytes: Uint8Array): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (bytes.length < 8) return null;
  if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  return null;
}

function sanitizeFileName(name: string, ext: string): string {
  const base = name.split(/[\\/]/).pop() || `upload${ext}`;
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || `upload${ext}`;
}

function generateEftReference(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const num = 100000 + (arr[0]! % 900000);
  return `Tattoo-${num}`;
}

async function fetchEdgeCmsWithMeta(
  env: CloudflareEnv,
  ctx?: CfExecutionContext
): Promise<{ cms: CmsContent; isLive: boolean }> {
  const now = Date.now();
  if (memCmsCache && memCmsCache.expiresAt > now) {
    return { cms: memCmsCache.data, isLive: true };
  }

  const edgeCached = await readEdgeCacheJson<CmsContent>(EDGE_CMS_CACHE_URL);
  if (edgeCached && edgeCached.home && Array.isArray(edgeCached.portfolioItems)) {
    memCmsCache = { data: edgeCached, expiresAt: now + 60_000 };
    return { cms: edgeCached, isLive: true };
  }

  let base: CmsContent | null = null;
  let baseTs = 0;
  if (env.PROFILE_CACHE) {
    const cached = await env.PROFILE_CACHE.get(CMS_CACHE_KEY);
    if (cached) {
      try {
        base = JSON.parse(cached) as CmsContent;
        baseTs = Date.parse(base.updatedAt || '') || 0;
      } catch {
        // ignore invalid cache
      }
    }
  }

  let dbFetchFailed = false;

  if (hasSupabaseService(env)) {
    const [cmsRes, emailRes] = await Promise.all([
      !base
        ? fetchWithTimeout(
            sbUrl(env, '/rest/v1/studio_cms?select=content,updated_at&id=eq.main&limit=1'),
            { headers: supabaseHeaders(env) },
            12000
          ).catch(() => null)
        : Promise.resolve(null),
      fetchWithTimeout(
        sbUrl(
          env,
          '/rest/v1/audit_logs?select=action,details,created_at&actor=eq.__sys_cms__&action=eq.sys_notification_email&order=created_at.desc&limit=1'
        ),
        { headers: supabaseHeaders(env) },
        2500
      ).catch(() => null),
    ]);

    if (!base) {
      if (cmsRes && cmsRes.ok) {
        try {
          const rows = (await cmsRes.json()) as Array<{ content?: CmsContent; updated_at?: string }>;
          if (rows[0]?.content) {
            base = sanitizeCmsContent(rows[0].content);
            baseTs = Date.parse(rows[0].updated_at || base.updatedAt || '') || 0;
          }
        } catch {
          dbFetchFailed = true;
        }
      } else {
        dbFetchFailed = true;
      }
    }

    // Only fetch a single audit_logs CMS snapshot if studio_cms was empty or failed
    if (!base) {
      const snapRes = await fetchWithTimeout(
        sbUrl(
          env,
          '/rest/v1/audit_logs?select=action,details,created_at&actor=eq.__sys_cms__&action=eq.sys_cms_snapshot&order=created_at.desc&limit=1'
        ),
        { headers: supabaseHeaders(env) },
        9000
      ).catch(() => null);

      if (snapRes && snapRes.ok) {
        try {
          const snapRows = (await snapRes.json()) as Array<{
            details?: string;
            created_at?: string;
          }>;
          const snapRow = snapRows[0];
          if (snapRow?.details) {
            base = sanitizeCmsContent(JSON.parse(snapRow.details));
            baseTs = Date.parse(snapRow.created_at || '') || 0;
            dbFetchFailed = false;
          }
        } catch {
          // ignore malformed fallback snapshot
        }
      } else {
        dbFetchFailed = true;
      }
    }

    // Never merge email onto DEFAULT_CMS_CONTENT if the CMS query failed/timed out!
    if (base && emailRes && emailRes.ok) {
      try {
        const rows = (await emailRes.json()) as Array<{
          action?: string;
          details?: string;
          created_at?: string;
        }>;
        const emailRow = rows[0];
        if (emailRow && emailRow.details !== undefined) {
          const emailTs = Date.parse(emailRow.created_at || '') || 0;
          if (emailTs >= baseTs) {
            const finalWithEmail = sanitizeCmsContent({
              ...base,
              studioSettings: {
                ...base.studioSettings,
                adminNotificationEmail: String(emailRow.details || '').trim().toLowerCase(),
              },
            });
            memCmsCache = { data: finalWithEmail, expiresAt: now + 60_000 };
            writeEdgeCacheJson(EDGE_CMS_CACHE_URL, finalWithEmail, 600, ctx);
            return { cms: finalWithEmail, isLive: true };
          }
        }
      } catch {
        // ignore email override errors cleanly
      }
    }
  }

  // If Supabase is configured and we failed to obtain live CMS content, NEVER cache fallback defaults!
  if (!base && dbFetchFailed && hasSupabaseService(env)) {
    return { cms: DEFAULT_CMS_CONTENT, isLive: false };
  }

  const resolved = base || DEFAULT_CMS_CONTENT;
  memCmsCache = { data: resolved, expiresAt: now + 60_000 };
  writeEdgeCacheJson(EDGE_CMS_CACHE_URL, resolved, 600, ctx);
  return { cms: resolved, isLive: true };
}

async function fetchEdgeCms(env: CloudflareEnv, ctx?: CfExecutionContext): Promise<CmsContent> {
  const { cms } = await fetchEdgeCmsWithMeta(env, ctx);
  return cms;
}

async function persistEdgeCmsDetailed(
  env: CloudflareEnv,
  updated: CmsContent,
  notifEmailOnly?: string,
  ctx?: CfExecutionContext
): Promise<{ ok: boolean; error?: string }> {
  const keyIssue = diagnoseSupabaseKeyIssue(env);
  if (keyIssue && hasSupabaseService(env)) {
    return { ok: false, error: keyIssue };
  }

  let kvSaved = false;
  let dbSaved = false;
  let dbError: string | undefined;

  const kvPutPromise = env.PROFILE_CACHE
    ? env.PROFILE_CACHE.put(CMS_CACHE_KEY, JSON.stringify(updated), {
        expirationTtl: 86400,
      })
        .then(() => {
          kvSaved = true;
        })
        .catch(() => {})
    : Promise.resolve();

  const supabasePromise = (async () => {
    if (!hasSupabaseService(env)) {
      dbSaved = true;
      return;
    }

    const bodyJson = JSON.stringify({
      id: 'main',
      content: updated,
      updated_at: updated.updatedAt,
    });

    let cmsRes = await fetchWithTimeout(
      sbUrl(env, '/rest/v1/studio_cms?on_conflict=id'),
      {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: bodyJson,
      },
      14000
    ).catch((err) => {
      dbError = err instanceof Error ? err.message : 'Network error saving studio_cms.';
      return null;
    });

    // If upsert failed (e.g., on_conflict mismatch or transient conflict), try direct PATCH on id=main
    if (cmsRes && !cmsRes.ok) {
      const firstErr = await parseSupabaseError(cmsRes, 'studio_cms upsert failed');
      const patchRes = await fetchWithTimeout(
        sbUrl(env, '/rest/v1/studio_cms?id=eq.main'),
        {
          method: 'PATCH',
          headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
          body: JSON.stringify({
            content: updated,
            updated_at: updated.updatedAt,
          }),
        },
        14000
      ).catch(() => null);
      if (patchRes && patchRes.ok) {
        const patchedRows = (await patchRes.json().catch(() => [])) as unknown[];
        if (patchedRows.length > 0) {
          cmsRes = patchRes;
        } else {
          dbError = firstErr;
        }
      } else if (patchRes) {
        dbError = await parseSupabaseError(patchRes, firstErr);
      } else {
        dbError = firstErr;
      }
    }

    if (cmsRes && cmsRes.ok) {
      dbSaved = true;
      return;
    }

    // Fallback to audit_logs ONLY for small payloads (< 1.5 MB) or notification email override
    const canLogFallback = notifEmailOnly !== undefined || bodyJson.length <= 1_500_000;
    if (canLogFallback) {
      const logPayload =
        notifEmailOnly !== undefined
          ? {
              booking_id: null,
              booking_reference: null,
              actor: '__sys_cms__',
              action: 'sys_notification_email',
              details: notifEmailOnly,
            }
          : {
              booking_id: null,
              booking_reference: null,
              actor: '__sys_cms__',
              action: 'sys_cms_snapshot',
              details: JSON.stringify(updated),
            };
      const logRes = await fetchWithTimeout(
        sbUrl(env, '/rest/v1/audit_logs'),
        {
          method: 'POST',
          headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
          body: JSON.stringify(logPayload),
        },
        10000
      ).catch(() => null);
      if (logRes && logRes.ok) {
        dbSaved = true;
        return;
      }
      if (logRes && !dbError) {
        dbError = await parseSupabaseError(logRes, 'audit_logs fallback failed');
      }
    } else if (!dbError) {
      dbError = 'CMS payload exceeded database size limit because media assets could not be saved separately.';
    }
  })();

  await Promise.all([kvPutPromise, supabasePromise]);

  const ok = dbSaved || kvSaved;
  if (ok) {
    // Only update caches after persistence succeeds so failed saves never poison reads.
    // Skip deleting EDGE_CMS_CACHE_URL because writeEdgeCacheJson overwrites it right below.
    memCmsCache = { data: updated, expiresAt: Date.now() + 60_000 };
    void purgeEdgePublicHtmlCaches(ctx, false);
    writeEdgeCacheJson(EDGE_CMS_CACHE_URL, updated, 600, ctx);
  }
  return ok ? { ok: true } : { ok: false, error: dbError };
}

async function persistEdgeCms(
  env: CloudflareEnv,
  updated: CmsContent,
  notifEmailOnly?: string,
  ctx?: CfExecutionContext
): Promise<boolean> {
  const result = await persistEdgeCmsDetailed(env, updated, notifEmailOnly, ctx);
  return result.ok;
}

function safeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function buildStaticProfile(): GoogleBusinessProfileData {
  return {
    source: 'static_config',
    configured: false,
    cachedAt: new Date().toISOString(),
    cacheTtlHours: 18,
    displayName: BUSINESS_CONFIG.legalName,
    formattedAddress: BUSINESS_CONFIG.address.full,
    nationalPhoneNumber: null,
    websiteUri: BUSINESS_CONFIG.canonicalUrl,
    googleMapsUri: BUSINESS_CONFIG.address.googleMapsSearchUrl,
    rating: null,
    userRatingCount: null,
    openingHours: BUSINESS_CONFIG.hours.map((h) => `${h.day}: ${h.hours}`),
    reviews: [],
    attribution: 'RainSmiles Ink Studio Profile',
  };
}

async function fetchEdgeGoogleProfileWithMeta(
  env: CloudflareEnv,
  forceRefresh = false,
  ctx?: CfExecutionContext
): Promise<{ data: GoogleBusinessProfileData; cacheable: boolean }> {
  const now = Date.now();
  if (!forceRefresh && memProfileCache && memProfileCache.expiresAt > now) {
    return { data: memProfileCache.data, cacheable: true };
  }

  if (!forceRefresh) {
    const edgeHit = await readEdgeCacheJson<GoogleBusinessProfileData>(EDGE_PROFILE_CACHE_URL);
    if (edgeHit && edgeHit.displayName) {
      memProfileCache = { data: edgeHit, expiresAt: now + 15 * 60_000 };
      return { data: edgeHit, cacheable: true };
    }
  }

  if (!forceRefresh && env.PROFILE_CACHE) {
    const cached = await env.PROFILE_CACHE.get(PROFILE_CACHE_KEY);
    if (cached) {
      try {
        const parsed = JSON.parse(cached) as GoogleBusinessProfileData;
        memProfileCache = { data: parsed, expiresAt: now + 15 * 60_000 };
        writeEdgeCacheJson(EDGE_PROFILE_CACHE_URL, parsed, 21600, ctx);
        return { data: parsed, cacheable: true };
      } catch {
        // ignore bad cache entry
      }
    }
  }

  const apiKey = env.GOOGLE_PLACES_API_KEY?.trim();
  const placeId = env.GOOGLE_PLACE_ID?.trim();
  let placesFailed = false;
  let snapshotFailed = false;

  if (apiKey && placeId) {
    try {
      const endpoint = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`;
      const fieldMask = [
        'displayName',
        'formattedAddress',
        'nationalPhoneNumber',
        'websiteUri',
        'regularOpeningHours',
        'rating',
        'userRatingCount',
        'reviews',
        'googleMapsUri',
      ].join(',');

      const res = await fetchWithTimeout(
        endpoint,
        {
          headers: {
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': fieldMask,
          },
        },
        4500
      );

      if (res.ok) {
        const raw = (await res.json()) as Record<string, unknown>;
        const reviewsRaw = Array.isArray(raw.reviews) ? raw.reviews : [];
        const reviews: GoogleReview[] = reviewsRaw.slice(0, 6).map((r) => {
          const obj = r as Record<string, unknown>;
          const author = (obj.authorAttribution as Record<string, unknown>) || {};
          const text = (obj.text as Record<string, unknown>) || {};
          return {
            authorName: String(author.displayName || 'Google Reviewer'),
            rating: Number(obj.rating || 5),
            relativeTimeDescription: String(obj.relativePublishTimeDescription || ''),
            text: String(text.text || ''),
          };
        });
        const hoursObj = (raw.regularOpeningHours as Record<string, unknown>) || {};
        const displayObj = (raw.displayName as Record<string, unknown>) || {};

        const live: GoogleBusinessProfileData = {
          source: 'live_google_places',
          configured: true,
          cachedAt: new Date().toISOString(),
          cacheTtlHours: 18,
          displayName: String(displayObj.text || BUSINESS_CONFIG.legalName),
          formattedAddress: String(raw.formattedAddress || BUSINESS_CONFIG.address.full),
          nationalPhoneNumber: raw.nationalPhoneNumber ? String(raw.nationalPhoneNumber) : null,
          websiteUri: raw.websiteUri ? String(raw.websiteUri) : BUSINESS_CONFIG.canonicalUrl,
          googleMapsUri: raw.googleMapsUri
            ? String(raw.googleMapsUri)
            : BUSINESS_CONFIG.address.googleMapsSearchUrl,
          rating: typeof raw.rating === 'number' ? raw.rating : null,
          userRatingCount:
            typeof raw.userRatingCount === 'number' ? raw.userRatingCount : null,
          openingHours: Array.isArray(hoursObj.weekdayDescriptions)
            ? hoursObj.weekdayDescriptions.map(String)
            : BUSINESS_CONFIG.hours.map((h) => `${h.day}: ${h.hours}`),
          reviews,
          attribution: 'Powered by Google Business Profile',
        };

        if (env.PROFILE_CACHE) {
          await env.PROFILE_CACHE.put(PROFILE_CACHE_KEY, JSON.stringify(live), {
            expirationTtl: PROFILE_CACHE_TTL_SECONDS,
          });
        }
        memProfileCache = { data: live, expiresAt: Date.now() + 15 * 60_000 };
        writeEdgeCacheJson(EDGE_PROFILE_CACHE_URL, live, 21600, ctx);
        return { data: live, cacheable: true };
      }
      placesFailed = true;
    } catch {
      placesFailed = true;
    }
  }

  // Try optional Supabase gbp_sync_snapshots fallback
  if (hasSupabaseService(env)) {
    try {
      const res = await fetchWithTimeout(
        sbUrl(
          env,
          '/rest/v1/gbp_sync_snapshots?select=display_name,formatted_address,national_phone_number,website_uri,google_maps_uri,rating,user_rating_count,opening_hours,reviews,synced_at&order=synced_at.desc&limit=1'
        ),
        { headers: supabaseHeaders(env) },
        4500
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        const snap = rows[0];
        if (snap) {
          const merged: GoogleBusinessProfileData = {
            ...buildStaticProfile(),
            source: 'gbp_snapshot',
            configured: true,
            displayName: String(snap.display_name || BUSINESS_CONFIG.legalName),
            formattedAddress: String(snap.formatted_address || BUSINESS_CONFIG.address.full),
            nationalPhoneNumber: snap.national_phone_number ? String(snap.national_phone_number) : null,
            websiteUri: snap.website_uri ? String(snap.website_uri) : BUSINESS_CONFIG.canonicalUrl,
            googleMapsUri: snap.google_maps_uri
              ? String(snap.google_maps_uri)
              : BUSINESS_CONFIG.address.googleMapsSearchUrl,
            rating: snap.rating !== null && snap.rating !== undefined ? Number(snap.rating) : null,
            userRatingCount:
              snap.user_rating_count !== null && snap.user_rating_count !== undefined
                ? Number(snap.user_rating_count)
                : null,
            openingHours: Array.isArray(snap.opening_hours)
              ? snap.opening_hours.map(String)
              : BUSINESS_CONFIG.hours.map((h) => `${h.day}: ${h.hours}`),
            reviews: Array.isArray(snap.reviews) ? (snap.reviews as GoogleReview[]) : [],
            cachedAt: String(snap.synced_at || new Date().toISOString()),
            attribution: 'Synced Google Business Profile snapshot',
          };
          memProfileCache = { data: merged, expiresAt: Date.now() + 15 * 60_000 };
          writeEdgeCacheJson(EDGE_PROFILE_CACHE_URL, merged, 21600, ctx);
          return { data: merged, cacheable: true };
        }
      } else {
        snapshotFailed = true;
      }
    } catch {
      snapshotFailed = true;
    }
  }

  const staticProfile = buildStaticProfile();
  const isTransientFailure = placesFailed || snapshotFailed;
  if (!isTransientFailure) {
    memProfileCache = { data: staticProfile, expiresAt: Date.now() + 5 * 60_000 };
    writeEdgeCacheJson(EDGE_PROFILE_CACHE_URL, staticProfile, 300, ctx);
  }
  return { data: staticProfile, cacheable: !isTransientFailure };
}

function mapSupabaseBooking(row: Record<string, unknown>): AdminBookingView {
  const quotedTotal =
    row.quoted_total_zar !== null && row.quoted_total_zar !== undefined
      ? Number(row.quoted_total_zar)
      : null;
  const depositPercent = Number(row.deposit_percent || 50);
  const depositZar = Number(row.deposit_zar || 0);
  const finalBalanceZar =
    row.final_balance_zar !== null && row.final_balance_zar !== undefined
      ? Number(row.final_balance_zar)
      : quotedTotal !== null
      ? Math.max(0, quotedTotal - depositZar)
      : 0;
  return {
    id: String(row.id),
    reference: String(row.reference),
    artistId: String(row.artist_id),
    artistName: String(row.artist_name),
    styleId: String(row.style_id),
    styleName: String(row.style_name),
    slotDate: String(row.slot_date),
    slotTime: String(row.slot_time),
    slotKey: String(row.slot_key),
    quotedTotalZar: quotedTotal,
    depositPercent,
    depositZar,
    finalBalanceZar,
    quoteNotes: row.quote_notes ? String(row.quote_notes) : '',
    quotedAt: row.quoted_at ? String(row.quoted_at) : null,
    quotedBy: row.quoted_by ? String(row.quoted_by) : null,
    clientAcceptedAt: row.client_accepted_at ? String(row.client_accepted_at) : null,
    clientDeclinedReason: row.client_declined_reason ? String(row.client_declined_reason) : null,
    clientName: String(row.client_name),
    clientEmail: String(row.client_email),
    clientPhone: String(row.client_phone),
    placement: String(row.placement),
    storyNotes: String(row.story_notes || ''),
    status: String(row.status) as BookingStatus,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
    hasProofOfPayment: Boolean(row.pop_storage_path),
    hasReferencePhoto: Boolean(row.ref_storage_path),
    hasFinalBalanceReceipt: Boolean(row.final_receipt_storage_path),
    proofOriginalName: row.pop_original_name ? String(row.pop_original_name) : null,
    referenceOriginalName: row.ref_original_name ? String(row.ref_original_name) : null,
    finalReceiptOriginalName: row.final_receipt_original_name
      ? String(row.final_receipt_original_name)
      : null,
    proofMimeType: row.pop_mime_type ? String(row.pop_mime_type) : null,
    referenceMimeType: row.ref_mime_type ? String(row.ref_mime_type) : null,
    finalReceiptMimeType: row.final_receipt_mime_type ? String(row.final_receipt_mime_type) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    finalBalancePaidAt: row.final_balance_paid_at ? String(row.final_balance_paid_at) : null,
    finalBalanceMethod:
      row.final_balance_method === 'cash'
        ? 'cash'
        : row.final_balance_method === 'eft'
        ? 'eft'
        : null,
    finalBalanceNotes: row.final_balance_notes ? String(row.final_balance_notes) : '',
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    verifiedBy: row.verified_by ? String(row.verified_by) : null,
  };
}

const EFT_UNLOCKED_STATUSES = new Set<BookingStatus>([
  'accepted',
  'deposit_pending_verification',
  'pending_verification',
  'confirmed',
  'completed',
]);

function toEdgeClientStatus(b: AdminBookingView, edgeCms?: CmsContent) {
  const showEft = Boolean(edgeCms && EFT_UNLOCKED_STATUSES.has(b.status));
  const settings = edgeCms?.studioSettings;
  const eftDetails =
    showEft && settings && (settings.accountNumber || settings.bankName)
      ? {
          bankName: settings.bankName,
          accountHolder: settings.accountHolder,
          accountNumber: settings.accountNumber,
          branchCode: settings.branchCode,
          accountType: settings.accountType,
        }
      : undefined;

  return {
    reference: b.reference,
    status: b.status,
    artistName: b.artistName,
    styleName: b.styleName,
    slotDate: b.slotDate,
    slotTime: b.slotTime,
    placement: b.placement,
    clientName: b.clientName,
    quotedTotalZar: b.quotedTotalZar,
    depositPercent: b.depositPercent,
    depositZar: b.depositZar,
    finalBalanceZar: b.finalBalanceZar,
    quoteNotes: b.quoteNotes,
    quotedAt: b.quotedAt,
    clientAcceptedAt: b.clientAcceptedAt,
    rejectionReason: b.rejectionReason,
    hasProofOfPayment: b.hasProofOfPayment,
    proofOriginalName: b.proofOriginalName,
    completedAt: b.completedAt,
    finalBalancePaidAt: b.finalBalancePaidAt,
    finalBalanceMethod: b.finalBalanceMethod,
    ...(eftDetails ? { eftDetails } : {}),
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

function mapSupabaseAudit(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row.id),
    bookingId: row.booking_id ? String(row.booking_id) : null,
    bookingReference: row.booking_reference ? String(row.booking_reference) : null,
    actor: String(row.actor),
    action: String(row.action),
    details: String(row.details),
    createdAt: String(row.created_at),
  };
}

function mapSupabaseBlocked(row: Record<string, unknown>): BlockedSlot {
  return {
    id: String(row.id),
    artistId: String(row.artist_id),
    slotDate: String(row.slot_date),
    slotTime: String(row.slot_time),
    reason: String(row.reason),
    createdBy: String(row.created_by || 'admin'),
    createdAt: String(row.created_at),
  };
}

async function uploadToSupabaseBucket(
  env: CloudflareEnv,
  bucket: 'proofs-of-payment' | 'booking-references',
  fileInput: { name?: string; mimeType?: string; base64Data?: string }
): Promise<{ path: string; originalName: string; mimeType: string }> {
  const bytes = base64ToBytes(String(fileInput.base64Data || ''));
  if (bytes.length === 0) throw new Error('Uploaded file is empty.');
  if (bytes.length > MAX_FILE_BYTES) {
    throw new Error(`File exceeds maximum size of ${BUSINESS_CONFIG.bookingPolicy.maxFileSizeLabel}.`);
  }
  const verifiedMime = detectMime(bytes);
  if (!verifiedMime) {
    throw new Error('Invalid file format. Only authentic PDF, JPG, or PNG files are accepted.');
  }
  if (fileInput.mimeType && fileInput.mimeType !== verifiedMime) {
    throw new Error('File content does not match the declared file type.');
  }
  const ext =
    verifiedMime === 'application/pdf'
      ? '.pdf'
      : verifiedMime === 'image/png'
      ? '.png'
      : '.jpg';
  const storedPath = `${crypto.randomUUID()}${ext}`;
  const secretKey = getSupabaseSecretKey(env);
  const uploadHeaders: Record<string, string> = {
    apikey: secretKey,
    'Content-Type': verifiedMime,
    'x-upsert': 'false',
  };
  if (secretKey && !secretKey.startsWith('sb_')) {
    uploadHeaders.Authorization = `Bearer ${secretKey}`;
  }
  const res = await fetch(sbUrl(env, `/storage/v1/object/${bucket}/${storedPath}`), {
    method: 'POST',
    headers: uploadHeaders,
    body: bytes.slice().buffer,
  });
  if (!res.ok) {
    const storageErr = await parseSupabaseError(res, `Storage upload to "${bucket}" failed`);
    throw new Error(storageErr);
  }
  return {
    path: storedPath,
    originalName: sanitizeFileName(fileInput.name || `upload${ext}`, ext),
    mimeType: verifiedMime,
  };
}

async function createSupabaseSignedUrl(
  env: CloudflareEnv,
  bucket: 'proofs-of-payment' | 'booking-references',
  storagePath: string
): Promise<string | null> {
  const res = await fetch(
    sbUrl(env, `/storage/v1/object/sign/${bucket}/${storagePath}`),
    {
      method: 'POST',
      headers: supabaseHeaders(env),
      body: JSON.stringify({ expiresIn: 300 }),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { signedURL?: string; signedUrl?: string };
  const rel = data.signedURL || data.signedUrl;
  if (!rel) return null;
  return rel.startsWith('http') ? rel : `${(env.SUPABASE_URL || '').replace(/\/+$/, '')}/storage/v1${rel}`;
}

function isStaticAssetPath(pathname: string): boolean {
  if (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/media/') ||
    pathname.startsWith('/src/assets/')
  ) {
    return true;
  }
  if (pathname === '/favicon.svg' || pathname === '/favicon.ico') return true;
  return /\.(js|mjs|css|jpg|jpeg|png|webp|avif|svg|ico|woff|woff2|ttf|map|mp4|m4v|mov|webm|heic|heif)$/i.test(
    pathname
  );
}

function applyEdgeSecurityHeaders(response: Response, request: Request): Response {
  const pathname = new URL(request.url).pathname;
  const secHeaders = getSecurityHeaders({
    hostHeader: request.headers.get('host'),
    forwardedHostHeader: request.headers.get('x-forwarded-host') || new URL(request.url).host,
  });
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(secHeaders)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  if (
    (pathname.startsWith('/api/') && !pathname.startsWith('/api/media/')) ||
    isEdgePrivateRoute(pathname)
  ) {
    headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  }
  if (isEdgePrivateRoute(pathname) || pathname.startsWith('/api/bookings/')) {
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function handleEdgeRequest(
  request: Request,
  env: CloudflareEnv,
  _ctx?: CfExecutionContext
): Promise<Response> {
  const response = await handleEdgeRequestInner(request, env, _ctx);
  return applyEdgeSecurityHeaders(response, request);
}

async function handleEdgeRequestInner(
  request: Request,
  env: CloudflareEnv,
  _ctx?: CfExecutionContext
): Promise<Response> {
  // 0. CANONICAL 301 REDIRECTS (unify www/non-www subdomain, HTTPS, /index.html, trailing slashes)
  const redirect = getCanonicalRedirect({
    rawUrl: request.url,
    hostHeader: request.headers.get('host'),
    forwardedHostHeader: request.headers.get('x-forwarded-host'),
    forwardedProtoHeader: request.headers.get('x-forwarded-proto'),
    method: request.method,
    configuredAppUrl: env.APP_URL,
  });
  if (redirect) {
    return new Response(null, {
      status: redirect.status,
      headers: {
        Location: redirect.location,
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  const url = new URL(request.url);
  const pathname = url.pathname === '/' ? '/' : url.pathname.replace(/\/+$/, '');
  const baseUrl = getBaseUrl(request, env);
  const isReadMethod = request.method === 'GET' || request.method === 'HEAD';

  // 1. REAL STATIC CRAWL & AGENT INDEX FILES (never caught by SPA fallback)
  if (pathname === '/robots.txt' && isReadMethod) {
    return new Response(request.method === 'HEAD' ? null : buildRobotsTxt(baseUrl), {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  if (pathname === '/sitemap.xml' && isReadMethod) {
    return new Response(request.method === 'HEAD' ? null : buildSitemapXml(baseUrl), {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  if (pathname === '/llms.txt' && isReadMethod) {
    return new Response(request.method === 'HEAD' ? null : buildLlmsTxt(baseUrl), {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  if (pathname === '/llms-full.txt' && isReadMethod) {
    const cms = request.method === 'HEAD' ? null : await fetchEdgeCms(env, _ctx);
    return new Response(request.method === 'HEAD' ? null : buildLlmsFullTxt(baseUrl, cms), {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  if (pathname === '/.well-known/security.txt' && isReadMethod) {
    return new Response(request.method === 'HEAD' ? null : buildSecurityTxt(baseUrl), {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  if (pathname === '/security.txt' && isReadMethod) {
    return Response.redirect(`${baseUrl}/.well-known/security.txt`, 301);
  }

  if (
    (pathname === '/google2732ca571baafba4.html' ||
      pathname === '/sitemap.xml/google2732ca571baafba4.html') &&
    isReadMethod
  ) {
    return new Response(
      request.method === 'HEAD' ? null : 'google-site-verification: google2732ca571baafba4.html',
      {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      }
    );
  }

  // /styles is now a real, dedicated indexable portfolio route served via Edge SSR below.

  // 2. API ROUTES
  if (pathname.startsWith('/api/')) {
    return handleApi(request, url, pathname, env, _ctx);
  }

  // 3. Static JS/CSS/Image/Media Assets straight from Cloudflare Assets with Range support
  if (isStaticAssetPath(pathname) && env.ASSETS) {
    const assetRes = await env.ASSETS.fetch(request);
    if (!assetRes.ok) return assetRes;
    const isImmutableViteBundle = /^\/assets\/.+\.(js|mjs|css)$/i.test(pathname);
    const isStudioMedia = pathname.startsWith('/media/');
    const headers = new Headers(assetRes.headers);
    headers.set(
      'Cache-Control',
      isImmutableViteBundle
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=2592000, stale-while-revalidate=86400'
    );
    if (isStudioMedia && !headers.has('Accept-Ranges')) {
      headers.set('Accept-Ranges', 'bytes');
    }
    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers,
    });
  }

  // 4. Clean Markdown Content Negotiation for AI Agents (Accept: text/markdown)
  if (isReadMethod && wantsMarkdownResponse(request.headers.get('accept'))) {
    const cms = await fetchEdgeCms(env, _ctx);
    const { status, markdown } = buildMarkdownPage(pathname, baseUrl, cms);
    return new Response(request.method === 'HEAD' ? null : markdown, {
      status,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        Vary: 'Accept',
        'Cache-Control': isEdgePrivateRoute(pathname)
          ? 'private, no-store, no-cache, must-revalidate'
          : 'public, max-age=0, must-revalidate',
        ...(isEdgePrivateRoute(pathname) ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
      },
    });
  }

  // 5. Edge SSR HTML Pre-rendering with PoP Edge Caching for public editorial routes
  if (env.ASSETS) {
    const canEdgeCacheHtml =
      isReadMethod &&
      PUBLIC_SSR_CACHE_ROUTES.has(pathname) &&
      baseUrl === BUSINESS_CONFIG.canonicalUrl;
    const edgeCache = canEdgeCacheHtml ? getEdgeCacheStorage() : null;
    const edgeHtmlKey = `${EDGE_SSR_HTML_CACHE_PREFIX}${pathname}`;

    if (edgeCache && canEdgeCacheHtml) {
      const cachedRes = await edgeCache.match(edgeHtmlKey).catch(() => null);
      if (cachedRes) {
        const hitHeaders = new Headers(cachedRes.headers);
        hitHeaders.set('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600');
        return new Response(request.method === 'HEAD' ? null : cachedRes.body, {
          status: cachedRes.status,
          headers: hitHeaders,
        });
      }
    }

    const assetRes = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
    if (assetRes.ok) {
      const template = await assetRes.text();
      const [profileMeta, cmsMeta] = await Promise.all([
        fetchEdgeGoogleProfileWithMeta(env, false, _ctx),
        fetchEdgeCmsWithMeta(env, _ctx),
      ]);
      const rawHtml = injectSsrHtml(template, pathname, baseUrl, profileMeta.data, cmsMeta.cms, {
        embedCmsSnapshot: cmsMeta.isLive,
      });
      // Emit a matching preload hint for Vite's hashed main stylesheet without altering SSR fallback markup
      const html = rawHtml.replace(
        /<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+\.css)">/,
        '<link rel="preload" as="style" crossorigin href="$1" />\n    <link rel="stylesheet" crossorigin href="$1">'
      );
      const status = getRouteStatusCode(pathname);
      const isSafeToCacheHtml =
        canEdgeCacheHtml && status === 200 && cmsMeta.isLive && profileMeta.cacheable;
      const htmlHeaders: Record<string, string> = {
        'Content-Type': 'text/html; charset=utf-8',
        Vary: 'Accept',
        'Cache-Control':
          isEdgePrivateRoute(pathname) || !cmsMeta.isLive || !profileMeta.cacheable
            ? 'private, no-store, no-cache, must-revalidate'
            : isSafeToCacheHtml
            ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600'
            : 'public, max-age=0, must-revalidate',
        ...(isEdgePrivateRoute(pathname) ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
      };
      if (edgeCache && isSafeToCacheHtml) {
        const cacheCopy = new Response(html, {
          status: 200,
          headers: {
            ...htmlHeaders,
            'Cache-Control': 'public, max-age=300',
          },
        });
        const putPromise = edgeCache.put(edgeHtmlKey, cacheCopy).catch(() => {});
        if (_ctx?.waitUntil) _ctx.waitUntil(putPromise);
      }
      return new Response(request.method === 'HEAD' ? null : html, {
        status,
        headers: htmlHeaders,
      });
    }
  }

  return new Response('Application assets not found.', { status: 404 });
}

async function handleApi(
  request: Request,
  url: URL,
  pathname: string,
  env: CloudflareEnv,
  ctx?: CfExecutionContext
): Promise<Response> {
  try {
    return await handleApiInner(request, url, pathname, env, ctx);
  } catch (err) {
    console.error('[worker/api] Unhandled error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Unexpected edge API error.' },
      500
    );
  }
}

function parseDataUri(dataUri?: string | null): { mime: string; bytes: Uint8Array } | null {
  if (!dataUri || !dataUri.startsWith('data:')) return null;
  const commaIdx = dataUri.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = dataUri.slice(5, commaIdx);
  let mime = meta.split(';')[0] || 'application/octet-stream';
  const isBase64 = meta.includes(';base64');
  const rawData = dataUri.slice(commaIdx + 1);
  if (isBase64) {
    return { mime, bytes: base64ToBytes(rawData) };
  }
  return { mime, bytes: ENCODER.encode(decodeURIComponent(rawData)) };
}

function mediaVersionTag(dataUri: string): string {
  let h = 2166136261;
  const len = dataUri.length;
  const step = Math.max(1, Math.floor(len / 64));
  for (let i = 0; i < len; i += step) {
    h ^= dataUri.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${len.toString(36)}-${(h >>> 0).toString(36)}`;
}

function isAssetMediaRef(url?: string | null): boolean {
  return typeof url === 'string' && /^\/api\/media\/asset-[a-f0-9]+/i.test(url.trim());
}

function isExternalizedMediaRef(url?: string | null): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^\/api\/media\/[^/?#]+/.test(trimmed)) return false;
  // Content-addressed asset URLs are self-contained and never need rehydration from main CMS
  return !isAssetMediaRef(trimmed);
}

function containsExternalizedMediaRef(cms: CmsContent): boolean {
  if (isExternalizedMediaRef(cms.home?.heroBackgroundUrl)) return true;
  if (isExternalizedMediaRef(cms.home?.heroPosterUrl)) return true;
  if (isExternalizedMediaRef(cms.about?.heroBackgroundUrl)) return true;
  if (isExternalizedMediaRef(cms.about?.artistImageUrl)) return true;
  if (cms.portfolioItems.some((p) => isExternalizedMediaRef(p.imageUrl))) return true;
  if (cms.healedGallery.some((h) => isExternalizedMediaRef(h.imageUrl))) return true;
  return false;
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function extractMediaKeyFromRef(url?: string | null): string | null {
  if (!url) return null;
  const match = url.trim().match(/^\/api\/media\/([^/?#]+)/);
  if (!match?.[1]) return null;
  return safeDecodeSegment(match[1]).replace(/\.[a-zA-Z0-9]+$/, '');
}

function isRealStoredMedia(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return trimmed.length > 0 && !isExternalizedMediaRef(trimmed);
}

function extForDataUri(dataUri: string): string {
  if (dataUri.startsWith('data:video/webm')) return '.webm';
  if (dataUri.startsWith('data:video/mp4')) return '.mp4';
  if (dataUri.startsWith('data:image/png')) return '.png';
  if (dataUri.startsWith('data:image/webp')) return '.webp';
  if (dataUri.startsWith('data:image/svg+xml')) return '.svg';
  if (dataUri.startsWith('data:application/pdf')) return '.pdf';
  return '.jpg';
}

async function computeSha256ShortHex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function warmEdgeMediaCache(
  assetUrl: string,
  mime: string,
  bytes: Uint8Array,
  ctx?: CfExecutionContext
): void {
  const cache = getEdgeCacheStorage();
  if (!cache) return;
  const cacheKeyUrl = `https://rainsmilesink.co.za${assetUrl}`;
  const res = new Response(bytes.slice().buffer as ArrayBuffer, {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
  const p = cache.put(cacheKeyUrl, res).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(p);
}

const STUDIO_MEDIA_BUCKET = 'studio-media';
let studioMediaBucketEnsured = false;

async function ensureStudioMediaBucket(env: CloudflareEnv): Promise<boolean> {
  if (studioMediaBucketEnsured) return true;
  if (!hasSupabaseService(env)) return false;
  const res = await fetchWithTimeout(
    sbUrl(env, '/storage/v1/bucket'),
    {
      method: 'POST',
      headers: supabaseHeaders(env),
      body: JSON.stringify({
        id: STUDIO_MEDIA_BUCKET,
        name: STUDIO_MEDIA_BUCKET,
        public: false,
      }),
    },
    6000
  ).catch(() => null);
  if (res && (res.ok || res.status === 409)) {
    studioMediaBucketEnsured = true;
    return true;
  }
  if (res) {
    const txt = await res.text().catch(() => '');
    if (/already exists|duplicate/i.test(txt)) {
      studioMediaBucketEnsured = true;
      return true;
    }
  }
  return false;
}

async function uploadAssetToSupabaseStorage(
  env: CloudflareEnv,
  fileName: string,
  mime: string,
  bytes: Uint8Array,
  allowBucketEnsure = true
): Promise<{ ok: boolean; subrequests: number }> {
  const objectUrl = sbUrl(
    env,
    `/storage/v1/object/${STUDIO_MEDIA_BUCKET}/${encodeURIComponent(fileName)}`
  );
  const attempt = () =>
    fetchWithTimeout(
      objectUrl,
      {
        method: 'POST',
        headers: storageAuthHeaders(env, {
          'Content-Type': mime,
          'x-upsert': 'true',
          'Cache-Control': 'public, max-age=31536000, immutable',
        }),
        body: bytes.slice().buffer as ArrayBuffer,
      },
      12000
    ).catch(() => null);

  let used = 1;
  let res = await attempt();
  if (res && res.ok) {
    studioMediaBucketEnsured = true;
    return { ok: true, subrequests: used };
  }
  if (allowBucketEnsure && !studioMediaBucketEnsured && res && (res.status === 400 || res.status === 404)) {
    await ensureStudioMediaBucket(env);
    used++;
    res = await attempt();
    used++;
    if (res && res.ok) {
      return { ok: true, subrequests: used };
    }
  }
  return { ok: false, subrequests: used };
}

async function fetchAssetFromSupabaseStorage(
  env: CloudflareEnv,
  fileName: string
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  if (!hasSupabaseService(env)) return null;
  const res = await fetchWithTimeout(
    sbUrl(env, `/storage/v1/object/${STUDIO_MEDIA_BUCKET}/${encodeURIComponent(fileName)}`),
    { headers: storageAuthHeaders(env) },
    9000
  ).catch(() => null);
  if (!res || !res.ok) return null;
  const buf = await res.arrayBuffer().catch(() => null);
  if (!buf || buf.byteLength === 0) return null;
  const mime = res.headers.get('content-type') || 'application/octet-stream';
  return { mime, bytes: new Uint8Array(buf) };
}

async function persistEdgeMediaAsset(
  env: CloudflareEnv,
  dataUri: string,
  ctx?: CfExecutionContext,
  options: {
    warmCache?: boolean;
    tryStorage?: boolean;
    allowBucketEnsure?: boolean;
  } = {}
): Promise<{ url: string | null; storageOk: boolean; subrequests: number }> {
  const { warmCache = true, tryStorage = true, allowBucketEnsure = true } = options;
  if (!hasSupabaseService(env)) return { url: null, storageOk: false, subrequests: 0 };
  if (!dataUri.startsWith('data:')) return { url: null, storageOk: false, subrequests: 0 };
  const parsed = parseDataUri(dataUri);
  if (!parsed || parsed.bytes.byteLength === 0) {
    return { url: null, storageOk: false, subrequests: 0 };
  }

  const hash = await computeSha256ShortHex(parsed.bytes);
  const ext = extForDataUri(dataUri);
  const fileName = `asset-${hash}${ext}`;
  const assetUrl = `/api/media/${fileName}?v=${hash}`;
  let subrequests = 0;

  // Prefer fast binary storage in Supabase Storage (no JSONB bloat or Postgres statement timeout)
  if (tryStorage) {
    const uploadRes = await uploadAssetToSupabaseStorage(
      env,
      fileName,
      parsed.mime,
      parsed.bytes,
      allowBucketEnsure
    );
    subrequests += uploadRes.subrequests;
    if (uploadRes.ok) {
      if (warmCache) {
        warmEdgeMediaCache(assetUrl, parsed.mime, parsed.bytes, ctx);
        subrequests++;
      }
      return { url: assetUrl, storageOk: true, subrequests };
    }
  }

  // Fallback to studio_cms row only for compact payloads (<= 4 MB data URI)
  if (dataUri.length > 4 * 1024 * 1024) {
    return { url: null, storageOk: false, subrequests };
  }

  const res = await fetchWithTimeout(
    sbUrl(env, '/rest/v1/studio_cms?on_conflict=id'),
    {
      method: 'POST',
      headers: supabaseHeaders(env, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({
        id: `media:${hash}`,
        content: { mime: parsed.mime, dataUri },
        updated_at: new Date().toISOString(),
      }),
    },
    14000
  ).catch(() => null);
  subrequests++;

  if (!res || !res.ok) return { url: null, storageOk: false, subrequests };

  if (warmCache) {
    warmEdgeMediaCache(assetUrl, parsed.mime, parsed.bytes, ctx);
    subrequests++;
  }
  return { url: assetUrl, storageOk: false, subrequests };
}

async function migrateCmsDataUrisToAssets(
  env: CloudflareEnv,
  cms: CmsContent,
  ctx?: CfExecutionContext
): Promise<CmsContent> {
  if (!hasSupabaseService(env)) return cms;

  const rawUrls: string[] = [];
  const collect = (val?: string | null) => {
    if (typeof val === 'string' && val.startsWith('data:')) {
      rawUrls.push(val);
    }
  };

  collect(cms.home?.heroBackgroundUrl);
  collect(cms.home?.heroPosterUrl);
  collect(cms.about?.heroBackgroundUrl);
  collect(cms.about?.artistImageUrl);
  for (const item of cms.portfolioItems) collect(item.imageUrl);
  for (const item of cms.healedGallery) collect(item.imageUrl);

  if (rawUrls.length === 0) return cms;

  const uniqueUris = Array.from(new Set(rawUrls));
  const resolvedMap = new Map<string, string>();
  // Leave ample headroom under Cloudflare Free's 50-subrequest limit
  // (fetchEdgeCmsWithMeta <= 3, persistEdgeCms + cache purge <= 12 -> 35 remaining; cap migration at 28)
  let subrequestBudget = 28;

  if (!studioMediaBucketEnsured && subrequestBudget > 2) {
    await ensureStudioMediaBucket(env);
    subrequestBudget--;
  }

  // Probe the first asset sequentially so if Storage isn't usable, remaining items skip straight to DB fallback
  const firstUri = uniqueUris[0]!;
  const firstRes = await persistEdgeMediaAsset(env, firstUri, ctx, {
    warmCache: false,
    tryStorage: true,
    allowBucketEnsure: false,
  });
  subrequestBudget -= firstRes.subrequests;
  if (!firstRes.url) {
    return cms;
  }
  resolvedMap.set(firstUri, firstRes.url);
  const useStorage = firstRes.storageOk;

  const BATCH_SIZE = 3;
  for (let i = 1; i < uniqueUris.length; i += BATCH_SIZE) {
    if (subrequestBudget <= 0) break;
    const maxCount = Math.min(BATCH_SIZE, subrequestBudget);
    const chunk = uniqueUris.slice(i, i + maxCount);
    const results = await Promise.all(
      chunk.map((uri) =>
        persistEdgeMediaAsset(env, uri, ctx, {
          warmCache: false,
          tryStorage: useStorage,
          allowBucketEnsure: false,
        }).then((r) => ({ uri, ...r }))
      )
    );
    for (const r of results) {
      subrequestBudget -= r.subrequests;
      if (r.url) {
        resolvedMap.set(r.uri, r.url);
      }
    }
  }

  if (resolvedMap.size === 0) return cms;
  const swap = (val?: string | null): string => {
    if (!val) return '';
    return resolvedMap.get(val) || val;
  };

  return {
    ...cms,
    home: {
      ...cms.home,
      heroBackgroundUrl: swap(cms.home?.heroBackgroundUrl),
      heroPosterUrl: swap(cms.home?.heroPosterUrl),
    },
    about: cms.about
      ? {
          ...cms.about,
          heroBackgroundUrl: swap(cms.about.heroBackgroundUrl),
          artistImageUrl: swap(cms.about.artistImageUrl),
        }
      : cms.about,
    portfolioItems: cms.portfolioItems.map((item) => ({
      ...item,
      imageUrl: swap(item.imageUrl),
    })),
    healedGallery: cms.healedGallery.map((item) => ({
      ...item,
      imageUrl: swap(item.imageUrl),
    })),
  };
}

function rehydrateCmsMedia(incoming: CmsContent, existing: CmsContent | null): CmsContent {
  if (!existing) return incoming;

  const resolveSingle = (nextUrl: string | undefined, fallbackUrl: string | undefined): string => {
    if (!isExternalizedMediaRef(nextUrl)) return nextUrl || '';
    const refKey = extractMediaKeyFromRef(nextUrl);
    if (refKey === 'home-hero' && isRealStoredMedia(existing.home?.heroBackgroundUrl)) {
      return existing.home.heroBackgroundUrl;
    }
    if (refKey === 'home-poster' && isRealStoredMedia(existing.home?.heroPosterUrl)) {
      return existing.home.heroPosterUrl || '';
    }
    if (refKey === 'about-hero' && isRealStoredMedia(existing.about?.heroBackgroundUrl)) {
      return existing.about.heroBackgroundUrl;
    }
    if (refKey === 'about-artist' && isRealStoredMedia(existing.about?.artistImageUrl)) {
      return existing.about.artistImageUrl;
    }
    if (isRealStoredMedia(fallbackUrl)) {
      return fallbackUrl!;
    }
    return nextUrl || '';
  };

  const resolveCollectionUrl = (
    nextUrl: string | undefined,
    prefix: 'portfolio-' | 'healed-',
    itemId: string,
    items: Array<{ id: string; imageUrl?: string }>
  ): string => {
    if (!isExternalizedMediaRef(nextUrl)) return nextUrl || '';
    const refKey = extractMediaKeyFromRef(nextUrl);
    const keyId =
      refKey && refKey.startsWith(prefix) ? refKey.slice(prefix.length) : itemId;
    const byKey = items.find((entry) => entry.id === keyId);
    if (byKey && isRealStoredMedia(byKey.imageUrl)) return byKey.imageUrl!;
    const byItemId = items.find((entry) => entry.id === itemId);
    if (byItemId && isRealStoredMedia(byItemId.imageUrl)) return byItemId.imageUrl!;
    const numericIdx = Number(keyId);
    if (Number.isInteger(numericIdx) && numericIdx >= 0 && items[numericIdx]) {
      const byIdx = items[numericIdx]!;
      if (isRealStoredMedia(byIdx.imageUrl)) return byIdx.imageUrl!;
    }
    return nextUrl || '';
  };

  return {
    ...incoming,
    home: {
      ...incoming.home,
      heroBackgroundUrl: resolveSingle(
        incoming.home?.heroBackgroundUrl,
        existing.home?.heroBackgroundUrl
      ),
      heroPosterUrl: resolveSingle(
        incoming.home?.heroPosterUrl,
        existing.home?.heroPosterUrl
      ),
    },
    about: incoming.about
      ? {
          ...incoming.about,
          heroBackgroundUrl: resolveSingle(
            incoming.about.heroBackgroundUrl,
            existing.about?.heroBackgroundUrl
          ),
          artistImageUrl: resolveSingle(
            incoming.about.artistImageUrl,
            existing.about?.artistImageUrl
          ),
        }
      : incoming.about,
    portfolioItems: incoming.portfolioItems.map((item) => ({
      ...item,
      imageUrl: resolveCollectionUrl(
        item.imageUrl,
        'portfolio-',
        item.id,
        existing.portfolioItems || []
      ),
    })),
    healedGallery: incoming.healedGallery.map((item) => ({
      ...item,
      imageUrl: resolveCollectionUrl(
        item.imageUrl,
        'healed-',
        item.id,
        existing.healedGallery || []
      ),
    })),
  };
}

function externalizeCmsMedia(cms: CmsContent): CmsContent {
  const extForMime = (dataUri?: string | null) => {
    if (!dataUri) return '.jpg';
    if (dataUri.startsWith('data:video/webm')) return '.webm';
    if (dataUri.startsWith('data:video/mp4')) return '.mp4';
    if (dataUri.startsWith('data:image/png')) return '.png';
    if (dataUri.startsWith('data:image/jpeg') || dataUri.startsWith('data:image/jpg')) return '.jpg';
    if (dataUri.startsWith('data:image/webp')) return '.webp';
    if (dataUri.startsWith('data:image/svg+xml')) return '.svg';
    return '.jpg';
  };
  const toMediaUrl = (prefix: string, dataUri: string) =>
    `/api/media/${prefix}${extForMime(dataUri)}?v=${mediaVersionTag(dataUri)}`;

  return {
    ...cms,
    home: {
      ...cms.home,
      heroBackgroundUrl: cms.home?.heroBackgroundUrl?.startsWith('data:')
        ? toMediaUrl('home-hero', cms.home.heroBackgroundUrl)
        : cms.home?.heroBackgroundUrl,
      heroPosterUrl: cms.home?.heroPosterUrl?.startsWith('data:')
        ? toMediaUrl('home-poster', cms.home.heroPosterUrl)
        : cms.home?.heroPosterUrl,
    },
    about: cms.about
      ? {
          ...cms.about,
          heroBackgroundUrl: cms.about.heroBackgroundUrl?.startsWith('data:')
            ? toMediaUrl('about-hero', cms.about.heroBackgroundUrl)
            : cms.about.heroBackgroundUrl,
          artistImageUrl: cms.about.artistImageUrl?.startsWith('data:')
            ? toMediaUrl('about-artist', cms.about.artistImageUrl)
            : cms.about.artistImageUrl,
        }
      : cms.about,
    portfolioItems: Array.isArray(cms.portfolioItems)
      ? cms.portfolioItems.map((item, idx) => ({
          ...item,
          imageUrl: item.imageUrl?.startsWith('data:')
            ? toMediaUrl(`portfolio-${encodeURIComponent(item.id || String(idx))}`, item.imageUrl)
            : item.imageUrl,
        }))
      : [],
    healedGallery: Array.isArray(cms.healedGallery)
      ? cms.healedGallery.map((item, idx) => ({
          ...item,
          imageUrl: item.imageUrl?.startsWith('data:')
            ? toMediaUrl(`healed-${encodeURIComponent(item.id || String(idx))}`, item.imageUrl)
            : item.imageUrl,
        }))
      : [],
  };
}

async function resolveEdgeMedia(
  env: CloudflareEnv,
  rawName: string,
  ctx?: CfExecutionContext
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const cleanFileName = safeDecodeSegment(rawName);
  const name = cleanFileName.replace(/\.[a-zA-Z0-9]+$/, '');

  // Fast single-asset lookup: check Supabase Storage binary first, then studio_cms media:<hash> fallback
  const assetMatch = name.match(/^asset-([a-f0-9]+)$/i);
  if (assetMatch?.[1] && hasSupabaseService(env)) {
    if (/^asset-[a-f0-9]+\.[a-z0-9]+$/i.test(cleanFileName)) {
      const fromStorage = await fetchAssetFromSupabaseStorage(env, cleanFileName);
      if (fromStorage) return fromStorage;
    }
    const hash = assetMatch[1].toLowerCase();
    const res = await fetchWithTimeout(
      sbUrl(env, `/rest/v1/studio_cms?select=content&id=eq.${encodeURIComponent(`media:${hash}`)}&limit=1`),
      { headers: supabaseHeaders(env) },
      8000
    ).catch(() => null);
    if (res && res.ok) {
      const rows = (await res.json().catch(() => [])) as Array<{ content?: { dataUri?: string } }>;
      const dataUri = rows[0]?.content?.dataUri;
      if (dataUri) {
        return parseDataUri(dataUri);
      }
    }
  }

  const { cms } = await fetchEdgeCmsWithMeta(env, ctx);
  if (!cms) return null;

  if (name === 'home-hero') {
    return parseDataUri(cms.home?.heroBackgroundUrl);
  }
  if (name === 'home-poster') {
    return parseDataUri(cms.home?.heroPosterUrl);
  }
  if (name === 'about-hero') {
    return parseDataUri(cms.about?.heroBackgroundUrl);
  }
  if (name === 'about-artist') {
    return parseDataUri(cms.about?.artistImageUrl);
  }
  if (name.startsWith('portfolio-')) {
    const id = name.replace(/^portfolio-/, '');
    const item =
      cms.portfolioItems.find((p) => p.id === id) ||
      cms.portfolioItems[Number(id)];
    if (item?.imageUrl) {
      if (isAssetMediaRef(item.imageUrl)) {
        const refMatch = item.imageUrl.match(/\/api\/media\/(asset-[a-f0-9]+)/i);
        if (refMatch?.[1]) return resolveEdgeMedia(env, refMatch[1], ctx);
      }
      return parseDataUri(item.imageUrl);
    }
  }
  if (name.startsWith('healed-')) {
    const id = name.replace(/^healed-/, '');
    const item =
      cms.healedGallery.find((h) => h.id === id) ||
      cms.healedGallery[Number(id)];
    if (item?.imageUrl) {
      if (isAssetMediaRef(item.imageUrl)) {
        const refMatch = item.imageUrl.match(/\/api\/media\/(asset-[a-f0-9]+)/i);
        if (refMatch?.[1]) return resolveEdgeMedia(env, refMatch[1], ctx);
      }
      return parseDataUri(item.imageUrl);
    }
  }
  return null;
}

async function handleApiInner(
  request: Request,
  url: URL,
  pathname: string,
  env: CloudflareEnv,
  ctx?: CfExecutionContext
): Promise<Response> {
  // --- Public: Serve Admin-Uploaded CMS Media (Images & Videos) as Fast HTTP Binaries ---
  const mediaMatch = pathname.match(/^\/api\/media\/([^/]+)$/);
  if (mediaMatch && (request.method === 'GET' || request.method === 'HEAD')) {
    const mediaName = mediaMatch[1]!;
    const versionParam = url.searchParams.get('v') || '';
    const isVersioned = Boolean(versionParam);
    const cacheControl = isVersioned
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=86400, stale-while-revalidate=604800';

    const edgeCache = isVersioned ? getEdgeCacheStorage() : null;
    const edgeCacheKey = `https://rainsmilesink.co.za${pathname}?v=${encodeURIComponent(versionParam)}`;
    if (edgeCache) {
      const cached = await edgeCache.match(edgeCacheKey).catch(() => null);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        hitHeaders.set('Cache-Control', cacheControl);
        return new Response(request.method === 'HEAD' ? null : cached.body, {
          status: 200,
          headers: hitHeaders,
        });
      }
    }

    const media = await resolveEdgeMedia(env, mediaName, ctx);
    if (!media) {
      return jsonResponse({ error: 'Media not found.' }, 404);
    }
    const etag = `"${mediaName}-${media.bytes.byteLength}"`;
    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          'Cache-Control': cacheControl,
          ETag: etag,
        },
      });
    }
    const headers: Record<string, string> = {
      'Content-Type': media.mime,
      'Content-Length': String(media.bytes.byteLength),
      'Cache-Control': cacheControl,
      ETag: etag,
    };
    const bodyBuf = media.bytes.slice().buffer as ArrayBuffer;
    if (edgeCache) {
      const cacheRes = new Response(bodyBuf.slice(0), { status: 200, headers });
      const putPromise = edgeCache.put(edgeCacheKey, cacheRes).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(putPromise);
    }
    return new Response(request.method === 'HEAD' ? null : bodyBuf, {
      status: 200,
      headers,
    });
  }

  // --- Public: Live CMS Content (redacted — strips private banking & admin email) ---
  if (pathname === '/api/cms' && request.method === 'GET') {
    const cmsMeta = await fetchEdgeCmsWithMeta(env, ctx);
    if (!cmsMeta.isLive) {
      return jsonResponse(
        { error: 'Live studio content temporarily unavailable. Retrying shortly.' },
        503,
        { 'Cache-Control': 'no-store' }
      );
    }
    const leanCms = redactPublicCms(externalizeCmsMedia(cmsMeta.cms));
    return jsonResponse(leanCms, 200, {
      'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    });
  }

  // --- Public: Google Profile Proxy (cached at edge when not forcing refresh) ---
  if (pathname === '/api/google-profile' && request.method === 'GET') {
    const force = url.searchParams.get('refresh') === '1';
    const profileMeta = await fetchEdgeGoogleProfileWithMeta(env, force, ctx);
    return jsonResponse(profileMeta.data, 200, {
      'Cache-Control': force
        ? 'no-store, no-cache, must-revalidate'
        : 'public, max-age=300, s-maxage=14400, stale-while-revalidate=86400',
    });
  }

  // --- Webhook: GBP Sync Snapshot ---
  if (pathname === '/api/gbp-sync' && request.method === 'POST') {
    const secret = env.GBP_SYNC_WEBHOOK_SECRET?.trim();
    if (!secret) {
      return jsonResponse({ error: 'GBP sync webhook secret is not configured.' }, 503);
    }
    const provided = request.headers.get('x-gbp-sync-secret') || '';
    if (!timingSafeEqualStr(provided, secret)) {
      return jsonResponse({ error: 'Invalid sync secret.' }, 401);
    }
    const body = (await request.json().catch(() => null)) as Partial<GoogleBusinessProfileData> | null;
    if (!body || typeof body !== 'object') {
      return jsonResponse({ error: 'Invalid snapshot payload.' }, 400);
    }
    if (hasSupabaseService(env)) {
      const insertRes = await fetch(sbUrl(env, '/rest/v1/gbp_sync_snapshots'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          source: 'gbp_sync',
          display_name: String(body.displayName || BUSINESS_CONFIG.legalName).slice(0, 120),
          formatted_address: String(body.formattedAddress || BUSINESS_CONFIG.address.full).slice(0, 240),
          national_phone_number: body.nationalPhoneNumber ? String(body.nationalPhoneNumber).slice(0, 40) : null,
          website_uri: body.websiteUri ? String(body.websiteUri).slice(0, 200) : BUSINESS_CONFIG.canonicalUrl,
          google_maps_uri: body.googleMapsUri
            ? String(body.googleMapsUri).slice(0, 300)
            : BUSINESS_CONFIG.address.googleMapsSearchUrl,
          rating: typeof body.rating === 'number' ? body.rating : null,
          user_rating_count:
            typeof body.userRatingCount === 'number' ? Math.floor(body.userRatingCount) : null,
          opening_hours: Array.isArray(body.openingHours) ? body.openingHours.slice(0, 7) : [],
          reviews: Array.isArray(body.reviews) ? body.reviews.slice(0, 6) : [],
        }),
      });
      if (!insertRes.ok) {
        return jsonResponse({ error: 'Failed to persist GBP snapshot.' }, 502);
      }
    }
    memProfileCache = null;
    const edgeCache = getEdgeCacheStorage();
    if (edgeCache) {
      await edgeCache.delete(EDGE_PROFILE_CACHE_URL).catch(() => {});
    }
    await purgeEdgePublicHtmlCaches();
    if (env.PROFILE_CACHE) {
      await env.PROFILE_CACHE.delete(PROFILE_CACHE_KEY);
    }
    return jsonResponse({ ok: true, syncedAt: new Date().toISOString() });
  }

  // --- Public: Consent Preference ---
  if (pathname === '/api/consent' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { level?: string };
    const level = body.level === 'all' ? 'all' : 'essential';
    return jsonResponse({ ok: true, level }, 200, {
      'Set-Cookie': makeCookie(CONSENT_COOKIE_NAME, level, 60 * 60 * 24 * 180),
    });
  }

  // --- Public: Available Slots ---
  if (pathname === '/api/slots' && request.method === 'GET') {
    const date = url.searchParams.get('date') || '';
    const artistId = url.searchParams.get('artistId') || BUSINESS_CONFIG.artists[0].id;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return jsonResponse({ error: 'Valid date (YYYY-MM-DD) is required.' }, 400);
    }

    const blockedTimes = new Set<string>();
    const bookedMap = new Map<string, 'booked' | 'held'>();

    if (hasSupabaseService(env)) {
      const [blkRes, bkRes] = await Promise.all([
        fetch(
          sbUrl(
            env,
            `/rest/v1/blocked_slots?select=slot_time&artist_id=eq.${encodeURIComponent(
              artistId
            )}&slot_date=eq.${encodeURIComponent(date)}`
          ),
          { headers: supabaseHeaders(env) }
        ),
        fetch(
          sbUrl(
            env,
            `/rest/v1/bookings?select=reference,slot_time,status&artist_id=eq.${encodeURIComponent(
              artistId
            )}&slot_date=eq.${encodeURIComponent(
              date
            )}&status=in.(confirmed,deposit_pending_verification,pending_verification)`
          ),
          { headers: supabaseHeaders(env) }
        ),
      ]);

      if (blkRes.ok) {
        const rows = (await blkRes.json()) as Array<{ slot_time: string }>;
        rows.forEach((r) => blockedTimes.add(r.slot_time));
      }
      if (bkRes.ok) {
        const rows = (await bkRes.json()) as Array<{
          reference?: string;
          slot_time: string;
          status: string;
        }>;
        const refs = rows.map((r) => r.reference || '').filter(Boolean);
        const metaMap = refs.length > 0 ? await readBookingMetaMap(env, refs) : new Map();
        rows.forEach((r) => {
          const effStatus =
            (r.reference ? metaMap.get(r.reference.toLowerCase())?.status : undefined) || r.status;
          if (
            effStatus === 'confirmed' ||
            effStatus === 'deposit_pending_verification' ||
            effStatus === 'pending_verification'
          ) {
            bookedMap.set(r.slot_time, effStatus === 'confirmed' ? 'booked' : 'held');
          }
        });
      }
    }

    const edgeCms = await fetchEdgeCms(env);
    const dayOfWeek = new Date(`${date}T12:00:00Z`).getUTCDay();
    const isClosedDay =
      !edgeCms.scheduling.availableDays.includes(dayOfWeek) ||
      edgeCms.scheduling.blackoutDates.includes(date);

    const slotTimes = edgeCms.scheduling.slotTimes;

    const slots = slotTimes.map((time) => {
      if (isClosedDay || blockedTimes.has(time)) {
        return { time, available: false, reason: 'blocked' as const };
      }
      const state = bookedMap.get(time);
      if (state) return { time, available: false, reason: state };
      return { time, available: true, reason: 'available' as const };
    });

    return jsonResponse({ artistId, date, isClosedDay, slots });
  }

  // --- Public: Step 1 — Submit Booking Request (NO POP uploaded yet) ---
  if (pathname === '/api/bookings' && request.method === 'POST') {
    if (!hasSupabaseService(env)) {
      return jsonResponse(
        {
          error:
            'Supabase is not yet configured on this Worker. Set SUPABASE_URL and SUPABASE_SECRET_KEY in Cloudflare Variables and Secrets.',
        },
        503
      );
    }

    try {
      const edgeCms = await fetchEdgeCms(env);
      const body = (await request.json()) as Record<string, unknown>;
      const artistId = String(body.artistId || '').trim();
      const styleId = String(body.styleId || 'custom').trim();
      const slotDate = String(body.slotDate || '').trim();
      const slotTime = String(body.slotTime || '').trim();
      const clientName = String(body.clientName || '').trim().slice(0, 120);
      const clientEmail = String(body.clientEmail || '').trim().slice(0, 160);
      const clientPhone = String(body.clientPhone || '').trim().slice(0, 40);
      const placement = String(body.placement || '').trim().slice(0, 160);
      const storyNotes = String(body.storyNotes || '').trim().slice(0, 1200);
      const providedRef = String(body.reference || '').trim();

      const artist =
        edgeCms.scheduling.artists.find((a) => a.id === artistId && a.active) ||
        BUSINESS_CONFIG.artists.find((a) => a.id === artistId);
      const style = BUSINESS_CONFIG.tattooStyles.find((s) => s.id === styleId);
      if (!artist) return jsonResponse({ error: 'Invalid artist.' }, 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
        return jsonResponse({ error: 'Please select a valid date.' }, 400);
      }
      const allowedTimes = edgeCms.scheduling.slotTimes;
      if (!allowedTimes.includes(slotTime)) {
        return jsonResponse({ error: 'Please select a valid time slot.' }, 400);
      }
      if (clientName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
        return jsonResponse({ error: 'Provide your full name and valid email.' }, 400);
      }
      if (clientPhone.length < 7 || placement.length < 2) {
        return jsonResponse({ error: 'Provide your contact number and placement.' }, 400);
      }

      const refInput = body.referencePhoto as { name?: string; mimeType?: string; base64Data?: string } | null | undefined;
      const refStored = refInput?.base64Data
        ? await uploadToSupabaseBucket(env, 'booking-references', refInput)
        : null;

      const reference = /^Tattoo-\d{6}$/i.test(providedRef)
        ? providedRef.replace(/^tattoo-/i, 'Tattoo-')
        : generateEftReference();

      let created: Record<string, unknown> | null = null;
      const rpcRes = await fetch(sbUrl(env, '/rest/v1/rpc/create_booking_with_lock'), {
        method: 'POST',
        headers: supabaseHeaders(env),
        body: JSON.stringify({
          p_reference: reference,
          p_artist_id: artist.id,
          p_artist_name: artist.name,
          p_style_id: style?.id || 'custom',
          p_style_name: style?.name || 'Custom Design',
          p_slot_date: slotDate,
          p_slot_time: slotTime,
          p_deposit_zar: 0,
          p_client_name: clientName,
          p_client_email: clientEmail,
          p_client_phone: clientPhone,
          p_placement: placement,
          p_story_notes: storyNotes,
          p_pop_storage_path: null,
          p_pop_original_name: null,
          p_pop_mime_type: null,
          p_ref_storage_path: refStored?.path ?? null,
          p_ref_original_name: refStored?.originalName ?? null,
          p_ref_mime_type: refStored?.mimeType ?? null,
        }),
      });

      if (rpcRes.ok) {
        created = (await rpcRes.json()) as Record<string, unknown>;
      } else {
        const errText = await parseSupabaseError(rpcRes, 'Booking insert failed');
        if (errText.includes('SLOT_BLOCKED') || errText.includes('duplicate key') || rpcRes.status === 409) {
          return jsonResponse(
            { error: 'That time slot was just reserved or blocked. Please pick another slot.' },
            409
          );
        }

        // Direct table insert fallback (if RPC isn't installed or failed)
        const slotKey = `${slotDate}T${slotTime}|${artist.id}`;
        const blkCheck = await fetch(
          sbUrl(env, `/rest/v1/blocked_slots?select=id&slot_key=eq.${encodeURIComponent(slotKey)}&limit=1`),
          { headers: supabaseHeaders(env) }
        ).catch(() => null);
        if (blkCheck && blkCheck.ok) {
          const blockedRows = (await blkCheck.json()) as Array<{ id: string }>;
          if (blockedRows.length > 0) {
            return jsonResponse(
              { error: 'That time slot was just reserved or blocked. Please pick another slot.' },
              409
            );
          }
        }

        const basePayload = {
          reference,
          artist_id: artist.id,
          artist_name: artist.name,
          style_id: style?.id || 'custom',
          style_name: style?.name || 'Custom Design',
          slot_date: slotDate,
          slot_time: slotTime,
          slot_key: slotKey,
          deposit_zar: 0,
          client_name: clientName,
          client_email: clientEmail,
          client_phone: clientPhone,
          placement,
          story_notes: storyNotes,
          status: 'awaiting_quotation',
          ref_storage_path: refStored?.path ?? null,
          ref_original_name: refStored?.originalName ?? null,
          ref_mime_type: refStored?.mimeType ?? null,
        };

        let insertRes = await fetch(sbUrl(env, '/rest/v1/bookings'), {
          method: 'POST',
          headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
          body: JSON.stringify(basePayload),
        });

        if (!insertRes.ok) {
          const firstErr = await parseSupabaseError(insertRes, errText);
          if (firstErr.includes('bookings_status_check') || firstErr.includes('check constraint')) {
            insertRes = await fetch(sbUrl(env, '/rest/v1/bookings'), {
              method: 'POST',
              headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
              body: JSON.stringify({ ...basePayload, status: 'pending_verification' }),
            });
          } else {
            return jsonResponse({ error: firstErr }, 400);
          }
        }

        if (!insertRes.ok) {
          const finalErr = await parseSupabaseError(insertRes, errText);
          if (finalErr.includes('duplicate key') || insertRes.status === 409) {
            return jsonResponse(
              { error: 'That time slot was just reserved or blocked. Please pick another slot.' },
              409
            );
          }
          return jsonResponse({ error: finalErr }, 400);
        }

        const insertedRows = (await insertRes.json()) as Array<Record<string, unknown>>;
        created = insertedRows[0] || { reference };
      }

      if (created?.id && created.status !== 'awaiting_quotation') {
        const patchRes = await fetch(
          sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(String(created.id))}`),
          {
            method: 'PATCH',
            headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
            body: JSON.stringify({ status: 'awaiting_quotation', deposit_zar: 0 }),
          }
        ).catch(() => null);
        if (!patchRes || !patchRes.ok) {
          await writeBookingMeta(env, String(created.id), String(created.reference || reference), {
            status: 'awaiting_quotation',
            depositZar: 0,
            depositPercent: edgeCms.studioSettings.depositPercent || 50,
          });
        }
      }

      const finalRef = String(created.reference || reference);
      const refSignedUrl = refStored?.path
        ? await createSupabaseSignedUrl(env, 'booking-references', refStored.path)
        : null;
      const notify = await dispatchStudioNotification(env, {
        event: 'booking_requested',
        reference: finalRef,
        toAdminEmail: edgeCms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `New Tattoo Quote Request: ${finalRef} (${clientName})`,
        summary: `${clientName} submitted a new custom tattoo request for ${slotDate} at ${slotTime}. Open /admin to review and issue a quote.`,
        trackingUrl: `${url.origin}/admin`,
        signedFileUrl: refSignedUrl || (refStored?.path ? `booking-references/${refStored.path}` : null),
        signedFileLabel: refStored
          ? `Design Reference: ${refStored.originalName}${refSignedUrl ? ' (5-min link)' : ' (private path)'}`
          : null,
        payload: {
          clientName,
          clientEmail,
          clientPhone,
          artist: artist.name,
          slotDate,
          slotTime,
          placement,
          notes: storyNotes || 'None provided',
          referenceFile: refStored?.originalName || 'None uploaded',
        },
      });

      return jsonResponse(
        {
          reference: finalRef,
          status: 'awaiting_quotation',
          slotDate,
          slotTime,
          depositPercent: edgeCms.studioSettings.depositPercent || 50,
          trackingUrl: `/track?ref=${encodeURIComponent(finalRef)}`,
          notificationChannel: notify.channel,
        },
        201
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Unable to submit booking request.' },
        400
      );
    }
  }

  // --- Private: Client Booking Lookup by exact Tattoo-XXXXXX + ownership verification ---
  const clientLookupMatch = pathname.match(/^\/api\/bookings\/([^/]+)$/);
  if (clientLookupMatch && request.method === 'GET' && hasSupabaseService(env)) {
    const privateHeaders = {
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow',
    };
    if (!checkEdgeTrackRateLimit(request)) {
      return jsonResponse({ error: 'Too many lookup attempts. Please wait a minute and try again.' }, 429, privateHeaders);
    }
    const ref = decodeURIComponent(clientLookupMatch[1]!).trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const suppliedEmail =
      request.headers.get('x-booking-email') || url.searchParams.get('email') || '';
    const adminSession = await getAdminSession(request, env);
    const cookies = parseCookies(request.headers.get('cookie'));
    const clientSession = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
    if (!adminSession && !clientSession && !suppliedEmail.trim()) {
      return jsonResponse(
        { error: 'Please provide both your Tattoo-XXXXXX reference and the email used on your booking.' },
        401,
        privateHeaders
      );
    }
    const res = await fetch(
      sbUrl(
        env,
        `/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&reference=ilike.${encodeURIComponent(
          ref
        )}&limit=1`
      ),
      { headers: supabaseHeaders(env) }
    );
    const rows = res.ok ? ((await res.json()) as Array<Record<string, unknown>>) : [];
    if (!rows[0]) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const mapped = mapSupabaseBooking(rows[0]);
    const allowed = await isAuthorizedForEdgeBooking(request, env, mapped, suppliedEmail);
    if (!allowed) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const [metaMap, edgeCms] = await Promise.all([
      readBookingMetaMap(env, mapped.reference),
      fetchEdgeCms(env),
    ]);
    return jsonResponse(
      toEdgeClientStatus(applyBookingMeta(mapped, metaMap.get(mapped.reference.toLowerCase())), edgeCms),
      200,
      privateHeaders
    );
  }

  // --- Private: Step 3 — Client Accept/Decline Quote (ownership verified) ---
  const respondMatch = pathname.match(/^\/api\/bookings\/([^/]+)\/respond$/);
  if (respondMatch && request.method === 'POST' && hasSupabaseService(env)) {
    const privateHeaders = {
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow',
    };
    if (!checkEdgeTrackRateLimit(request)) {
      return jsonResponse({ error: 'Too many attempts. Please wait a minute and try again.' }, 429, privateHeaders);
    }
    const ref = decodeURIComponent(respondMatch[1]!).trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      reason?: string;
      clientEmail?: string;
    };
    const action = body.action === 'decline' ? 'decline' : body.action === 'accept' ? 'accept' : '';
    if (!action) return jsonResponse({ error: 'Invalid action.' }, 400, privateHeaders);
    const nextStatus = action === 'accept' ? 'accepted' : 'declined';
    const now = new Date().toISOString();
    const lookupRes = await fetch(
      sbUrl(
        env,
        `/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&reference=ilike.${encodeURIComponent(
          ref
        )}&limit=1`
      ),
      { headers: supabaseHeaders(env) }
    );
    const foundRows = lookupRes.ok ? ((await lookupRes.json()) as Array<Record<string, unknown>>) : [];
    if (!foundRows[0]) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const mapped = mapSupabaseBooking(foundRows[0]);
    const allowed = await isAuthorizedForEdgeBooking(
      request,
      env,
      mapped,
      body.clientEmail || request.headers.get('x-booking-email')
    );
    if (!allowed) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    await fetch(
      sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(mapped.id)}`),
      {
        method: 'PATCH',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({ status: nextStatus, updated_at: now }),
      }
    ).catch(() => null);
    const metaPatch: BookingMetaOverlay = {
      status: nextStatus,
      clientAcceptedAt: action === 'accept' ? now : null,
      clientDeclinedReason: action === 'decline' ? String(body.reason || '') : null,
    };
    await writeBookingMeta(env, mapped.id, mapped.reference, metaPatch);
    const [metaMap, edgeCms] = await Promise.all([
      readBookingMetaMap(env, mapped.reference),
      fetchEdgeCms(env),
    ]);
    return jsonResponse(
      toEdgeClientStatus(
        applyBookingMeta(
          { ...mapped, status: nextStatus },
          { ...(metaMap.get(mapped.reference.toLowerCase()) || {}), ...metaPatch }
        ),
        edgeCms
      ),
      200,
      privateHeaders
    );
  }

  // --- Private: Step 4 — Upload Deposit POP after quote acceptance (ownership verified) ---
  const proofMatch = pathname.match(/^\/api\/bookings\/([^/]+)\/proof$/);
  if (proofMatch && request.method === 'POST' && hasSupabaseService(env)) {
    const privateHeaders = {
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow',
    };
    if (!checkEdgeTrackRateLimit(request)) {
      return jsonResponse({ error: 'Too many attempts. Please wait a minute and try again.' }, 429, privateHeaders);
    }
    const ref = decodeURIComponent(proofMatch[1]!).trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const body = (await request.json().catch(() => ({}))) as {
      proofOfPayment?: { name?: string; mimeType?: string; base64Data?: string };
      clientEmail?: string;
    };
    if (!body.proofOfPayment?.base64Data) {
      return jsonResponse({ error: 'Proof of payment file is required.' }, 400, privateHeaders);
    }
    const lookupRes = await fetch(
      sbUrl(
        env,
        `/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&reference=ilike.${encodeURIComponent(
          ref
        )}&limit=1`
      ),
      { headers: supabaseHeaders(env) }
    );
    const foundRows = lookupRes.ok ? ((await lookupRes.json()) as Array<Record<string, unknown>>) : [];
    if (!foundRows[0]) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const baseMapped = mapSupabaseBooking(foundRows[0]);
    const allowed = await isAuthorizedForEdgeBooking(
      request,
      env,
      baseMapped,
      body.clientEmail || request.headers.get('x-booking-email')
    );
    if (!allowed) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const metaMap = await readBookingMetaMap(env, String(foundRows[0].reference || ref));
    const current = applyBookingMeta(
      baseMapped,
      metaMap.get(String(foundRows[0].reference || ref).toLowerCase())
    );
    if (current.status !== 'accepted' && current.status !== 'rejected') {
      return jsonResponse(
        { error: 'Please accept your quotation before uploading deposit proof of payment.' },
        409,
        privateHeaders
      );
    }

    const stored = await uploadToSupabaseBucket(env, 'proofs-of-payment', body.proofOfPayment);
    const now = new Date().toISOString();
    let patchRes = await fetch(
      sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(current.id)}`),
      {
        method: 'PATCH',
        headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
        body: JSON.stringify({
          status: 'deposit_pending_verification',
          pop_storage_path: stored.path,
          pop_original_name: stored.originalName,
          pop_mime_type: stored.mimeType,
          updated_at: now,
        }),
      }
    );
    if (!patchRes.ok) {
      patchRes = await fetch(
        sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(current.id)}`),
        {
          method: 'PATCH',
          headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
          body: JSON.stringify({
            status: 'pending_verification',
            pop_storage_path: stored.path,
            pop_original_name: stored.originalName,
            pop_mime_type: stored.mimeType,
            updated_at: now,
          }),
        }
      );
    }
    if (!patchRes.ok) {
      return jsonResponse({ error: await parseSupabaseError(patchRes, 'Failed to save proof of payment') }, 502);
    }
    const rows = (await patchRes.json()) as Array<Record<string, unknown>>;
    const updatedBase = rows[0] ? mapSupabaseBooking(rows[0]) : current;
    await writeBookingMeta(env, updatedBase.id, updatedBase.reference, {
      status: 'deposit_pending_verification',
    });
    const mapped = applyBookingMeta(updatedBase, {
      ...(metaMap.get(updatedBase.reference.toLowerCase()) || {}),
      status: 'deposit_pending_verification',
    });
    const edgeCms = await fetchEdgeCms(env);
    const popSignedUrl = await createSupabaseSignedUrl(env, 'proofs-of-payment', stored.path);
    await dispatchStudioNotification(env, {
      event: 'deposit_pop_uploaded',
      reference: mapped.reference,
      toAdminEmail: edgeCms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
      subject: `Deposit POP Uploaded: ${mapped.reference} (R${mapped.depositZar})`,
      summary: `${mapped.clientName} uploaded EFT proof of payment for the ${mapped.depositPercent}% deposit (R${mapped.depositZar}.00) under ${mapped.reference}. Review in /admin to confirm the slot.`,
      trackingUrl: `${url.origin}/admin`,
      ctaLabel: 'Review POP in Admin',
      signedFileUrl: popSignedUrl || `proofs-of-payment/${stored.path}`,
      signedFileLabel: `Proof of Payment: ${stored.originalName}${popSignedUrl ? ' (5-min link)' : ' (private path)'}`,
      payload: {
        clientName: mapped.clientName,
        clientEmail: mapped.clientEmail,
        clientPhone: mapped.clientPhone,
        depositDue: `R${mapped.depositZar}.00`,
        slotDate: mapped.slotDate,
        slotTime: mapped.slotTime,
      },
    });
    // Notify client that deposit POP was received & direct them to complete the Disclosure & Consent Form
    await dispatchStudioNotification(env, {
      event: 'deposit_pop_uploaded',
      reference: mapped.reference,
      toClientEmail: mapped.clientEmail,
      subject: `Deposit Proof Received — Next Step: Disclosure Form (${mapped.reference})`,
      summary: `Hi ${mapped.clientName}, thank you! We received your ${mapped.depositPercent}% deposit proof of payment (R${mapped.depositZar}.00) for your session on ${mapped.slotDate} at ${mapped.slotTime}. Our team is verifying your EFT manually.`,
      nextSteps: [
        'Sign your Disclosure & Consent Form BEFORE your tattoo session: open your Client Account Files Vault (/account) to sign digitally or print, sign, and upload a scan/photo.',
        'Wait for our confirmation email once your EFT clears (typically within 1 business day).',
        `Bring valid government photo ID (18+ required) and eat well before arriving at ${BUSINESS_CONFIG.address.full}.`,
      ],
      trackingUrl: `${url.origin}/account`,
      ctaLabel: 'Open Disclosure & Consent Form',
      secondaryUrl: `${url.origin}/track?ref=${encodeURIComponent(mapped.reference)}`,
      secondaryLabel: 'Track Booking Status',
      payload: {
        clientName: mapped.clientName,
        artist: mapped.artistName,
        slotDate: mapped.slotDate,
        slotTime: mapped.slotTime,
        depositDue: `R${mapped.depositZar}.00`,
        finalBalance: `R${mapped.finalBalanceZar}.00 (due on completion via Cash or EFT)`,
      },
    });
    return jsonResponse(toEdgeClientStatus(mapped, edgeCms));
  }

  // --- Client Accounts & Portal ---
  if (pathname === '/api/client/auth/status' && request.method === 'GET') {
    const cookies = parseCookies(request.headers.get('cookie'));
    const session = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
    if (!session) {
      return jsonResponse({ authenticated: false, client: null });
    }
    const clients = await readEdgeClients(env);
    const found = clients.find((c) => c.id === session.clientId);
    if (!found) {
      return jsonResponse({ authenticated: false, client: null }, 200, {
        'Set-Cookie': makeCookie(CLIENT_SESSION_COOKIE_NAME, '', 0),
      });
    }
    const { passwordHash: _omit, ...profile } = found;
    return jsonResponse({ authenticated: true, client: profile });
  }

  if (pathname === '/api/client/auth/register' && request.method === 'POST') {
    if (!hasValidCsrfOrigin(request)) {
      return jsonResponse({ error: 'Request origin verification failed.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const firstName = String(body.firstName || '').trim().slice(0, 60);
    const lastName = String(body.lastName || '').trim().slice(0, 60);
    const phone = String(body.phone || '').trim().slice(0, 40);
    const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
    const dateOfBirth = String(body.dateOfBirth || '').trim();
    const password = String(body.password || '');

    if (firstName.length < 2 || lastName.length < 2) {
      return jsonResponse({ error: 'Please provide your first and last name.' }, 400);
    }
    if (phone.replace(/[^\d]/g, '').length < 7) {
      return jsonResponse({ error: 'Please provide a valid phone or WhatsApp number.' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: 'Please provide a valid email address.' }, 400);
    }
    if (!isAtLeast18Edge(dateOfBirth)) {
      return jsonResponse(
        {
          error: `You must be at least ${BUSINESS_CONFIG.bookingPolicy.minimumAge} years old to create an account and book a tattoo session.`,
        },
        400
      );
    }
    if (password.length < 8) {
      return jsonResponse({ error: 'Password must be at least 8 characters.' }, 400);
    }

    const existing = await readEdgeClients(env);
    if (existing.some((c) => c.email === email)) {
      return jsonResponse(
        { error: 'An account with this email already exists. Please sign in instead.' },
        409
      );
    }
    const client: StoredEdgeClient = {
      id: crypto.randomUUID(),
      firstName,
      lastName,
      phone,
      email,
      dateOfBirth,
      passwordHash: await hashEdgePassword(password),
      createdAt: new Date().toISOString(),
    };
    await saveEdgeClient(env, client);
    const token = await signClientSessionToken(env, client.id, client.email);
    const { passwordHash: _omit, ...profile } = client;
    return jsonResponse({ authenticated: true, client: profile }, 201, {
      'Set-Cookie': makeCookie(CLIENT_SESSION_COOKIE_NAME, token, 60 * 60 * 24 * 14),
    });
  }

  if (pathname === '/api/client/auth/login' && request.method === 'POST') {
    if (!hasValidCsrfOrigin(request)) {
      return jsonResponse({ error: 'Request origin verification failed.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as { email?: string; password?: string };
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) {
      return jsonResponse({ error: 'Email and password are required.' }, 400);
    }
    const clients = await readEdgeClients(env);
    const found = clients.find((c) => c.email === email);
    if (!found || !(await verifyEdgePassword(password, found.passwordHash))) {
      return jsonResponse({ error: 'Invalid email or password.' }, 401);
    }
    const token = await signClientSessionToken(env, found.id, found.email);
    const { passwordHash: _omit, ...profile } = found;
    return jsonResponse({ authenticated: true, client: profile }, 200, {
      'Set-Cookie': makeCookie(CLIENT_SESSION_COOKIE_NAME, token, 60 * 60 * 24 * 14),
    });
  }

  if (pathname === '/api/client/auth/logout' && request.method === 'POST') {
    return jsonResponse({ ok: true }, 200, {
      'Set-Cookie': makeCookie(CLIENT_SESSION_COOKIE_NAME, '', 0),
    });
  }

  if (pathname === '/api/client/auth/forgot-password' && request.method === 'POST') {
    if (!hasValidCsrfOrigin(request)) {
      return jsonResponse({ error: 'Request origin verification failed.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as { email?: string };
    const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
    }

    const now = Date.now();
    const rawIp =
      (request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-forwarded-for') ||
        'unknown')
        .split(',')[0]
        ?.trim() || 'unknown';
    const recentIp = (edgeResetIpHits.get(rawIp) || []).filter((ts) => now - ts < 15 * 60 * 1000);
    if (recentIp.length >= 8) {
      return jsonResponse(
        { error: 'Too many password reset requests. Please wait a few minutes and try again.' },
        429
      );
    }
    recentIp.push(now);
    edgeResetIpHits.set(rawIp, recentIp);

    const neutralMessage =
      'If an account exists for that email, we have sent a password reset link via email. Please check your inbox and spam folder.';
    const lastSent = edgeResetEmailCooldown.get(email) || 0;
    if (now - lastSent < 60 * 1000) {
      return jsonResponse({ ok: true, message: neutralMessage });
    }
    edgeResetEmailCooldown.set(email, now);

    const clients = await readEdgeClients(env);
    const found = clients.find((c) => c.email === email);
    if (found) {
      const token = await signEdgePasswordResetToken(
        env,
        found.id,
        found.email,
        found.passwordHash
      );
      const resetUrl = `${url.origin}/account?resetToken=${encodeURIComponent(token)}`;
      await dispatchStudioNotification(env, {
        event: 'password_reset',
        reference: 'ACCOUNT-SECURITY',
        toClientEmail: found.email,
        subject: 'Reset Your RainSmiles Ink Password',
        summary: `Hi ${found.firstName}, we received a request to reset the password for your RainSmiles Ink client account. Click the button below to choose a new password. This single-use link expires in 30 minutes.`,
        nextSteps: [
          'Click "Reset My Password" below to open the secure password form on RainSmiles Ink.',
          'Choose a strong password that is at least 8 characters long.',
          'If you did not request this email, you can safely ignore it — your password will remain unchanged.',
        ],
        trackingUrl: resetUrl,
        ctaLabel: 'Reset My Password',
      });
    }

    return jsonResponse({ ok: true, message: neutralMessage });
  }

  if (pathname === '/api/client/auth/reset-password' && request.method === 'POST') {
    if (!hasValidCsrfOrigin(request)) {
      return jsonResponse({ error: 'Request origin verification failed.' }, 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      token?: string;
      newPassword?: string;
    };
    const token = String(body.token || '').trim();
    const newPassword = String(body.newPassword || '');
    if (!token) {
      return jsonResponse({ error: 'Password reset token is required.' }, 400);
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      return jsonResponse({ error: 'New password must be between 8 and 128 characters.' }, 400);
    }
    const payload = await verifyEdgePasswordResetToken(env, token);
    if (!payload) {
      return jsonResponse(
        { error: 'This password reset link is invalid or has expired. Please request a new one.' },
        400
      );
    }
    const clients = await readEdgeClients(env);
    const found = clients.find(
      (c) => c.id === payload.clientId && c.email === payload.email
    );
    if (!found) {
      return jsonResponse(
        {
          error:
            'This password reset link has already been used or is no longer valid. Please request a new one.',
        },
        400
      );
    }
    const currentFp = await fingerprintEdgePasswordHash(found.passwordHash);
    if (!timingSafeEqualStr(payload.pwfp, currentFp)) {
      return jsonResponse(
        {
          error:
            'This password reset link has already been used or is no longer valid. Please request a new one.',
        },
        400
      );
    }

    const nextHash = await hashEdgePassword(newPassword);
    const updated = await updateEdgeClientPasswordHash(env, found, nextHash);
    const sessionToken = await signClientSessionToken(env, updated.id, updated.email);
    const { passwordHash: _omit, ...profile } = updated;
    return jsonResponse({ authenticated: true, client: profile }, 200, {
      'Set-Cookie': makeCookie(CLIENT_SESSION_COOKIE_NAME, sessionToken, 60 * 60 * 24 * 14),
    });
  }

  if (pathname === '/api/client/bookings' && request.method === 'GET') {
    const cookies = parseCookies(request.headers.get('cookie'));
    const session = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
    if (!session) return jsonResponse({ error: 'Please sign in to your client account.' }, 401);

    let bookings: ReturnType<typeof toEdgeClientStatus>[] = [];
    if (hasSupabaseService(env)) {
      const [res, metaMap, edgeCms] = await Promise.all([
        fetch(
          sbUrl(
            env,
            `/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&client_email=ilike.${encodeURIComponent(
              session.email
            )}&order=created_at.desc&limit=50`
          ),
          { headers: supabaseHeaders(env) }
        ).catch(() => null),
        readBookingMetaMap(env),
        fetchEdgeCms(env),
      ]);
      if (res && res.ok) {
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        bookings = rows.map((r) => {
          const mapped = mapSupabaseBooking(r);
          return toEdgeClientStatus(
            applyBookingMeta(mapped, metaMap.get(mapped.reference.toLowerCase())),
            edgeCms
          );
        });
      }
    }
    const allDiscs = await readEdgeDisclosures(env);
    const disclosures = allDiscs.filter(
      (d) =>
        d.clientId === session.clientId ||
        d.clientEmail.toLowerCase() === session.email.toLowerCase()
    );
    return jsonResponse({ bookings, disclosures }, 200, { 'Cache-Control': 'private, no-store' });
  }

  const finalProofMatch = pathname.match(/^\/api\/bookings\/([^/]+)\/final-proof$/);
  if (finalProofMatch && request.method === 'POST' && hasSupabaseService(env)) {
    const privateHeaders = {
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      'X-Robots-Tag': 'noindex, nofollow',
    };
    if (!checkEdgeTrackRateLimit(request)) {
      return jsonResponse({ error: 'Too many attempts. Please wait a minute and try again.' }, 429, privateHeaders);
    }
    const ref = decodeURIComponent(finalProofMatch[1]!).trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const body = (await request.json().catch(() => ({}))) as {
      proofOfPayment?: { name?: string; mimeType?: string; base64Data?: string };
      clientEmail?: string;
    };
    if (!body.proofOfPayment?.base64Data) {
      return jsonResponse({ error: 'Final balance proof of payment is required.' }, 400, privateHeaders);
    }
    const lookupRes = await fetch(
      sbUrl(
        env,
        `/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&reference=ilike.${encodeURIComponent(
          ref
        )}&limit=1`
      ),
      { headers: supabaseHeaders(env) }
    );
    const lookupRows = lookupRes.ok ? ((await lookupRes.json()) as Array<Record<string, unknown>>) : [];
    if (!lookupRows[0]) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const lookupMapped = mapSupabaseBooking(lookupRows[0]);
    const allowed = await isAuthorizedForEdgeBooking(
      request,
      env,
      lookupMapped,
      body.clientEmail || request.headers.get('x-booking-email')
    );
    if (!allowed) {
      return jsonResponse({ error: 'No matching booking was found for that reference and email.' }, 404, privateHeaders);
    }
    const stored = await uploadToSupabaseBucket(env, 'proofs-of-payment', body.proofOfPayment);
    const patchRes = await fetch(
      sbUrl(
        env,
        `/rest/v1/bookings?id=eq.${encodeURIComponent(lookupMapped.id)}&status=eq.confirmed`
      ),
      {
        method: 'PATCH',
        headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
        body: JSON.stringify({ updated_at: new Date().toISOString() }),
      }
    );
    const rows = patchRes.ok ? ((await patchRes.json()) as Array<Record<string, unknown>>) : [];
    if (!rows[0]) {
      return jsonResponse(
        { error: 'Final balance payment is only available for confirmed bookings.' },
        409,
        privateHeaders
      );
    }
    const mapped = mapSupabaseBooking(rows[0]);
    const metaMap = await readBookingMetaMap(env, mapped.reference);
    await writeBookingMeta(env, mapped.id, mapped.reference, {
      finalBalanceStatus: 'pending_verification',
      finalReceiptOriginalName: stored.originalName,
    });
    const merged = applyBookingMeta(mapped, {
      ...(metaMap.get(mapped.reference.toLowerCase()) || {}),
      finalBalanceStatus: 'pending_verification',
      finalReceiptOriginalName: stored.originalName,
    });
    const edgeCms = await fetchEdgeCms(env);
    const popSignedUrl = await createSupabaseSignedUrl(env, 'proofs-of-payment', stored.path);
    await dispatchStudioNotification(env, {
      event: 'final_pop_uploaded',
      reference: merged.reference,
      toAdminEmail: edgeCms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
      subject: `Final Balance POP Uploaded: ${merged.reference}`,
      summary: `${merged.clientName} uploaded final balance EFT proof (${stored.originalName}) under ${merged.reference}.`,
      trackingUrl: `${url.origin}/admin`,
      signedFileUrl: popSignedUrl || `proofs-of-payment/${stored.path}`,
      signedFileLabel: `Final Balance POP: ${stored.originalName}`,
    });
    return jsonResponse({
      ...toEdgeClientStatus(merged, edgeCms),
      finalBalanceStatus: 'pending_verification',
      hasFinalBalanceReceipt: true,
      finalReceiptOriginalName: stored.originalName,
    });
  }

  const clientDiscAckMatch = pathname.match(/^\/api\/client\/disclosures\/([^/]+)\/acknowledge$/);
  if (clientDiscAckMatch && request.method === 'POST') {
    const cookies = parseCookies(request.headers.get('cookie'));
    const session = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
    if (!session) return jsonResponse({ error: 'Please sign in to your client account.' }, 401);
    const discId = clientDiscAckMatch[1]!;
    const body = (await request.json().catch(() => ({}))) as {
      signatureName?: string;
      attestedConsent?: boolean;
      signatureDataUrl?: string | null;
      signedFields?: Record<string, unknown> | null;
    };
    const signatureName = String(body.signatureName || '').trim().slice(0, 120);
    if (signatureName.length < 3 || !body.attestedConsent) {
      return jsonResponse(
        { error: 'Type your full legal name and tick the consent attestation box.' },
        400
      );
    }
    const all = await readEdgeDisclosuresRaw(env);
    const idx = all.findIndex((d) => d.id === discId);
    if (idx === -1) return jsonResponse({ error: 'Disclosure form not found.' }, 404);
    const disc = all[idx]!;
    if (disc.clientId !== session.clientId && disc.clientEmail.toLowerCase() !== session.email.toLowerCase()) {
      return jsonResponse({ error: 'You do not have access to this disclosure form.' }, 403);
    }
    const now = new Date().toISOString();
    const clientIp =
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const userAgent = String(request.headers.get('user-agent') || '').slice(0, 240);
    const sanitizedFields =
      body.signedFields && typeof body.signedFields === 'object'
        ? {
            idOrPassport: String(body.signedFields.idOrPassport || '').trim().slice(0, 60),
            emergencyContactName: String(body.signedFields.emergencyContactName || '').trim().slice(0, 100),
            emergencyContactPhone: String(body.signedFields.emergencyContactPhone || '').trim().slice(0, 40),
            allergiesOrConditions: String(body.signedFields.allergiesOrConditions || '').trim().slice(0, 400),
            fitAndSoberConfirmed: Boolean(body.signedFields.fitAndSoberConfirmed),
            aftercareUnderstood: Boolean(body.signedFields.aftercareUnderstood),
          }
        : null;

    let storedSigRef: string | null = body.signatureDataUrl ? String(body.signatureDataUrl) : null;
    if (storedSigRef && hasSupabaseService(env)) {
      try {
        const uploaded = await uploadToSupabaseBucket(env, 'booking-references', {
          name: `signature-${disc.bookingReference}.png`,
          mimeType: 'image/png',
          base64Data: storedSigRef,
        });
        storedSigRef = `sb://booking-references/${uploaded.path}`;
      } catch {
        // fallback cleanly to stored data URL if bucket upload fails
      }
    }

    const updated: DisclosureFormRecord = {
      ...disc,
      status: 'acknowledged',
      completionMethod: 'digital',
      acknowledgedAt: now,
      signatureName,
      attestedConsent: true,
      signedFields: sanitizedFields,
      signatureSignedUrl: storedSigRef,
      signedIp: clientIp,
      signedUserAgent: userAgent,
    };
    all[idx] = updated;
    await persistEdgeDisclosures(env, all);
    if (hasSupabaseService(env)) {
      await fetch(sbUrl(env, `/rest/v1/disclosures?id=eq.${encodeURIComponent(discId)}`), {
        method: 'PATCH',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          status: 'acknowledged',
          completion_method: 'digital',
          acknowledged_at: now,
          signature_name: signatureName,
          attested_consent: true,
          signature_data_url: storedSigRef,
          signed_ip: clientIp,
          signed_user_agent: userAgent,
        }),
      }).catch(() => {});
    }
    const edgeCms = await fetchEdgeCms(env);
    await dispatchStudioNotification(env, {
      event: 'disclosure_acknowledged',
      reference: updated.bookingReference,
      toAdminEmail: edgeCms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
      subject: `Disclosure Signed Digitally: ${updated.bookingReference} (${signatureName})`,
      summary: `${signatureName} digitally signed and attested "${updated.title}" for reference ${updated.bookingReference}.`,
      trackingUrl: `${url.origin}/admin`,
    });
    const [resolved] = await resolveDisclosureSignedUrls(env, [updated]);
    return jsonResponse(resolved || updated);
  }

  const clientDiscUploadMatch = pathname.match(/^\/api\/client\/disclosures\/([^/]+)\/upload-signed$/);
  if (clientDiscUploadMatch && request.method === 'POST') {
    const cookies = parseCookies(request.headers.get('cookie'));
    const session = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
    if (!session) return jsonResponse({ error: 'Please sign in to your client account.' }, 401);
    const discId = clientDiscUploadMatch[1]!;
    const body = (await request.json().catch(() => ({}))) as {
      signedDocument?: { name?: string; mimeType?: string; base64Data?: string };
    };
    if (!body.signedDocument?.base64Data) {
      return jsonResponse({ error: 'Please attach a signed disclosure scan or photo.' }, 400);
    }
    const all = await readEdgeDisclosuresRaw(env);
    const idx = all.findIndex((d) => d.id === discId);
    if (idx === -1) return jsonResponse({ error: 'Disclosure form not found.' }, 404);
    const disc = all[idx]!;
    if (disc.clientId !== session.clientId && disc.clientEmail.toLowerCase() !== session.email.toLowerCase()) {
      return jsonResponse({ error: 'You do not have access to this disclosure form.' }, 403);
    }
    const now = new Date().toISOString();
    const clientIp =
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const userAgent = String(request.headers.get('user-agent') || '').slice(0, 240);
    let storedDocRef = String(body.signedDocument.base64Data);
    if (hasSupabaseService(env)) {
      try {
        const uploaded = await uploadToSupabaseBucket(env, 'booking-references', body.signedDocument);
        storedDocRef = `sb://booking-references/${uploaded.path}`;
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to store signed disclosure copy.' },
          400
        );
      }
    }
    const updated: DisclosureFormRecord = {
      ...disc,
      status: 'acknowledged',
      completionMethod: 'printed_upload',
      acknowledgedAt: now,
      signedDocumentUrl: storedDocRef,
      signedIp: clientIp,
      signedUserAgent: userAgent,
    };
    all[idx] = updated;
    await persistEdgeDisclosures(env, all);
    if (hasSupabaseService(env)) {
      await fetch(sbUrl(env, `/rest/v1/disclosures?id=eq.${encodeURIComponent(discId)}`), {
        method: 'PATCH',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          status: 'acknowledged',
          completion_method: 'printed_upload',
          acknowledged_at: now,
          signed_document_url: storedDocRef,
          signed_ip: clientIp,
          signed_user_agent: userAgent,
        }),
      }).catch(() => {});
    }
    const edgeCms = await fetchEdgeCms(env);
    await dispatchStudioNotification(env, {
      event: 'disclosure_acknowledged',
      reference: updated.bookingReference,
      toAdminEmail: edgeCms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
      subject: `Signed Disclosure Uploaded: ${updated.bookingReference}`,
      summary: `Client uploaded signed printed disclosure "${updated.title}" for reference ${updated.bookingReference}.`,
      trackingUrl: `${url.origin}/admin`,
    });
    const [resolved] = await resolveDisclosureSignedUrls(env, [updated]);
    return jsonResponse(resolved || updated);
  }

  // --- Client Healed Tattoo Photo Submissions ---
  if (pathname === '/api/client/healed-photos' && request.method === 'GET') {
    const cookies = parseCookies(request.headers.get('cookie'));
    const session = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
    if (!session) return jsonResponse({ error: 'Please sign in to your client account.' }, 401);
    const all = await readEdgeHealedRaw(env);
    const mine = all.filter(
      (h) =>
        h.clientId === session.clientId ||
        h.clientEmail.toLowerCase() === session.email.toLowerCase()
    );
    const resolved = await resolveHealedSignedUrls(env, mine);
    return jsonResponse({ items: resolved });
  }

  if (pathname === '/api/client/healed-photos' && request.method === 'POST') {
    const cookies = parseCookies(request.headers.get('cookie'));
    const session = await verifyClientSessionToken(env, cookies[CLIENT_SESSION_COOKIE_NAME]);
    if (!session) return jsonResponse({ error: 'Please sign in to your client account.' }, 401);
    const body = (await request.json().catch(() => ({}))) as {
      photo?: { name?: string; mimeType?: string; base64Data?: string };
      title?: string;
      timeframe?: string;
      caption?: string;
      bookingReference?: string;
    };
    if (!body.photo?.base64Data) {
      return jsonResponse({ error: 'Please select a JPG or PNG photo of your healed tattoo.' }, 400);
    }
    const mime = String(body.photo.mimeType || '').toLowerCase();
    if (!mime.startsWith('image/')) {
      return jsonResponse({ error: 'Healed tattoo photos must be JPG, PNG, or WebP images.' }, 400);
    }
    let storedRef = String(body.photo.base64Data);
    let storedName = String(body.photo.name || 'healed-tattoo.jpg').slice(0, 80);
    if (hasSupabaseService(env)) {
      try {
        const uploaded = await uploadToSupabaseBucket(env, 'booking-references', body.photo);
        storedRef = `sb://booking-references/${uploaded.path}`;
        storedName = uploaded.originalName;
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Unable to upload healed photo.' },
          400
        );
      }
    }
    const clients = await readEdgeClients(env);
    const acct = clients.find((c) => c.id === session.clientId);
    const clientName = acct ? `${acct.firstName} ${acct.lastName}`.trim() : session.email;
    const now = new Date().toISOString();
    const submission: HealedPhotoSubmission = {
      id: crypto.randomUUID(),
      clientId: session.clientId,
      clientEmail: session.email.toLowerCase(),
      clientName,
      bookingReference: String(body.bookingReference || '').trim().slice(0, 40) || 'Portfolio',
      title: String(body.title || '').trim().slice(0, 100) || 'Healed Custom Piece',
      timeframe: String(body.timeframe || '').trim().slice(0, 60) || 'Healed 4–6 weeks',
      caption: String(body.caption || '').trim().slice(0, 300),
      photoMeta: {
        storedName,
        originalName: storedName,
        mimeType: mime,
        sizeBytes: 0,
        uploadedAt: now,
      },
      previewSignedUrl: storedRef,
      status: 'pending',
      publicImageUrl: null,
      submittedAt: now,
      reviewedAt: null,
    };
    const all = await readEdgeHealedRaw(env);
    all.unshift(submission);
    await persistEdgeHealed(env, all);
    const edgeCms = await fetchEdgeCms(env);
    await dispatchStudioNotification(env, {
      event: 'healed_photo_submitted',
      reference: submission.bookingReference,
      toAdminEmail: edgeCms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
      subject: `New Healed Tattoo Photo Submitted by ${clientName}`,
      summary: `${clientName} submitted a healed tattoo photo ("${submission.title}" · ${submission.timeframe}) for your review. Open /admin → Healed Photos to preview and publish directly to the Aftercare Gallery.`,
      trackingUrl: `${url.origin}/admin`,
      ctaLabel: 'Review Healed Photo',
      payload: {
        clientName,
        clientEmail: session.email,
        bookingReference: submission.bookingReference,
        timeframe: submission.timeframe,
        caption: submission.caption || 'None',
      },
    });
    const [resolved] = await resolveHealedSignedUrls(env, [submission]);
    return jsonResponse(resolved || submission, 201);
  }

  // --- Auth Status ---
  if (pathname === '/api/auth/status' && request.method === 'GET') {
    const session = await getAdminSession(request, env);
    const hasEnvPw = Boolean(env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.trim().length > 0);
    return jsonResponse({
      authenticated: Boolean(session),
      setupRequired: false,
      envManaged: hasEnvPw || hasSupabaseService(env),
      adminEmail: session?.email ?? null,
      role: session?.role ?? null,
    });
  }

  // --- Auth Login (ADMIN_PASSWORD or Supabase Auth) ---
  if (pathname === '/api/auth/login' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { email?: string; password?: string };
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!password) return jsonResponse({ error: 'Password is required.' }, 400);

    const envPw = env.ADMIN_PASSWORD?.trim();
    if (envPw && timingSafeEqualStr(password, envPw)) {
      const adminEmail = email || 'admin@rainsmilesink.co.za';
      const token = await signSessionToken(env, adminEmail, 'admin');
      return jsonResponse({ ok: true, email: adminEmail, role: 'admin' }, 200, {
        'Set-Cookie': makeCookie(SESSION_COOKIE_NAME, token, 60 * 60 * 12),
      });
    }

    // Optional Supabase Auth fallback for staff listed in admin_profiles
    const publicKey = getSupabasePublishableKey(env);
    if (env.SUPABASE_URL && publicKey && hasSupabaseService(env) && email) {
      const authRes = await fetch(sbUrl(env, '/auth/v1/token?grant_type=password'), {
        method: 'POST',
        headers: {
          apikey: publicKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      });
      if (authRes.ok) {
        const authData = (await authRes.json()) as { user?: { id?: string; email?: string } };
        const userId = authData.user?.id;
        if (userId) {
          const profRes = await fetch(
            sbUrl(env, `/rest/v1/admin_profiles?select=role,email&id=eq.${encodeURIComponent(userId)}&limit=1`),
            { headers: supabaseHeaders(env) }
          );
          if (profRes.ok) {
            const profs = (await profRes.json()) as Array<{ role: 'admin' | 'artist'; email: string }>;
            if (profs[0]) {
              const token = await signSessionToken(env, profs[0].email, profs[0].role);
              return jsonResponse({ ok: true, email: profs[0].email, role: profs[0].role }, 200, {
                'Set-Cookie': makeCookie(SESSION_COOKIE_NAME, token, 60 * 60 * 12),
              });
            }
          }
        }
      }
    }

    return jsonResponse({ error: 'Invalid credentials.' }, 401);
  }

  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    return jsonResponse({ ok: true }, 200, {
      'Set-Cookie': makeCookie(SESSION_COOKIE_NAME, '', 0),
    });
  }

  // --- Protected AI Caption Route (Cloudflare Workers AI — Llama 4 Scout) ---
  if (pathname === '/api/ai-caption' && request.method === 'POST') {
    const session = await getAdminSession(request, env);
    if (!session) return jsonResponse({ error: 'Authentication required.' }, 401);
    if (
      parseCookies(request.headers.get('cookie'))[SESSION_COOKIE_NAME] &&
      !hasValidCsrfOrigin(request)
    ) {
      return jsonResponse({ error: 'Request origin verification failed.' }, 403);
    }

    const body = (await request.json().catch(() => ({}))) as {
      imageBase64?: unknown;
      base64Data?: unknown;
      categories?: unknown;
      originalName?: unknown;
    };

    const rawImage = String(body.imageBase64 ?? body.base64Data ?? '').trim();
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(rawImage)) {
      return jsonResponse(
        { error: 'Please provide a valid base64 JPG, PNG, or WebP image data URI.' },
        400
      );
    }

    const imgBytes = base64ToBytes(rawImage);
    if (imgBytes.length === 0 || imgBytes.length > 5 * 1024 * 1024) {
      return jsonResponse({ error: 'Image must be between 1 byte and 5 MB.' }, 400);
    }

    const rawCategories = Array.isArray(body.categories) ? body.categories : [];
    const categories = Array.from(
      new Set(
        rawCategories
          .map((c) => String(c || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60))
          .filter(Boolean)
      )
    ).slice(0, 30);
    if (categories.length === 0) {
      categories.push('Main');
    }

    const defaultCategory = categories.includes('Main') ? 'Main' : categories[0]!;
    const cleanText = (val: unknown, maxLen: number): string =>
      String(val ?? '')
        .replace(/[\u0000-\u001F\u007F]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);

    const buildFallback = () => ({
      title: 'Custom Tattoo Artwork',
      category: defaultCategory,
      alt: 'Custom tattoo design by RainSmiles Ink Midrand',
      description:
        'Custom tattoo artwork crafted at RainSmiles Ink in Midrand, Johannesburg. Reach out for a consultation to plan your next piece.',
      fallback: true,
    });

    const matchCategory = (candidate: string): string => {
      const cleaned = candidate.trim().toLowerCase();
      if (!cleaned) return defaultCategory;
      const exact = categories.find((c) => c.toLowerCase() === cleaned);
      if (exact) return exact;
      const partial = categories.find(
        (c) => c.toLowerCase().includes(cleaned) || cleaned.includes(c.toLowerCase())
      );
      return partial || defaultCategory;
    };

    const parseAiJson = (rawOutput: unknown): Record<string, unknown> | null => {
      if (!rawOutput) return null;
      const root =
        typeof rawOutput === 'object' && rawOutput !== null && 'response' in rawOutput
          ? (rawOutput as { response?: unknown }).response
          : rawOutput;
      if (root && typeof root === 'object' && !Array.isArray(root)) {
        return root as Record<string, unknown>;
      }
      if (typeof root !== 'string') return null;
      let text = root.trim();
      text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const firstBrace = text.indexOf('{');
      const lastBrace = text.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        text = text.slice(firstBrace, lastBrace + 1);
      }
      try {
        const parsed = JSON.parse(text);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    };

    if (!env.AI || typeof env.AI.run !== 'function') {
      return jsonResponse(buildFallback(), 200);
    }

    try {
      const categoryListText = categories.join(', ');
      const aiResponse = await env.AI.run('@cf/meta/llama-4-scout-17b-16e-instruct', {
        messages: [
          {
            role: 'system',
            content:
              'You are an SEO copywriter for RainSmiles Ink, a custom tattoo studio in Midrand, Johannesburg, South Africa. Always respond with ONLY a single valid JSON object (no markdown fences, no commentary).',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Analyze this tattoo photograph and return ONLY valid JSON with these exact keys:
- "title": short, descriptive tattoo title (3 to 6 words, no quotes or hashtags)
- "category": MUST match exactly one of these existing portfolio categories: [${categoryListText}]
- "alt": concise SEO alt text describing the tattoo design, body placement if visible, and ending with or mentioning "RainSmiles Ink Midrand"
- "description": 1 to 2 natural, engaging sentences describing the artwork, linework/shading style, and craft for a portfolio caption.

Return ONLY the raw JSON object.`,
              },
              {
                type: 'image_url',
                image_url: {
                  url: rawImage,
                },
              },
            ],
          },
        ],
        max_tokens: 350,
      });

      const parsed = parseAiJson(aiResponse);
      if (!parsed) {
        return jsonResponse(buildFallback(), 200);
      }

      const fallback = buildFallback();
      const title = cleanText(parsed.title, 80) || fallback.title;
      const category = matchCategory(cleanText(parsed.category, 60));
      let alt = cleanText(parsed.alt, 180) || fallback.alt;
      if (!/rainsmiles/i.test(alt)) {
        alt = cleanText(`${alt} — RainSmiles Ink Midrand`, 180);
      }
      const description = cleanText(parsed.description, 360) || fallback.description;

      return jsonResponse(
        {
          title,
          category,
          alt,
          description,
          fallback: false,
        },
        200
      );
    } catch {
      return jsonResponse(buildFallback(), 200);
    }
  }

  // --- Protected Admin Routes ---
  if (pathname.startsWith('/api/admin/')) {
    const session = await getAdminSession(request, env);
    if (!session) return jsonResponse({ error: 'Authentication required.' }, 401);
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) &&
      parseCookies(request.headers.get('cookie'))[SESSION_COOKIE_NAME] &&
      !hasValidCsrfOrigin(request)
    ) {
      return jsonResponse({ error: 'Request origin verification failed.' }, 403);
    }
    if (pathname === '/api/admin/settings/notifications' && request.method === 'GET') {
      const edgeCms = await fetchEdgeCms(env);
      const hasResend = Boolean(env.RESEND_API_KEY?.trim());
      const hasWebhook = Boolean(env.NOTIFICATION_WEBHOOK_URL?.trim());
      return jsonResponse({
        adminNotificationEmail: edgeCms.studioSettings.adminNotificationEmail || '',
        emailRelayConfigured: hasResend || hasWebhook,
        relayProvider: hasWebhook ? 'webhook' : hasResend ? 'resend' : 'in_app_only',
      });
    }

    if (pathname === '/api/admin/settings/notification-email' && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as { adminNotificationEmail?: string };
      const email = String(body.adminNotificationEmail || '').trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return jsonResponse({ error: 'Please enter a valid notification email address.' }, 400);
      }
      const current = await fetchEdgeCms(env);
      const updated = sanitizeCmsContent({
        ...current,
        studioSettings: {
          ...current.studioSettings,
          adminNotificationEmail: email,
        },
        updatedAt: new Date().toISOString(),
      });
      const migrated = await migrateCmsDataUrisToAssets(env, updated, ctx);
      const saveRes = await persistEdgeCmsDetailed(env, migrated, email, ctx);
      if (!saveRes.ok && hasSupabaseService(env)) {
        return jsonResponse(
          {
            error:
              saveRes.error ||
              'Could not save notification email to Supabase. Check SUPABASE_SECRET_KEY permissions.',
          },
          502
        );
      }
      return jsonResponse({
        adminNotificationEmail: updated.studioSettings.adminNotificationEmail,
        emailRelayConfigured: Boolean(
          env.RESEND_API_KEY?.trim() || env.NOTIFICATION_WEBHOOK_URL?.trim()
        ),
      });
    }

    if (pathname === '/api/admin/settings/test-email' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { email?: string };
      const overrideEmail = String(body.email || '').trim().toLowerCase();
      if (overrideEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(overrideEmail)) {
        return jsonResponse({ error: 'Please enter a valid test email address.' }, 400);
      }
      const edgeCms = await fetchEdgeCms(env, ctx);
      const targetEmail = (
        overrideEmail ||
        edgeCms.studioSettings.adminNotificationEmail ||
        BUSINESS_CONFIG.contact.email
      ).trim();
      if (overrideEmail && overrideEmail !== edgeCms.studioSettings.adminNotificationEmail) {
        const updated = sanitizeCmsContent({
          ...edgeCms,
          studioSettings: {
            ...edgeCms.studioSettings,
            adminNotificationEmail: overrideEmail,
          },
          updatedAt: new Date().toISOString(),
        });
        await persistEdgeCms(env, updated, overrideEmail, ctx);
      }
      const hasRelay = Boolean(
        env.RESEND_API_KEY?.trim() || env.NOTIFICATION_WEBHOOK_URL?.trim()
      );
      if (!hasRelay) {
        return jsonResponse(
          {
            ok: false,
            channel: 'in_app_only',
            recipient: targetEmail,
            error:
              'RESEND_API_KEY is not configured in Cloudflare Workers Variables and Secrets.',
          },
          400
        );
      }
      const result = await dispatchStudioNotification(env, {
        event: 'booking_requested',
        reference: 'Tattoo-TEST01',
        toAdminEmail: targetEmail,
        subject: 'RainSmiles Ink Test Email Notification',
        summary: `This is a test booking notification to verify email delivery to ${targetEmail}.`,
        trackingUrl: `${url.origin}/admin`,
        payload: {
          configuredRecipient: targetEmail,
          sender:
            env.RESEND_FROM_EMAIL?.trim() || 'RainSmiles Ink <notifications@rainsmilesink.co.za>',
        },
      });
      if (!result.dispatched) {
        return jsonResponse(
          {
            ok: false,
            channel: result.channel,
            recipient: targetEmail,
            error: result.error || 'Email relay rejected the test message.',
          },
          502
        );
      }
      return jsonResponse({ ok: true, channel: result.channel, recipient: targetEmail });
    }

    // Admin CMS read (returns full unredacted settings including banking details & admin email)
    if (pathname === '/api/admin/cms' && request.method === 'GET') {
      const cmsMeta = await fetchEdgeCmsWithMeta(env, ctx);
      if (!cmsMeta.isLive) {
        return jsonResponse(
          { error: 'Unable to load live CMS content right now. Please try again.' },
          503,
          { 'Cache-Control': 'private, no-store' }
        );
      }
      return jsonResponse(externalizeCmsMedia(cmsMeta.cms), 200, {
        'Cache-Control': 'private, no-store',
      });
    }

    // Admin CMS update (only fetches existing CMS if legacy /api/media/ refs remain, and migrates inline data URIs to asset rows)
    if (pathname === '/api/admin/cms' && request.method === 'PUT') {
      try {
        const body = await request.json();
        const sanitized = sanitizeCmsContent({
          ...(body && typeof body === 'object' ? body : {}),
          updatedAt: new Date().toISOString(),
        });
        let existingCms: CmsContent | null = null;
        if (containsExternalizedMediaRef(sanitized)) {
          const existingMeta = await fetchEdgeCmsWithMeta(env, ctx);
          if (!existingMeta.isLive) {
            return jsonResponse(
              {
                error:
                  'Could not load existing stored images before saving. Please wait a moment and try again so your images are preserved.',
              },
              503
            );
          }
          existingCms = existingMeta.cms;
        }
        const rehydrated = rehydrateCmsMedia(sanitized, existingCms);
        const migrated = await migrateCmsDataUrisToAssets(env, rehydrated, ctx);
        const saveRes = await persistEdgeCmsDetailed(env, migrated, undefined, ctx);
        if (!saveRes.ok && hasSupabaseService(env)) {
          return jsonResponse(
            {
              error:
                saveRes.error ||
                'Could not persist CMS changes to Supabase. Check SUPABASE_SECRET_KEY permissions.',
            },
            502
          );
        }
        return jsonResponse(externalizeCmsMedia(migrated));
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Invalid CMS payload.' },
          400
        );
      }
    }

    // Admin CMS one-click image recovery (scans KV cache + audit_logs snapshots for missing data: URIs)
    if (pathname === '/api/admin/cms/recover-media' && request.method === 'POST') {
      try {
        const currentMeta = await fetchEdgeCmsWithMeta(env, ctx);
        if (!currentMeta.isLive) {
          return jsonResponse(
            { error: 'Unable to load current CMS content right now. Please try again.' },
            503
          );
        }

        const candidateSnapshots: CmsContent[] = [];
        let checkedSnapshots = 0;

        if (env.PROFILE_CACHE) {
          const kvRaw = await env.PROFILE_CACHE.get(CMS_CACHE_KEY).catch(() => null);
          if (kvRaw) {
            try {
              const kvParsed = sanitizeCmsContent(JSON.parse(kvRaw));
              candidateSnapshots.push(kvParsed);
              checkedSnapshots++;
            } catch {
              // ignore invalid KV payload
            }
          }
        }

        if (hasSupabaseService(env)) {
          const snapRes = await fetchWithTimeout(
            sbUrl(
              env,
              '/rest/v1/audit_logs?select=details,created_at&actor=eq.__sys_cms__&action=eq.sys_cms_snapshot&order=created_at.desc&limit=25'
            ),
            { headers: supabaseHeaders(env) },
            9000
          ).catch(() => null);
          if (snapRes && snapRes.ok) {
            try {
              const rows = (await snapRes.json()) as Array<{ details?: string }>;
              for (const row of rows) {
                if (!row.details) continue;
                try {
                  const parsed = sanitizeCmsContent(JSON.parse(row.details));
                  candidateSnapshots.push(parsed);
                  checkedSnapshots++;
                } catch {
                  // ignore malformed snapshot
                }
              }
            } catch {
              // ignore snapshot parse failures
            }
          }
        }

        const current = currentMeta.cms;
        const needsRestore = (url?: string | null) => isExternalizedMediaRef(url);
        const restoredKeys: string[] = [];
        const stillMissingKeys: string[] = [];

        const findBestSingle = (
          key: 'home-hero' | 'home-poster' | 'about-hero' | 'about-artist',
          getter: (c: CmsContent) => string | undefined
        ): string | undefined => {
          const currentVal = getter(current);
          if (!needsRestore(currentVal)) return currentVal;
          for (const snap of candidateSnapshots) {
            const val = getter(snap);
            if (isRealStoredMedia(val)) {
              restoredKeys.push(key);
              return val;
            }
          }
          stillMissingKeys.push(key);
          return currentVal;
        };

        const nextHomeHero = findBestSingle('home-hero', (c) => c.home?.heroBackgroundUrl);
        const nextHomePoster = findBestSingle('home-poster', (c) => c.home?.heroPosterUrl);
        const nextAboutHero = findBestSingle('about-hero', (c) => c.about?.heroBackgroundUrl);
        const nextAboutArtist = findBestSingle('about-artist', (c) => c.about?.artistImageUrl);

        const recoverCollection = <T extends { id: string; title: string; imageUrl: string }>(
          items: T[],
          prefix: 'portfolio-' | 'healed-',
          picker: (c: CmsContent) => Array<{ id: string; title?: string; imageUrl?: string }>
        ): T[] =>
          items.map((item) => {
            if (!needsRestore(item.imageUrl)) return item;
            for (const snap of candidateSnapshots) {
              const list = picker(snap) || [];
              const byId = list.find((s) => s.id === item.id && isRealStoredMedia(s.imageUrl));
              if (byId?.imageUrl) {
                restoredKeys.push(`${prefix}${item.id} (${item.title})`);
                return { ...item, imageUrl: byId.imageUrl };
              }
              const byTitle = list.find(
                (s) =>
                  s.title &&
                  s.title.trim().toLowerCase() === item.title.trim().toLowerCase() &&
                  isRealStoredMedia(s.imageUrl)
              );
              if (byTitle?.imageUrl) {
                restoredKeys.push(`${prefix}${item.id} (${item.title})`);
                return { ...item, imageUrl: byTitle.imageUrl };
              }
            }
            stillMissingKeys.push(`${prefix}${item.id} (${item.title})`);
            return item;
          });

        const nextPortfolio = recoverCollection(
          current.portfolioItems,
          'portfolio-',
          (c) => c.portfolioItems
        );
        const nextHealed = recoverCollection(
          current.healedGallery,
          'healed-',
          (c) => c.healedGallery
        );

        const updated: CmsContent =
          restoredKeys.length > 0
            ? {
                ...current,
                updatedAt: new Date().toISOString(),
                home: {
                  ...current.home,
                  heroBackgroundUrl: nextHomeHero || '',
                  heroPosterUrl: nextHomePoster || '',
                },
                about: {
                  ...current.about,
                  heroBackgroundUrl: nextAboutHero || '',
                  artistImageUrl: nextAboutArtist || '',
                },
                portfolioItems: nextPortfolio,
                healedGallery: nextHealed,
              }
            : current;

        if (restoredKeys.length > 0) {
          await persistEdgeCms(env, updated, undefined, ctx);
        }

        return jsonResponse({
          restoredCount: restoredKeys.length,
          restoredKeys,
          stillMissingKeys,
          checkedSnapshots,
          cms: externalizeCmsMedia(updated),
        });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Recovery scan failed.' },
          500
        );
      }
    }

    // Admin CMS image / video / PDF upload (stores content-addressed asset row & returns compact URL)
    if (pathname === '/api/admin/media' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        base64Data?: string;
        originalName?: string;
      };
      const raw = String(body.base64Data || '');
      const okMime = /^data:(image\/(jpeg|jpg|png|webp)|video\/(mp4|webm)|application\/pdf);base64,/i.test(
        raw
      );
      if (!raw || !okMime) {
        return jsonResponse(
          { error: 'Only valid JPG, PNG, WebP images, MP4/WebM videos, or PDF files are accepted.' },
          400
        );
      }
      const bytes = base64ToBytes(raw);
      const isVideo = /^data:video\//i.test(raw);
      const isPdf = /^data:application\/pdf/i.test(raw);
      const maxBytes = isVideo ? 20 * 1024 * 1024 : isPdf ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
      if (bytes.length > maxBytes) {
        return jsonResponse(
          {
            error: isVideo
              ? 'Video must be 20 MB or smaller.'
              : isPdf
              ? 'PDF must be 10 MB or smaller.'
              : 'Image must be 5 MB or smaller.',
          },
          400
        );
      }
      const keyIssue = diagnoseSupabaseKeyIssue(env);
      if (keyIssue && hasSupabaseService(env)) {
        return jsonResponse({ error: keyIssue }, 502);
      }
      const assetResult = await persistEdgeMediaAsset(env, raw, ctx, {
        warmCache: true,
        tryStorage: true,
        allowBucketEnsure: true,
      });
      return jsonResponse(
        {
          url: assetResult.url || raw,
          originalName: String(body.originalName || 'media').slice(0, 80),
          kind: isVideo ? 'video' : isPdf ? 'pdf' : 'image',
        },
        201
      );
    }

    if (!hasSupabaseService(env)) {
      return jsonResponse({ error: missingSupabaseDiagnostic(env) }, 503);
    }

    // List paginated bookings
    if (pathname === '/api/admin/bookings' && request.method === 'GET') {
      const status = url.searchParams.get('status') || 'all';
      const search = (url.searchParams.get('search') || '').trim();
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const pageSize = Math.min(50, Math.max(1, Number(url.searchParams.get('pageSize') || 15)));

      const [allRes, metaMap] = await Promise.all([
        fetchWithTimeout(
          sbUrl(
            env,
            '/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&order=created_at.desc&limit=500'
          ),
          { headers: supabaseHeaders(env) },
          10000
        ),
        readBookingMetaMap(env),
      ]);
      if (!allRes.ok) {
        return jsonResponse({ error: await parseSupabaseError(allRes, 'Failed to load bookings') }, 502);
      }
      const rawRows = (await allRes.json()) as Array<Record<string, unknown>>;
      const all = rawRows.map((r) => {
        const mapped = mapSupabaseBooking(r);
        return applyBookingMeta(mapped, metaMap.get(mapped.reference.toLowerCase()));
      });

      let filtered = all;
      if (status !== 'all') {
        if (status === 'deposit_pending_verification') {
          filtered = filtered.filter(
            (b) => b.status === 'deposit_pending_verification' || b.status === 'pending_verification'
          );
        } else {
          filtered = filtered.filter((b) => b.status === status);
        }
      }
      if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(
          (b) =>
            b.reference.toLowerCase().includes(q) ||
            b.clientName.toLowerCase().includes(q) ||
            b.clientEmail.toLowerCase().includes(q) ||
            b.styleName.toLowerCase().includes(q)
        );
      }

      const counts = {
        all: all.length,
        awaiting_quotation: all.filter((b) => b.status === 'awaiting_quotation').length,
        quoted: all.filter((b) => b.status === 'quoted').length,
        accepted: all.filter((b) => b.status === 'accepted').length,
        deposit_pending_verification: all.filter(
          (b) => b.status === 'deposit_pending_verification' || b.status === 'pending_verification'
        ).length,
        confirmed: all.filter((b) => b.status === 'confirmed').length,
        completed: all.filter((b) => b.status === 'completed').length,
        rejected: all.filter((b) => b.status === 'rejected' || b.status === 'declined').length,
        cancelled: all.filter((b) => b.status === 'cancelled').length,
        pendingTotalZar: all
          .filter(
            (b) => b.status === 'deposit_pending_verification' || b.status === 'pending_verification'
          )
          .reduce((acc, b) => acc + b.depositZar, 0),
      };

      const items = filtered.slice((page - 1) * pageSize, page * pageSize);
      return jsonResponse({ items, total: filtered.length, page, pageSize, counts });
    }

    // Step 2: Admin Issue Quotation (50% deposit auto-calculated)
    const quoteMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/quote$/);
    if (quoteMatch && request.method === 'POST') {
      const id = quoteMatch[1]!;
      const body = (await request.json().catch(() => ({}))) as {
        quotedTotalZar?: number;
        quoteNotes?: string;
      };
      const total = Math.round(Number(body.quotedTotalZar));
      if (!Number.isFinite(total) || total <= 0 || total > 500000) {
        return jsonResponse({ error: 'Valid quotation amount in ZAR is required.' }, 400);
      }
      const edgeCms = await fetchEdgeCms(env);
      const pct = edgeCms.studioSettings.depositPercent || 50;
      const depositZar = Math.round((total * pct) / 100);
      const balanceZar = Math.max(0, total - depositZar);
      const quoteNotes = String(body.quoteNotes || '').slice(0, 800);
      const now = new Date().toISOString();

      let patchRes = await fetch(
        sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(id)}`),
        {
          method: 'PATCH',
          headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
          body: JSON.stringify({
            status: 'quoted',
            deposit_zar: depositZar,
            updated_at: now,
          }),
        }
      );
      if (!patchRes.ok) {
        // Fallback if legacy bookings_status_check rejects 'quoted': update deposit_zar & write meta
        patchRes = await fetch(
          sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(id)}`),
          {
            method: 'PATCH',
            headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
            body: JSON.stringify({ deposit_zar: depositZar, updated_at: now }),
          }
        );
      }
      if (!patchRes.ok) {
        return jsonResponse({ error: await parseSupabaseError(patchRes, 'Failed to issue quote') }, 502);
      }
      const rows = (await patchRes.json()) as Array<Record<string, unknown>>;
      if (!rows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const base = mapSupabaseBooking(rows[0]);
      const metaPatch: BookingMetaOverlay = {
        status: 'quoted',
        quotedTotalZar: total,
        depositPercent: pct,
        depositZar,
        finalBalanceZar: balanceZar,
        quoteNotes,
        quotedAt: now,
        quotedBy: session.email,
      };
      await writeBookingMeta(env, base.id, base.reference, metaPatch);
      const mapped = applyBookingMeta(base, metaPatch);
      await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          booking_id: mapped.id,
          booking_reference: mapped.reference,
          actor: session.email,
          action: 'quote_issued',
          details: `Issued quotation of R${total} (${pct}% deposit: R${depositZar}).`,
        }),
      }).catch(() => {});
      const bank = edgeCms.studioSettings;
      await dispatchStudioNotification(env, {
        event: 'quote_issued',
        reference: mapped.reference,
        toClientEmail: mapped.clientEmail,
        subject: `Your RainSmiles Ink Quote & Next Steps — ${mapped.reference}`,
        summary: `Hi ${mapped.clientName}, thank you for choosing RainSmiles Ink! Your custom tattoo quotation is R${total}.00 (${pct}% manual EFT deposit required: R${depositZar}.00; remaining balance R${balanceZar}.00 due on completion).${mapped.quoteNotes ? ` Artist notes: ${mapped.quoteNotes}` : ''}`,
        nextSteps: [
          'Step 1: Open your booking tracker link below to review and Accept or Decline your quotation.',
          `Step 2: After accepting, pay the ${pct}% deposit (R${depositZar}.00) via manual EFT using mandatory reference ${mapped.reference}. Bank: ${bank.bankName} | Account: ${bank.accountNumber} | Branch: ${bank.branchCode} | Name: ${bank.accountHolder}.`,
          'Step 3: Upload your EFT Proof of Payment (PDF, JPG, or PNG) on the tracking page.',
          'Step 4: Sign your Disclosure & Consent Form in your Client Account Files Vault (/account) before your tattoo appointment.',
        ],
        trackingUrl: `${url.origin}/track?ref=${encodeURIComponent(mapped.reference)}`,
        ctaLabel: 'Review & Accept Quote',
        secondaryUrl: `${url.origin}/account`,
        secondaryLabel: 'Open Client Account & Disclosure Form',
        payload: {
          clientName: mapped.clientName,
          artist: mapped.artistName,
          slotDate: mapped.slotDate,
          slotTime: mapped.slotTime,
          placement: mapped.placement,
          quotedTotal: `R${total}.00`,
          depositDue: `R${depositZar}.00 (${pct}%)`,
          finalBalance: `R${balanceZar}.00`,
          eftReference: mapped.reference,
        },
      });
      return jsonResponse(mapped);
    }

    // Step 6: Admin Mark Session Completed & Final 50% Balance Paid
    const completeMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/complete$/);
    if (completeMatch && request.method === 'POST') {
      const id = completeMatch[1]!;
      const body = (await request.json().catch(() => ({}))) as {
        method?: string;
        notes?: string;
      };
      const method = body.method === 'cash' ? 'cash' : 'eft';
      const now = new Date().toISOString();
      let patchRes = await fetch(
        sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(id)}`),
        {
          method: 'PATCH',
          headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
          body: JSON.stringify({ status: 'completed', updated_at: now }),
        }
      );
      if (!patchRes.ok) {
        patchRes = await fetch(
          sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(id)}`),
          {
            method: 'PATCH',
            headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
            body: JSON.stringify({ updated_at: now }),
          }
        );
      }
      if (!patchRes.ok) {
        return jsonResponse({ error: await parseSupabaseError(patchRes, 'Failed to mark session completed') }, 502);
      }
      const rows = (await patchRes.json()) as Array<Record<string, unknown>>;
      if (!rows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const base = mapSupabaseBooking(rows[0]);
      const metaPatch: BookingMetaOverlay = {
        status: 'completed',
        completedAt: now,
        finalBalancePaidAt: now,
        finalBalanceMethod: method as 'eft' | 'cash',
        finalBalanceStatus: 'paid',
        finalBalanceNotes: String(body.notes || '').slice(0, 400),
      };
      await writeBookingMeta(env, base.id, base.reference, metaPatch);
      const mapped = applyBookingMeta(base, metaPatch);
      await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          booking_id: mapped.id,
          booking_reference: mapped.reference,
          actor: session.email,
          action: 'session_completed',
          details: `Marked session completed. Final balance settled via ${method.toUpperCase()}.`,
        }),
      }).catch(() => {});

      const edgeCms = await fetchEdgeCms(env);
      const totalQuoted = mapped.quotedTotalZar ?? mapped.depositZar + mapped.finalBalanceZar;
      await dispatchStudioNotification(env, {
        event: 'session_completed',
        reference: mapped.reference,
        toClientEmail: mapped.clientEmail,
        subject: `Thank you for choosing RainSmiles Ink — Official Receipt (${mapped.reference})`,
        summary: `Hi ${mapped.clientName}, thank you so much for trusting RainSmiles Ink with your story and skin! Your tattoo session is complete and your final balance of R${mapped.finalBalanceZar}.00 has been paid in full via ${method.toUpperCase()}. Please keep the official receipt below for your records.`,
        receipt: {
          receiptNumber: `RCP-${mapped.reference.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}-${new Date(now).getFullYear()}`,
          clientName: mapped.clientName,
          artistName: mapped.artistName,
          sessionDateTime: `${mapped.slotDate} at ${mapped.slotTime}`,
          placement: mapped.placement,
          quotedTotalZar: totalQuoted,
          depositPercent: mapped.depositPercent,
          depositPaidZar: mapped.depositZar,
          finalBalancePaidZar: mapped.finalBalanceZar,
          finalPaymentMethod: method.toUpperCase() as 'CASH' | 'EFT',
          paidAt: now,
          businessRegNumber: edgeCms.studioSettings.businessRegNumber || undefined,
        },
        nextSteps: [
          'Follow our day-by-day Aftercare Guide closely for the next 14 days (gentle wash, thin breathable balm, no soaking, sunburn, or picking).',
          'Once your tattoo is fully healed (around 4–6 weeks), please share healed photos in your Client Account ("Healed Photos" tab) so we can celebrate your artwork in our gallery!',
          'Reach out anytime if you have healing questions or want to plan your next piece.',
        ],
        trackingUrl: `${url.origin}/aftercare`,
        ctaLabel: 'Read Aftercare Guide',
        secondaryUrl: `${url.origin}/account`,
        secondaryLabel: 'Share Healed Photos in Account',
      });
      return jsonResponse(mapped);
    }

    // Export CSV
    if (pathname === '/api/admin/export-csv' && request.method === 'GET') {
      const status = url.searchParams.get('status') || 'all';
      const q =
        status === 'all'
          ? '/rest/v1/bookings?select=reference,status,client_name,client_email,client_phone,artist_name,style_name,slot_date,slot_time,deposit_zar,placement,rejection_reason,created_at,verified_at&order=created_at.desc'
          : `/rest/v1/bookings?select=reference,status,client_name,client_email,client_phone,artist_name,style_name,slot_date,slot_time,deposit_zar,placement,rejection_reason,created_at,verified_at&status=eq.${encodeURIComponent(
              status
            )}&order=created_at.desc`;
      const res = await fetch(sbUrl(env, q), { headers: supabaseHeaders(env) });
      const rows = res.ok ? ((await res.json()) as Array<Record<string, unknown>>) : [];
      const headers = [
        'Reference',
        'Status',
        'Client Name',
        'Client Email',
        'Client Phone',
        'Artist',
        'Style',
        'Slot Date',
        'Slot Time',
        'Deposit (ZAR)',
        'Placement',
        'Rejection Reason',
        'Created At',
        'Verified At',
      ];
      const csv = [
        headers.map(safeCsvCell).join(','),
        ...rows.map((r) =>
          [
            r.reference,
            r.status,
            r.client_name,
            r.client_email,
            r.client_phone,
            r.artist_name,
            r.style_name,
            r.slot_date,
            r.slot_time,
            r.deposit_zar,
            r.placement,
            r.rejection_reason,
            r.created_at,
            r.verified_at,
          ]
            .map((v) => safeCsvCell(v as string | number | null | undefined))
            .join(',')
        ),
      ].join('\r\n');
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="rainsmiles-bookings-${new Date().toISOString().split('T')[0]}.csv"`,
        },
      });
    }

    // Audit Logs
    if (pathname === '/api/admin/audit-logs' && request.method === 'GET') {
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') || 40)));
      const offset = (page - 1) * pageSize;
      const res = await fetch(
        sbUrl(
          env,
          `/rest/v1/audit_logs?select=id,booking_id,booking_reference,actor,action,details,created_at&actor=not.like.__sys_*&order=created_at.desc&limit=${pageSize}&offset=${offset}`
        ),
        { headers: supabaseHeaders(env) }
      );
      const rows = res.ok ? ((await res.json()) as Array<Record<string, unknown>>) : [];
      return jsonResponse({ items: rows.map(mapSupabaseAudit), total: rows.length, page, pageSize });
    }

    // Blocked Slots
    if (pathname === '/api/admin/slots/blocked' && request.method === 'GET') {
      const res = await fetch(
        sbUrl(
          env,
          '/rest/v1/blocked_slots?select=id,artist_id,slot_date,slot_time,slot_key,reason,created_by,created_at&order=slot_date.asc'
        ),
        { headers: supabaseHeaders(env) }
      );
      const rows = res.ok ? ((await res.json()) as Array<Record<string, unknown>>) : [];
      return jsonResponse({ items: rows.map(mapSupabaseBlocked) });
    }

    if (pathname === '/api/admin/slots/block' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        artistId?: string;
        slotDate?: string;
        slotTime?: string;
        reason?: string;
      };
      const artistId = body.artistId || BUSINESS_CONFIG.artists[0].id;
      const slotDate = String(body.slotDate || '');
      const slotTime = String(body.slotTime || '');
      const reason = String(body.reason || 'Studio unavailable').slice(0, 180);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
        return jsonResponse({ error: 'Valid date required.' }, 400);
      }
      const slotKey = `${slotDate}T${slotTime}|${artistId}`;
      const res = await fetchWithTimeout(
        sbUrl(env, '/rest/v1/blocked_slots'),
        {
          method: 'POST',
          headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
          body: JSON.stringify({ artist_id: artistId, slot_date: slotDate, slot_time: slotTime, slot_key: slotKey, reason }),
        },
        8000
      );
      if (!res.ok) {
        return jsonResponse({ error: await parseSupabaseError(res, 'Could not block slot') }, 400);
      }
      const rows = (await res.json()) as Array<Record<string, unknown>>;
      return jsonResponse(mapSupabaseBlocked(rows[0]!), 201);
    }

    const unblockMatch = pathname.match(/^\/api\/admin\/slots\/block\/([^/]+)$/);
    if (unblockMatch && request.method === 'DELETE') {
      await fetch(
        sbUrl(env, `/rest/v1/blocked_slots?id=eq.${encodeURIComponent(unblockMatch[1]!)}`),
        { method: 'DELETE', headers: supabaseHeaders(env) }
      );
      return jsonResponse({ ok: true });
    }

    // Verify Booking
    const verifyMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/verify$/);
    if (verifyMatch && request.method === 'POST') {
      const id = verifyMatch[1]!;
      const body = (await request.json().catch(() => ({}))) as { decision?: string; reason?: string };
      const decision = String(body.decision || '');
      const reason = String(body.reason || '').trim().slice(0, 400);
      if (!['confirmed', 'rejected', 'cancelled'].includes(decision)) {
        return jsonResponse({ error: 'Invalid decision.' }, 400);
      }
      if ((decision === 'rejected' || decision === 'cancelled') && reason.length < 3) {
        return jsonResponse({ error: 'Reason required.' }, 400);
      }

      const patchRes = await fetchWithTimeout(
        sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(id)}`),
        {
          method: 'PATCH',
          headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
          body: JSON.stringify({
            status: decision,
            rejection_reason: decision === 'confirmed' ? null : reason,
            updated_at: new Date().toISOString(),
            verified_at: new Date().toISOString(),
          }),
        },
        9000
      );
      if (!patchRes.ok) {
        return jsonResponse({ error: await parseSupabaseError(patchRes, 'Verification update failed') }, 502);
      }
      const updatedRows = (await patchRes.json()) as Array<Record<string, unknown>>;
      if (!updatedRows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const base = mapSupabaseBooking(updatedRows[0]);
      const metaMap = await readBookingMetaMap(env, base.reference);
      await writeBookingMeta(env, base.id, base.reference, {
        status: decision as BookingStatus,
      });
      const updated = applyBookingMeta(base, {
        ...(metaMap.get(base.reference.toLowerCase()) || {}),
        status: decision as BookingStatus,
      });

      await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          booking_id: updated.id,
          booking_reference: updated.reference,
          actor: session.email,
          action:
            decision === 'confirmed'
              ? 'eft_approved'
              : decision === 'rejected'
              ? 'eft_rejected'
              : 'booking_cancelled',
          details:
            decision === 'confirmed'
              ? `Approved manual EFT deposit (R${updated.depositZar}) for ${updated.slotDate} ${updated.slotTime}.`
              : `${decision} booking. Reason: ${reason}`,
        }),
      });
      await dispatchStudioNotification(env, {
        event: decision === 'confirmed' ? 'deposit_approved' : 'deposit_rejected',
        reference: updated.reference,
        toClientEmail: updated.clientEmail,
        subject:
          decision === 'confirmed'
            ? `Appointment Confirmed — ${updated.reference} (${updated.slotDate})`
            : `Deposit Update Required — ${updated.reference}`,
        summary:
          decision === 'confirmed'
            ? `Great news ${updated.clientName}! Your ${updated.depositPercent}% manual EFT deposit (R${updated.depositZar}.00) has been verified. Your tattoo session with ${updated.artistName} is officially confirmed for ${updated.slotDate} at ${updated.slotTime}.`
            : `Hi ${updated.clientName}, your deposit verification needs attention before we can confirm your slot. Reason: ${reason}`,
        nextSteps:
          decision === 'confirmed'
            ? [
                'Ensure your Disclosure & Consent Form is signed in your Client Account Files Vault (/account) BEFORE arriving.',
                `Arrive 10 minutes early at ${BUSINESS_CONFIG.address.full} with valid government photo ID (18+ required).`,
                'Eat a solid meal, hydrate well, avoid alcohol for 24 hours prior, and wear comfortable clothing for easy placement access.',
                `Remaining balance of R${updated.finalBalanceZar}.00 is payable on completion via EFT or Cash.`,
              ]
            : [
                'Open your booking tracking page below to review the note and upload a corrected Proof of Payment.',
                `Contact ${BUSINESS_CONFIG.contact.email} if you need assistance.`,
              ],
        trackingUrl:
          decision === 'confirmed'
            ? `${url.origin}/account`
            : `${url.origin}/track?ref=${encodeURIComponent(updated.reference)}`,
        ctaLabel: decision === 'confirmed' ? 'Complete Disclosure Form (/account)' : 'Update Proof of Payment',
        secondaryUrl:
          decision === 'confirmed'
            ? `${url.origin}/track?ref=${encodeURIComponent(updated.reference)}`
            : undefined,
        secondaryLabel: decision === 'confirmed' ? 'View Booking Tracker' : undefined,
        payload: {
          clientName: updated.clientName,
          artist: updated.artistName,
          slotDate: updated.slotDate,
          slotTime: updated.slotTime,
          placement: updated.placement,
          depositPaid: decision === 'confirmed' ? `R${updated.depositZar}.00 (Verified)` : `R${updated.depositZar}.00 (Pending)`,
          remainingBalance: `R${updated.finalBalanceZar}.00`,
        },
      });
      return jsonResponse(updated);
    }

    // Admin Disclosure Dispatch & Signed Copy Routes
    const sendDiscMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/disclosures$/);
    if (sendDiscMatch && request.method === 'POST') {
      const bookingId = sendDiscMatch[1]!;
      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        instructions?: string;
        useStudioConsentPdf?: boolean;
        requiresBeforeSession?: boolean;
        fileUrl?: string;
        fileName?: string;
      };
      const bkRes = await fetch(
        sbUrl(
          env,
          `/rest/v1/bookings?select=id,reference,client_email&id=eq.${encodeURIComponent(bookingId)}&limit=1`
        ),
        { headers: supabaseHeaders(env) }
      );
      const rows = bkRes.ok ? ((await bkRes.json()) as Array<Record<string, unknown>>) : [];
      if (!rows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const bk = rows[0];
      const edgeCms = await fetchEdgeCms(env);
      const safeFileUrl = body.fileUrl
        ? String(body.fileUrl)
        : body.useStudioConsentPdf
        ? edgeCms.studioSettings.consentFormUrl
        : '';
      const safeFileName = body.fileName
        ? String(body.fileName)
        : body.useStudioConsentPdf
        ? edgeCms.studioSettings.consentFormName || `RainSmiles-Ink-Disclosure-${String(bk.reference)}.pdf`
        : '';
      const now = new Date().toISOString();
      const record: DisclosureFormRecord = {
        id: crypto.randomUUID(),
        bookingId: String(bk.id),
        bookingReference: String(bk.reference),
        clientId: null,
        clientEmail: String(bk.client_email || '').toLowerCase(),
        title: String(body.title || 'Tattoo Health & Consent Disclosure').slice(0, 120),
        instructions: String(body.instructions || '').slice(0, 1500),
        fileUrl: safeFileUrl,
        fileName: safeFileName,
        status: 'sent',
        completionMethod: null,
        sentAt: now,
        sentBy: session.email,
        acknowledgedAt: null,
        signatureName: null,
        attestedConsent: false,
        requiresBeforeSession: body.requiresBeforeSession !== false,
      };
      const all = await readEdgeDisclosuresRaw(env);
      all.unshift(record);
      await persistEdgeDisclosures(env, all);
      if (hasSupabaseService(env)) {
        await fetch(sbUrl(env, '/rest/v1/disclosures'), {
          method: 'POST',
          headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
          body: JSON.stringify({
            id: record.id,
            booking_id: record.bookingId,
            booking_reference: record.bookingReference,
            client_email: record.clientEmail,
            title: record.title,
            instructions: record.instructions,
            file_url: record.fileUrl,
            file_name: record.fileName,
            status: 'sent',
            sent_at: now,
            sent_by: session.email,
            requires_before_session: record.requiresBeforeSession,
          }),
        }).catch(() => {});
      }
      await dispatchStudioNotification(env, {
        event: 'disclosure_sent',
        reference: record.bookingReference,
        toClientEmail: record.clientEmail,
        subject: `Action Required: Disclosure & Consent Form — ${record.bookingReference}`,
        summary: `RainSmiles Ink sent you "${record.title}" for your upcoming tattoo session. This must be completed prior to tattooing.`,
        nextSteps: [
          'Option 1 (Fastest): Sign in to your Client Account (/account), open the Files Vault tab, fill out the health & emergency details, draw your signature, and submit digitally.',
          'Option 2 (Paper Copy): Download/print the branded Disclosure PDF from your account, sign by hand, and upload a clear photo/scan or bring it on session day.',
          'Remember to bring valid government photo ID (18+ required).',
        ],
        trackingUrl: `${url.origin}/account`,
        ctaLabel: 'Open Files Vault & Sign Form',
        secondaryUrl: `${url.origin}/track?ref=${encodeURIComponent(record.bookingReference)}`,
        secondaryLabel: 'View Booking Tracker',
      });
      return jsonResponse(record, 201);
    }

    const adminDiscUploadMatch = pathname.match(/^\/api\/admin\/disclosures\/([^/]+)\/upload-signed$/);
    if (adminDiscUploadMatch && request.method === 'POST') {
      const discId = adminDiscUploadMatch[1]!;
      const body = (await request.json().catch(() => ({}))) as {
        signedDocument?: { name?: string; mimeType?: string; base64Data?: string };
      };
      if (!body.signedDocument?.base64Data) {
        return jsonResponse({ error: 'Signed document file is required.' }, 400);
      }
      const all = await readEdgeDisclosuresRaw(env);
      const idx = all.findIndex((d) => d.id === discId);
      if (idx === -1) return jsonResponse({ error: 'Disclosure form not found.' }, 404);
      const now = new Date().toISOString();
      let storedDocRef = String(body.signedDocument.base64Data);
      if (hasSupabaseService(env)) {
        try {
          const uploaded = await uploadToSupabaseBucket(env, 'booking-references', body.signedDocument);
          storedDocRef = `sb://booking-references/${uploaded.path}`;
        } catch (err) {
          return jsonResponse(
            { error: err instanceof Error ? err.message : 'Unable to store signed copy.' },
            400
          );
        }
      }
      const updated: DisclosureFormRecord = {
        ...all[idx]!,
        status: 'acknowledged',
        completionMethod: 'printed_upload',
        acknowledgedAt: now,
        signedDocumentUrl: storedDocRef,
      };
      all[idx] = updated;
      await persistEdgeDisclosures(env, all);
      if (hasSupabaseService(env)) {
        await fetch(sbUrl(env, `/rest/v1/disclosures?id=eq.${encodeURIComponent(discId)}`), {
          method: 'PATCH',
          headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
          body: JSON.stringify({
            status: 'acknowledged',
            completion_method: 'printed_upload',
            acknowledged_at: now,
            signed_document_url: storedDocRef,
          }),
        }).catch(() => {});
      }
      const [resolved] = await resolveDisclosureSignedUrls(env, [updated]);
      return jsonResponse(resolved || updated);
    }

    const delDiscMatch = pathname.match(/^\/api\/admin\/disclosures\/([^/]+)$/);
    if (delDiscMatch && request.method === 'DELETE') {
      const discId = delDiscMatch[1]!;
      const all = await readEdgeDisclosuresRaw(env);
      await persistEdgeDisclosures(
        env,
        all.filter((d) => d.id !== discId)
      );
      if (hasSupabaseService(env)) {
        await fetch(sbUrl(env, `/rest/v1/disclosures?id=eq.${encodeURIComponent(discId)}`), {
          method: 'DELETE',
          headers: supabaseHeaders(env),
        }).catch(() => {});
      }
      return jsonResponse({ ok: true });
    }

    // Admin Resend Quote Email
    const resendQuoteMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/resend-quote$/);
    if (resendQuoteMatch && request.method === 'POST') {
      const id = resendQuoteMatch[1]!;
      const bkRes = await fetch(
        sbUrl(env, `/rest/v1/bookings?select=*&id=eq.${encodeURIComponent(id)}&limit=1`),
        { headers: supabaseHeaders(env) }
      );
      const rows = bkRes.ok ? ((await bkRes.json()) as Array<Record<string, unknown>>) : [];
      if (!rows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const base = mapSupabaseBooking(rows[0]);
      const metaMap = await readBookingMetaMap(env, base.reference);
      const mapped = applyBookingMeta(base, metaMap.get(base.reference.toLowerCase()));
      if (mapped.quotedTotalZar === null) {
        return jsonResponse({ error: 'No quotation has been issued for this booking yet.' }, 400);
      }
      const edgeCms = await fetchEdgeCms(env);
      const bank = edgeCms.studioSettings;
      const result = await dispatchStudioNotification(env, {
        event: 'quote_issued',
        reference: mapped.reference,
        toClientEmail: mapped.clientEmail,
        subject: `Reminder: Your RainSmiles Ink Quote — ${mapped.reference}`,
        summary: `Hi ${mapped.clientName}, here is a reminder copy of your RainSmiles Ink quotation: R${mapped.quotedTotalZar}.00 (${mapped.depositPercent}% manual EFT deposit required: R${mapped.depositZar}.00; remaining balance R${mapped.finalBalanceZar}.00 due on completion).${mapped.quoteNotes ? ` Artist notes: ${mapped.quoteNotes}` : ''}`,
        nextSteps: [
          'Step 1: Open your booking tracker link below to review and Accept or Decline your quotation.',
          `Step 2: Pay the ${mapped.depositPercent}% deposit (R${mapped.depositZar}.00) via manual EFT using reference ${mapped.reference}. Bank: ${bank.bankName} | Account: ${bank.accountNumber} | Branch: ${bank.branchCode} | Name: ${bank.accountHolder}.`,
          'Step 3: Upload your EFT Proof of Payment on the tracking page.',
          'Step 4: Sign your Disclosure & Consent Form in your Client Account Files Vault (/account) before your session.',
        ],
        trackingUrl: `${url.origin}/track?ref=${encodeURIComponent(mapped.reference)}`,
        ctaLabel: 'Review & Accept Quote',
        secondaryUrl: `${url.origin}/account`,
        secondaryLabel: 'Open Client Account & Disclosure Form',
        payload: {
          clientName: mapped.clientName,
          artist: mapped.artistName,
          slotDate: mapped.slotDate,
          slotTime: mapped.slotTime,
          quotedTotal: `R${mapped.quotedTotalZar}.00`,
          depositDue: `R${mapped.depositZar}.00 (${mapped.depositPercent}%)`,
          finalBalance: `R${mapped.finalBalanceZar}.00`,
          eftReference: mapped.reference,
        },
      });
      return jsonResponse({ ok: result.dispatched, channel: result.channel, error: result.error || null });
    }

    // Admin Resend Disclosure Form Reminder
    const resendDiscMatch = pathname.match(/^\/api\/admin\/disclosures\/([^/]+)\/resend$/);
    if (resendDiscMatch && request.method === 'POST') {
      const discId = resendDiscMatch[1]!;
      const all = await readEdgeDisclosuresRaw(env);
      const disc = all.find((d) => d.id === discId);
      if (!disc) return jsonResponse({ error: 'Disclosure form not found.' }, 404);
      const result = await dispatchStudioNotification(env, {
        event: 'disclosure_sent',
        reference: disc.bookingReference,
        toClientEmail: disc.clientEmail,
        subject: `Reminder: Please Complete Your Disclosure Form — ${disc.bookingReference}`,
        summary: `This is a friendly reminder to complete "${disc.title}" before your RainSmiles Ink tattoo session.`,
        nextSteps: [
          'Option 1 (Fastest): Sign in to your Client Account (/account), open the Files Vault tab, fill out the health & emergency details, draw your signature, and submit digitally.',
          'Option 2 (Paper Copy): Download/print the branded Disclosure PDF from your account, sign by hand, and upload a scan/photo or bring it on session day.',
          'Bring valid government photo ID (18+ required).',
        ],
        trackingUrl: `${url.origin}/account`,
        ctaLabel: 'Open Files Vault & Sign Form',
        secondaryUrl: `${url.origin}/track?ref=${encodeURIComponent(disc.bookingReference)}`,
        secondaryLabel: 'View Booking Tracker',
      });
      return jsonResponse({ ok: result.dispatched, channel: result.channel, error: result.error || null });
    }

    // Admin Healed Photos Review & Publish Routes
    if (pathname === '/api/admin/healed-photos' && request.method === 'GET') {
      const all = await readEdgeHealedRaw(env);
      const resolved = await resolveHealedSignedUrls(env, all);
      return jsonResponse({ items: resolved });
    }

    const publishHealedMatch = pathname.match(/^\/api\/admin\/healed-photos\/([^/]+)\/publish$/);
    if (publishHealedMatch && request.method === 'POST') {
      const id = publishHealedMatch[1]!;
      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        timeframe?: string;
        caption?: string;
      };
      const all = await readEdgeHealedRaw(env);
      const idx = all.findIndex((h) => h.id === id);
      if (idx === -1) return jsonResponse({ error: 'Healed photo submission not found.' }, 404);
      const item = all[idx]!;

      // Copy image into public URL (base64 data URI for Worker KV compatibility)
      let publicUrl = item.previewSignedUrl || '';
      if (publicUrl.startsWith('sb://') && hasSupabaseService(env)) {
        const rest = publicUrl.slice('sb://'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx > 0) {
          const bucket = rest.slice(0, slashIdx);
          const objPath = rest.slice(slashIdx + 1);
          const dlRes = await fetch(sbUrl(env, `/storage/v1/object/${bucket}/${objPath}`), {
            headers: supabaseHeaders(env),
          });
          if (dlRes.ok) {
            const bytes = new Uint8Array(await dlRes.arrayBuffer());
            const contentType = dlRes.headers.get('content-type') || item.photoMeta.mimeType || 'image/jpeg';
            let binary = '';
            for (let i = 0; i < bytes.byteLength; i += 1) binary += String.fromCharCode(bytes[i]!);
            publicUrl = `data:${contentType};base64,${btoa(binary)}`;
          }
        }
      }

      const title = String(body.title || item.title).trim().slice(0, 100) || item.title;
      const timeframe = String(body.timeframe || item.timeframe).trim().slice(0, 60) || item.timeframe;
      const caption = String(body.caption ?? item.caption).trim().slice(0, 300);
      const galleryId = `healed-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();

      const updated: HealedPhotoSubmission = {
        ...item,
        status: 'published',
        title,
        timeframe,
        caption,
        publicImageUrl: publicUrl,
        reviewedAt: now,
      };
      all[idx] = updated;
      await persistEdgeHealed(env, all);

      // Append to edge CMS healedGallery and persist to Supabase + caches
      const cms = await fetchEdgeCms(env, ctx);
      const nextCms: CmsContent = sanitizeCmsContent({
        ...cms,
        healedGallery: [
          {
            id: galleryId,
            title,
            timeframe,
            caption: caption || `Shared by ${item.clientName} (${timeframe}).`,
            imageUrl: publicUrl,
            alt: `${title} — ${timeframe}`,
          },
          ...cms.healedGallery,
        ],
        updatedAt: now,
      });
      await persistEdgeCms(env, nextCms, undefined, ctx);
      if (hasSupabaseService(env)) {
        await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
          method: 'POST',
          headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
          body: JSON.stringify({
            booking_id: null,
            booking_reference: item.bookingReference,
            actor: session.email,
            action: 'healed_photo_published',
            details: `Published healed photo "${title}" (${timeframe}) from ${item.clientName}.`,
          }),
        }).catch(() => {});
      }
      const [resolved] = await resolveHealedSignedUrls(env, [updated]);
      return jsonResponse(resolved || updated);
    }

    const delHealedMatch = pathname.match(/^\/api\/admin\/healed-photos\/([^/]+)$/);
    if (delHealedMatch && request.method === 'DELETE') {
      const id = delHealedMatch[1]!;
      const all = await readEdgeHealedRaw(env);
      await persistEdgeHealed(
        env,
        all.filter((h) => h.id !== id)
      );
      return jsonResponse({ ok: true });
    }

    // Admin Booking Deletion (removes test/obsolete bookings and frees time slots)
    const delBookingMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)$/);
    if (delBookingMatch && request.method === 'DELETE') {
      const id = delBookingMatch[1]!;
      const lookupRes = await fetch(
        sbUrl(
          env,
          `/rest/v1/bookings?select=id,reference,client_name,slot_date,slot_time,pop_storage_path,ref_storage_path,final_receipt_storage_path&id=eq.${encodeURIComponent(id)}&limit=1`
        ),
        { headers: supabaseHeaders(env) }
      );
      const rows = lookupRes.ok ? ((await lookupRes.json()) as Array<Record<string, unknown>>) : [];
      if (!rows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const bk = rows[0];
      const ref = String(bk.reference || '');

      const removeStorage = async (bucket: string, storagePath: unknown) => {
        if (!storagePath) return;
        await fetch(sbUrl(env, `/storage/v1/object/${bucket}/${String(storagePath)}`), {
          method: 'DELETE',
          headers: supabaseHeaders(env),
        }).catch(() => {});
      };
      await Promise.all([
        removeStorage('proofs-of-payment', bk.pop_storage_path),
        removeStorage('booking-references', bk.ref_storage_path),
        removeStorage('final-receipts', bk.final_receipt_storage_path),
      ]);

      const allDiscs = await readEdgeDisclosures(env);
      const remainingDiscs = allDiscs.filter(
        (d) => d.bookingId !== id && d.bookingReference.toLowerCase() !== ref.toLowerCase()
      );
      if (remainingDiscs.length !== allDiscs.length) {
        await persistEdgeDisclosures(env, remainingDiscs);
      }
      await fetch(
        sbUrl(env, `/rest/v1/disclosures?booking_reference=ilike.${encodeURIComponent(ref)}`),
        { method: 'DELETE', headers: supabaseHeaders(env) }
      ).catch(() => {});
      await fetch(
        sbUrl(
          env,
          `/rest/v1/audit_logs?actor=eq.__sys_bk_meta__&booking_reference=ilike.${encodeURIComponent(ref)}`
        ),
        { method: 'DELETE', headers: supabaseHeaders(env) }
      ).catch(() => {});

      const delRes = await fetch(
        sbUrl(env, `/rest/v1/bookings?id=eq.${encodeURIComponent(id)}`),
        { method: 'DELETE', headers: supabaseHeaders(env) }
      );
      if (!delRes.ok) {
        return jsonResponse(
          { error: await parseSupabaseError(delRes, 'Could not delete booking') },
          502
        );
      }
      await fetch(sbUrl(env, '/rest/v1/audit_logs'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          booking_id: null,
          booking_reference: ref,
          actor: session.email,
          action: 'booking_deleted',
          details: `Deleted booking ${ref} (${String(bk.client_name || '')}, ${String(bk.slot_date || '')} ${String(bk.slot_time || '')}).`,
        }),
      }).catch(() => {});

      return jsonResponse({ ok: true, id, reference: ref });
    }

    const calMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)\/calendar-event$/);
    if (calMatch && request.method === 'POST') {
      const id = calMatch[1]!;
      const body = (await request.json().catch(() => ({}))) as { googleCalendarEventId?: string };
      const eventId = String(body.googleCalendarEventId || '').trim().slice(0, 200);
      if (!eventId) return jsonResponse({ error: 'Google Calendar event ID is required.' }, 400);
      const bkRes = await fetch(
        sbUrl(
          env,
          `/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&id=eq.${encodeURIComponent(
            id
          )}&limit=1`
        ),
        { headers: supabaseHeaders(env) }
      );
      const rows = bkRes.ok ? ((await bkRes.json()) as Array<Record<string, unknown>>) : [];
      if (!rows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const base = mapSupabaseBooking(rows[0]);
      await writeBookingMeta(env, base.id, base.reference, { googleCalendarEventId: eventId });
      const metaMap = await readBookingMetaMap(env, base.reference);
      return jsonResponse(
        applyBookingMeta(base, {
          ...(metaMap.get(base.reference.toLowerCase()) || {}),
          googleCalendarEventId: eventId,
        })
      );
    }

    // Booking Detail with Short-Lived Signed URLs
    const detailMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)$/);
    if (detailMatch && request.method === 'GET') {
      const id = detailMatch[1]!;
      const [bkRes, logRes, allDiscs, metaMap] = await Promise.all([
        fetch(
          sbUrl(
            env,
            `/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&id=eq.${encodeURIComponent(id)}&limit=1`
          ),
          { headers: supabaseHeaders(env) }
        ),
        fetch(
          sbUrl(
            env,
            `/rest/v1/audit_logs?select=id,booking_id,booking_reference,actor,action,details,created_at&booking_id=eq.${encodeURIComponent(id)}&actor=not.like.__sys_*&order=created_at.desc`
          ),
          { headers: supabaseHeaders(env) }
        ),
        readEdgeDisclosures(env),
        readBookingMetaMap(env),
      ]);
      const rows = bkRes.ok ? ((await bkRes.json()) as Array<Record<string, unknown>>) : [];
      if (!rows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const row = rows[0];
      const proofSignedUrl = row.pop_storage_path
        ? await createSupabaseSignedUrl(env, 'proofs-of-payment', String(row.pop_storage_path))
        : null;
      const referenceSignedUrl = row.ref_storage_path
        ? await createSupabaseSignedUrl(env, 'booking-references', String(row.ref_storage_path))
        : null;
      const logs = logRes.ok ? ((await logRes.json()) as Array<Record<string, unknown>>) : [];
      const base = mapSupabaseBooking(row);
      const mapped = applyBookingMeta(base, metaMap.get(base.reference.toLowerCase()));
      const disclosures = allDiscs.filter(
        (d) => d.bookingId === mapped.id || d.bookingReference === mapped.reference
      );

      return jsonResponse({
        ...mapped,
        proofSignedUrl,
        referenceSignedUrl,
        finalReceiptSignedUrl: null,
        disclosures,
        auditLogs: logs.map(mapSupabaseAudit),
      });
    }
  }

  return jsonResponse({ error: 'API route not found.' }, 404);
}
