import { BUSINESS_CONFIG } from '../src/config/business.ts';
import type {
  AdminBookingView,
  AuditLogEntry,
  BlockedSlot,
  BookingStatus,
  GoogleBusinessProfileData,
  GoogleReview,
} from '../src/types/studio.ts';
import { buildRobotsTxt, buildSitemapXml, injectSsrHtml } from '../server/ssr.ts';
import type { CfExecutionContext, CloudflareEnv } from './types.ts';

const SESSION_COOKIE_NAME = 'rsi_admin_session';
const CONSENT_COOKIE_NAME = 'rsi_consent_pref';
const PROFILE_CACHE_KEY = 'google_profile_v1';
const PROFILE_CACHE_TTL_SECONDS = 18 * 60 * 60; // 18 hours
const MAX_FILE_BYTES = BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

// Ephemeral fallback only when SESSION_SECRET env var is unset
let ephemeralSecret: string | null = null;
function getSessionSecret(env: CloudflareEnv): string {
  if (env.SESSION_SECRET && env.SESSION_SECRET.trim().length >= 16) {
    return env.SESSION_SECRET.trim();
  }
  if (!ephemeralSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    ephemeralSecret = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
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
  const sig = await hmacSign(getSessionSecret(env), encoded);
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
  const expected = await hmacSign(getSessionSecret(env), encoded);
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
  if (env.APP_URL && /^https?:\/\//.test(env.APP_URL)) {
    return env.APP_URL.replace(/\/+$/, '');
  }
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

function hasSupabaseService(env: CloudflareEnv): boolean {
  return Boolean(
    env.SUPABASE_URL &&
      /^https:\/\//.test(env.SUPABASE_URL) &&
      env.SUPABASE_SERVICE_ROLE_KEY
  );
}

function supabaseHeaders(env: CloudflareEnv, extra: Record<string, string> = {}): Record<string, string> {
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || '';
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function sbUrl(env: CloudflareEnv, pathAndQuery: string): string {
  return `${(env.SUPABASE_URL || '').replace(/\/+$/, '')}${pathAndQuery}`;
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
  return `RSI-${num}`;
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
    attribution:
      'RainSmiles Ink Studio Profile (connect GOOGLE_PLACES_API_KEY and GOOGLE_PLACE_ID for live ratings)',
  };
}

async function fetchEdgeGoogleProfile(
  env: CloudflareEnv,
  forceRefresh = false
): Promise<GoogleBusinessProfileData> {
  if (!forceRefresh && env.PROFILE_CACHE) {
    const cached = await env.PROFILE_CACHE.get(PROFILE_CACHE_KEY);
    if (cached) {
      try {
        return JSON.parse(cached) as GoogleBusinessProfileData;
      } catch {
        // ignore bad cache entry
      }
    }
  }

  const apiKey = env.GOOGLE_PLACES_API_KEY?.trim();
  const placeId = env.GOOGLE_PLACE_ID?.trim();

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

      const res = await fetch(endpoint, {
        headers: {
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': fieldMask,
        },
      });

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
        return live;
      }
    } catch {
      // fall through to Supabase snapshot or static fallback
    }
  }

  // Try optional Supabase gbp_sync_snapshots fallback
  if (hasSupabaseService(env)) {
    try {
      const res = await fetch(
        sbUrl(env, '/rest/v1/gbp_sync_snapshots?select=*&order=synced_at.desc&limit=1'),
        { headers: supabaseHeaders(env) }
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
          return merged;
        }
      }
    } catch {
      // fall through to static
    }
  }

  return buildStaticProfile();
}

function mapSupabaseBooking(row: Record<string, unknown>): AdminBookingView {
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
    depositZar: Number(row.deposit_zar || 0),
    clientName: String(row.client_name),
    clientEmail: String(row.client_email),
    clientPhone: String(row.client_phone),
    placement: String(row.placement),
    storyNotes: String(row.story_notes || ''),
    status: String(row.status) as BookingStatus,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
    hasProofOfPayment: Boolean(row.pop_storage_path),
    hasReferencePhoto: Boolean(row.ref_storage_path),
    proofOriginalName: row.pop_original_name ? String(row.pop_original_name) : null,
    referenceOriginalName: row.ref_original_name ? String(row.ref_original_name) : null,
    proofMimeType: row.pop_mime_type ? String(row.pop_mime_type) : null,
    referenceMimeType: row.ref_mime_type ? String(row.ref_mime_type) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    verifiedBy: row.verified_by ? String(row.verified_by) : null,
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
  const res = await fetch(sbUrl(env, `/storage/v1/object/${bucket}/${storedPath}`), {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY || '',
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY || ''}`,
      'Content-Type': verifiedMime,
      'x-upsert': 'false',
    },
    body: bytes.slice().buffer,
  });
  if (!res.ok) {
    throw new Error('Failed to store uploaded file securely.');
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
  if (pathname.startsWith('/assets/') || pathname.startsWith('/src/assets/')) return true;
  if (pathname === '/favicon.svg' || pathname === '/favicon.ico') return true;
  return /\.(js|mjs|css|jpg|jpeg|png|webp|avif|svg|ico|woff|woff2|ttf|map)$/i.test(pathname);
}

export async function handleEdgeRequest(
  request: Request,
  env: CloudflareEnv,
  _ctx?: CfExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname === '/' ? '/' : url.pathname.replace(/\/+$/, '');
  const baseUrl = getBaseUrl(request, env);

  // 1. REAL STATIC CRAWL FILES (never caught by SPA fallback)
  if (pathname === '/robots.txt' && request.method === 'GET') {
    return new Response(buildRobotsTxt(baseUrl), {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  if (pathname === '/sitemap.xml' && request.method === 'GET') {
    return new Response(buildSitemapXml(baseUrl), {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  // 2. API ROUTES
  if (pathname.startsWith('/api/')) {
    return handleApi(request, url, pathname, env);
  }

  // 3. Static JS/CSS/Image Assets straight from Cloudflare Assets
  if (isStaticAssetPath(pathname) && env.ASSETS) {
    return env.ASSETS.fetch(request);
  }

  // 4. Edge SSR HTML Pre-rendering for all public & admin routes
  if (env.ASSETS) {
    const assetRes = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
    if (assetRes.ok) {
      const template = await assetRes.text();
      const profile = await fetchEdgeGoogleProfile(env, false);
      const html = injectSsrHtml(template, pathname, baseUrl, profile);
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
          'Cache-Control': pathname.startsWith('/admin')
            ? 'no-store'
            : 'public, max-age=0, s-maxage=300',
        },
      });
    }
  }

  return new Response('Application assets not found.', { status: 404 });
}

async function handleApi(
  request: Request,
  url: URL,
  pathname: string,
  env: CloudflareEnv
): Promise<Response> {
  // --- Public: Google Profile Proxy ---
  if (pathname === '/api/google-profile' && request.method === 'GET') {
    const force = url.searchParams.get('refresh') === '1';
    const data = await fetchEdgeGoogleProfile(env, force);
    return jsonResponse(data, 200, {
      'Cache-Control': 'public, max-age=600, s-maxage=43200',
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
            `/rest/v1/bookings?select=slot_time,status&artist_id=eq.${encodeURIComponent(
              artistId
            )}&slot_date=eq.${encodeURIComponent(
              date
            )}&status=in.(confirmed,pending_verification)`
          ),
          { headers: supabaseHeaders(env) }
        ),
      ]);

      if (blkRes.ok) {
        const rows = (await blkRes.json()) as Array<{ slot_time: string }>;
        rows.forEach((r) => blockedTimes.add(r.slot_time));
      }
      if (bkRes.ok) {
        const rows = (await bkRes.json()) as Array<{ slot_time: string; status: string }>;
        rows.forEach((r) =>
          bookedMap.set(r.slot_time, r.status === 'confirmed' ? 'booked' : 'held')
        );
      }
    }

    const slots = BUSINESS_CONFIG.slotSchedule.map((time) => {
      if (blockedTimes.has(time)) return { time, available: false, reason: 'blocked' as const };
      const state = bookedMap.get(time);
      if (state) return { time, available: false, reason: state };
      return { time, available: true, reason: 'available' as const };
    });

    return jsonResponse({ artistId, date, slots });
  }

  // --- Public: Create Manual EFT Booking (Supabase RPC + Private Storage) ---
  if (pathname === '/api/bookings' && request.method === 'POST') {
    if (!hasSupabaseService(env)) {
      return jsonResponse(
        {
          error:
            'Supabase is not yet configured on this Worker. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Cloudflare Variables and Secrets.',
        },
        503
      );
    }

    try {
      const body = (await request.json()) as Record<string, unknown>;
      const artistId = String(body.artistId || '').trim();
      const styleId = String(body.styleId || '').trim();
      const slotDate = String(body.slotDate || '').trim();
      const slotTime = String(body.slotTime || '').trim();
      const clientName = String(body.clientName || '').trim().slice(0, 120);
      const clientEmail = String(body.clientEmail || '').trim().slice(0, 160);
      const clientPhone = String(body.clientPhone || '').trim().slice(0, 40);
      const placement = String(body.placement || '').trim().slice(0, 160);
      const storyNotes = String(body.storyNotes || '').trim().slice(0, 1200);
      const providedRef = String(body.reference || '').trim().toUpperCase();

      const artist = BUSINESS_CONFIG.artists.find((a) => a.id === artistId);
      const style = BUSINESS_CONFIG.tattooStyles.find((s) => s.id === styleId);
      if (!artist || !style) return jsonResponse({ error: 'Invalid artist or style.' }, 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
        return jsonResponse({ error: 'Please select a valid date.' }, 400);
      }
      if (!(BUSINESS_CONFIG.slotSchedule as readonly string[]).includes(slotTime)) {
        return jsonResponse({ error: 'Please select a valid time slot.' }, 400);
      }
      if (clientName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
        return jsonResponse({ error: 'Provide your full name and valid email.' }, 400);
      }
      if (clientPhone.length < 7 || placement.length < 2) {
        return jsonResponse({ error: 'Provide your contact number and placement.' }, 400);
      }

      const popInput = body.proofOfPayment as { name?: string; mimeType?: string; base64Data?: string } | undefined;
      if (!popInput?.base64Data) {
        return jsonResponse({ error: 'Please attach your EFT proof of payment.' }, 400);
      }

      const popStored = await uploadToSupabaseBucket(env, 'proofs-of-payment', popInput);
      const refInput = body.referencePhoto as { name?: string; mimeType?: string; base64Data?: string } | null | undefined;
      const refStored = refInput?.base64Data
        ? await uploadToSupabaseBucket(env, 'booking-references', refInput)
        : null;

      const reference = /^RSI-\d{6}$/.test(providedRef) ? providedRef : generateEftReference();

      const rpcRes = await fetch(sbUrl(env, '/rest/v1/rpc/create_booking_with_lock'), {
        method: 'POST',
        headers: supabaseHeaders(env),
        body: JSON.stringify({
          p_reference: reference,
          p_artist_id: artist.id,
          p_artist_name: artist.name,
          p_style_id: style.id,
          p_style_name: style.name,
          p_slot_date: slotDate,
          p_slot_time: slotTime,
          p_deposit_zar: style.depositZar,
          p_client_name: clientName,
          p_client_email: clientEmail,
          p_client_phone: clientPhone,
          p_placement: placement,
          p_story_notes: storyNotes,
          p_pop_storage_path: popStored.path,
          p_pop_original_name: popStored.originalName,
          p_pop_mime_type: popStored.mimeType,
          p_ref_storage_path: refStored?.path ?? null,
          p_ref_original_name: refStored?.originalName ?? null,
          p_ref_mime_type: refStored?.mimeType ?? null,
        }),
      });

      if (!rpcRes.ok) {
        const errText = await rpcRes.text();
        if (errText.includes('SLOT_BLOCKED') || errText.includes('duplicate key') || rpcRes.status === 409) {
          return jsonResponse(
            { error: 'That time slot was just reserved or blocked. Please pick another slot.' },
            409
          );
        }
        return jsonResponse({ error: 'Unable to record booking right now.' }, 400);
      }

      const created = (await rpcRes.json()) as Record<string, unknown>;
      return jsonResponse(
        {
          reference: String(created.reference || reference),
          status: String(created.status || 'pending_verification'),
          slotDate,
          slotTime,
          depositZar: style.depositZar,
          verificationWindow: BUSINESS_CONFIG.bookingPolicy.verificationWindow,
        },
        201
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Unable to submit booking.' },
        400
      );
    }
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
    if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY && hasSupabaseService(env) && email) {
      const authRes = await fetch(sbUrl(env, '/auth/v1/token?grant_type=password'), {
        method: 'POST',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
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
    if (!hasSupabaseService(env)) {
      return jsonResponse(
        { error: 'Connect SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Cloudflare secrets.' },
        503
      );
    }

    // List paginated bookings
    if (pathname === '/api/admin/bookings' && request.method === 'GET') {
      const status = url.searchParams.get('status') || 'all';
      const search = (url.searchParams.get('search') || '').trim();
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const pageSize = Math.min(50, Math.max(1, Number(url.searchParams.get('pageSize') || 15)));

      const allRes = await fetch(
        sbUrl(
          env,
          '/rest/v1/bookings?select=id,reference,artist_id,artist_name,style_id,style_name,slot_date,slot_time,slot_key,deposit_zar,client_name,client_email,client_phone,placement,story_notes,status,rejection_reason,pop_storage_path,pop_original_name,pop_mime_type,ref_storage_path,ref_original_name,ref_mime_type,created_at,updated_at,verified_at,verified_by&order=created_at.desc&limit=500'
        ),
        { headers: supabaseHeaders(env) }
      );
      if (!allRes.ok) return jsonResponse({ error: 'Failed to load bookings.' }, 502);
      const rawRows = (await allRes.json()) as Array<Record<string, unknown>>;
      const all = rawRows.map(mapSupabaseBooking);

      let filtered = all;
      if (status !== 'all') filtered = filtered.filter((b) => b.status === status);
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
        pending_verification: all.filter((b) => b.status === 'pending_verification').length,
        confirmed: all.filter((b) => b.status === 'confirmed').length,
        rejected: all.filter((b) => b.status === 'rejected').length,
        cancelled: all.filter((b) => b.status === 'cancelled').length,
        pendingTotalZar: all
          .filter((b) => b.status === 'pending_verification')
          .reduce((acc, b) => acc + b.depositZar, 0),
      };

      const items = filtered.slice((page - 1) * pageSize, page * pageSize);
      return jsonResponse({ items, total: filtered.length, page, pageSize, counts });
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
        sbUrl(env, `/rest/v1/audit_logs?select=*&order=created_at.desc&limit=${pageSize}&offset=${offset}`),
        { headers: supabaseHeaders(env) }
      );
      const rows = res.ok ? ((await res.json()) as Array<Record<string, unknown>>) : [];
      return jsonResponse({ items: rows.map(mapSupabaseAudit), total: rows.length, page, pageSize });
    }

    // Blocked Slots
    if (pathname === '/api/admin/slots/blocked' && request.method === 'GET') {
      const res = await fetch(sbUrl(env, '/rest/v1/blocked_slots?select=*&order=slot_date.asc'), {
        headers: supabaseHeaders(env),
      });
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
      const res = await fetch(sbUrl(env, '/rest/v1/blocked_slots'), {
        method: 'POST',
        headers: supabaseHeaders(env, { Prefer: 'return=representation' }),
        body: JSON.stringify({ artist_id: artistId, slot_date: slotDate, slot_time: slotTime, slot_key: slotKey, reason }),
      });
      if (!res.ok) return jsonResponse({ error: 'Could not block slot.' }, 400);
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

      const patchRes = await fetch(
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
        }
      );
      if (!patchRes.ok) return jsonResponse({ error: 'Verification update failed.' }, 502);
      const updatedRows = (await patchRes.json()) as Array<Record<string, unknown>>;
      if (!updatedRows[0]) return jsonResponse({ error: 'Booking not found.' }, 404);
      const updated = mapSupabaseBooking(updatedRows[0]);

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
      return jsonResponse(updated);
    }

    // Booking Detail with Short-Lived Signed URLs
    const detailMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)$/);
    if (detailMatch && request.method === 'GET') {
      const id = detailMatch[1]!;
      const [bkRes, logRes] = await Promise.all([
        fetch(
          sbUrl(env, `/rest/v1/bookings?select=*&id=eq.${encodeURIComponent(id)}&limit=1`),
          { headers: supabaseHeaders(env) }
        ),
        fetch(
          sbUrl(env, `/rest/v1/audit_logs?select=*&booking_id=eq.${encodeURIComponent(id)}&order=created_at.desc`),
          { headers: supabaseHeaders(env) }
        ),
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

      return jsonResponse({
        ...mapSupabaseBooking(row),
        proofSignedUrl,
        referenceSignedUrl,
        auditLogs: logs.map(mapSupabaseAudit),
      });
    }
  }

  return jsonResponse({ error: 'API route not found.' }, 404);
}
