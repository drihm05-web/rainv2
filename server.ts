import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import { BUSINESS_CONFIG } from './src/config/business.ts';
import type {
  AdminBookingView,
  BookingRecord,
  BookingStatus,
  ClientAccountProfile,
  DisclosureFormRecord,
  GoogleBusinessProfileData,
  GoogleReview,
  HealedPhotoSubmission,
} from './src/types/studio.ts';
import {
  fingerprintPasswordHash,
  generateEftReference,
  hashPassword,
  loadStore,
  mutateStore,
  publishPrivateImageToPublicMedia,
  resolvePrivateFilePath,
  resolvePublicMediaPath,
  safeCsvCell,
  savePrivateUpload,
  savePublicMediaUpload,
  signClientPasswordResetToken,
  signClientSessionToken,
  signFileToken,
  signSessionToken,
  verifyClientPasswordResetToken,
  verifyClientSessionToken,
  verifyFileToken,
  verifyPassword,
  verifySessionToken,
  type ClientAccountRecord,
  type ClientSessionPayload,
  type SessionPayload,
} from './server/store.ts';
import { redactPublicCms, sanitizeCmsContent } from './server/cmsSanitize.ts';
import { dispatchStudioNotification } from './server/notifications.ts';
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
} from './server/ssr.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'rsi_admin_session';
const CLIENT_SESSION_COOKIE_NAME = 'rsi_client_session';
const CONSENT_COOKIE_NAME = 'rsi_consent_pref';
const CACHE_TTL_MS = 18 * 60 * 60 * 1000; // 18 hours (within 12-24h window)

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function setCookieHeader(
  res: Response,
  name: string,
  value: string,
  maxAgeSeconds: number,
  httpOnly = true
): void {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'SameSite=None',
    'Secure',
    'Partitioned',
  ];
  if (httpOnly) parts.push('HttpOnly');
  const existing = res.getHeader('Set-Cookie');
  const next = parts.join('; ');
  if (!existing) {
    res.setHeader('Set-Cookie', [next]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, next]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), next]);
  }
}

function clearCookieHeader(res: Response, name: string): void {
  setCookieHeader(res, name, '', 0, true);
}

function getBaseUrl(req: Request): string {
  const host = req.get('x-forwarded-host') || req.get('host') || 'rainsmilesink.co.za';
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  return resolveCanonicalBaseUrl({
    rawUrl: `${proto}://${host}${req.originalUrl || '/'}`,
    hostHeader: req.get('host'),
    forwardedHostHeader: req.get('x-forwarded-host'),
    forwardedProtoHeader: req.get('x-forwarded-proto'),
    configuredAppUrl: process.env.APP_URL,
  });
}

function getAuthenticatedSession(req: Request): SessionPayload | null {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const parsed = verifySessionToken(cookieToken);
    if (parsed) return parsed;
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return verifySessionToken(authHeader.slice(7).trim());
  }
  return null;
}

function hasValidCsrfOrigin(req: Request): boolean {
  const customHeader = req.get('x-requested-with');
  if (customHeader === 'RainSmilesStudio') return true;
  const origin = req.get('origin');
  if (!origin) return false;
  const expectedHost = req.get('x-forwarded-host') || req.get('host');
  if (!expectedHost) return false;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] &&
    !hasValidCsrfOrigin(req)
  ) {
    res.status(403).json({ error: 'Request origin verification failed.' });
    return;
  }
  (req as Request & { adminSession?: SessionPayload }).adminSession = session;
  next();
}

function getAuthenticatedClientSession(req: Request): ClientSessionPayload | null {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[CLIENT_SESSION_COOKIE_NAME];
  if (!token) return null;
  return verifyClientSessionToken(token);
}

function requireClient(req: Request, res: Response, next: NextFunction): void {
  const session = getAuthenticatedClientSession(req);
  if (!session) {
    res.status(401).json({ error: 'Please sign in to your client account.' });
    return;
  }
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    !hasValidCsrfOrigin(req)
  ) {
    res.status(403).json({ error: 'Request origin verification failed.' });
    return;
  }
  (req as Request & { clientSession?: ClientSessionPayload }).clientSession = session;
  next();
}

function toClientProfile(c: ClientAccountRecord): ClientAccountProfile {
  return {
    id: c.id,
    firstName: c.firstName,
    lastName: c.lastName,
    phone: c.phone,
    email: c.email,
    dateOfBirth: c.dateOfBirth,
    createdAt: c.createdAt,
  };
}

const BOOKING_REF_REGEX = /^Tattoo-\d{6}$/i;
const trackLookupHits = new Map<string, number[]>();

function isPrivateAppRoute(pathname: string): boolean {
  const clean = pathname.split('?')[0] || '/';
  return (
    clean === '/track' ||
    clean.startsWith('/track/') ||
    clean === '/account' ||
    clean.startsWith('/account/') ||
    clean === '/admin' ||
    clean.startsWith('/admin/')
  );
}

function checkTrackRateLimit(req: Request): boolean {
  const ip = req.ip || req.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const recent = (trackLookupHits.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 15) {
    trackLookupHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  trackLookupHits.set(ip, recent);
  return true;
}

function timingSafeEmailMatch(supplied: string, expected: string): boolean {
  const a = Buffer.from(supplied.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(expected.trim().toLowerCase(), 'utf8');
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAuthorizedForBooking(
  req: Request,
  booking: BookingRecord,
  suppliedEmail?: string | null
): boolean {
  if (getAuthenticatedSession(req)) return true;
  const clientSession = getAuthenticatedClientSession(req);
  if (
    clientSession &&
    ((booking.clientId && booking.clientId === clientSession.clientId) ||
      timingSafeEmailMatch(clientSession.email, booking.clientEmail))
  ) {
    return true;
  }
  const candidate = (suppliedEmail || '').trim().toLowerCase();
  if (candidate && timingSafeEmailMatch(candidate, booking.clientEmail)) {
    return true;
  }
  return false;
}

function isAtLeast18(dob: string): boolean {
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

function toAdminView(b: BookingRecord): AdminBookingView {
  const { proofOfPayment, referencePhoto, finalBalanceReceipt, ...rest } = b;
  return {
    ...rest,
    hasProofOfPayment: Boolean(proofOfPayment),
    hasReferencePhoto: Boolean(referencePhoto),
    hasFinalBalanceReceipt: Boolean(finalBalanceReceipt),
    proofOriginalName: proofOfPayment?.originalName ?? null,
    referenceOriginalName: referencePhoto?.originalName ?? null,
    finalReceiptOriginalName: finalBalanceReceipt?.originalName ?? null,
    proofMimeType: proofOfPayment?.mimeType ?? null,
    referenceMimeType: referencePhoto?.mimeType ?? null,
    finalReceiptMimeType: finalBalanceReceipt?.mimeType ?? null,
  };
}

function toClientStatusView(b: BookingRecord) {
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
    hasProofOfPayment: Boolean(b.proofOfPayment),
    proofOriginalName: b.proofOfPayment?.originalName ?? null,
    completedAt: b.completedAt,
    finalBalancePaidAt: b.finalBalancePaidAt,
    finalBalanceMethod: b.finalBalanceMethod,
    finalBalanceStatus:
      b.finalBalanceStatus ??
      (b.status === 'completed' ? 'paid' : b.finalBalanceReceipt ? 'pending_verification' : 'unpaid'),
    hasFinalBalanceReceipt: Boolean(b.finalBalanceReceipt),
    finalReceiptOriginalName: b.finalBalanceReceipt?.originalName ?? null,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

function getNotificationEnv() {
  return {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    NOTIFICATION_WEBHOOK_URL: process.env.NOTIFICATION_WEBHOOK_URL,
    NOTIFICATION_WEBHOOK_SECRET: process.env.NOTIFICATION_WEBHOOK_SECRET,
  };
}

function isHoldingStatus(status: BookingStatus): boolean {
  return (
    status === 'confirmed' ||
    status === 'deposit_pending_verification' ||
    status === 'pending_verification'
  );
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

async function fetchGoogleProfileData(forceRefresh = false): Promise<GoogleBusinessProfileData> {
  const state = loadStore();
  if (!forceRefresh && state.googleProfileCache && Date.now() < state.googleProfileCache.expiresAt) {
    return state.googleProfileCache.data;
  }

  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  const placeId = process.env.GOOGLE_PLACE_ID?.trim();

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

      const response = await fetch(endpoint, {
        headers: {
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': fieldMask,
        },
      });

      if (response.ok) {
        const raw = (await response.json()) as Record<string, unknown>;
        const reviewsRaw = Array.isArray(raw.reviews) ? raw.reviews : [];
        const reviews: GoogleReview[] = reviewsRaw.slice(0, 6).map((r) => {
          const obj = r as Record<string, unknown>;
          const authorObj = (obj.authorAttribution as Record<string, unknown>) || {};
          const textObj = (obj.text as Record<string, unknown>) || {};
          return {
            authorName: String(authorObj.displayName || 'Google Reviewer'),
            rating: Number(obj.rating || 5),
            relativeTimeDescription: String(obj.relativePublishTimeDescription || ''),
            text: String(textObj.text || ''),
          };
        });

        const hoursObj = (raw.regularOpeningHours as Record<string, unknown>) || {};
        const weekdayDescriptions = Array.isArray(hoursObj.weekdayDescriptions)
          ? hoursObj.weekdayDescriptions.map(String)
          : BUSINESS_CONFIG.hours.map((h) => `${h.day}: ${h.hours}`);

        const displayNameObj = (raw.displayName as Record<string, unknown>) || {};

        const liveProfile: GoogleBusinessProfileData = {
          source: 'live_google_places',
          configured: true,
          cachedAt: new Date().toISOString(),
          cacheTtlHours: 18,
          displayName: String(displayNameObj.text || BUSINESS_CONFIG.legalName),
          formattedAddress: String(raw.formattedAddress || BUSINESS_CONFIG.address.full),
          nationalPhoneNumber: raw.nationalPhoneNumber ? String(raw.nationalPhoneNumber) : null,
          websiteUri: raw.websiteUri ? String(raw.websiteUri) : BUSINESS_CONFIG.canonicalUrl,
          googleMapsUri: raw.googleMapsUri
            ? String(raw.googleMapsUri)
            : BUSINESS_CONFIG.address.googleMapsSearchUrl,
          rating: typeof raw.rating === 'number' ? raw.rating : null,
          userRatingCount:
            typeof raw.userRatingCount === 'number' ? raw.userRatingCount : null,
          openingHours: weekdayDescriptions,
          reviews,
          attribution: 'Powered by Google Business Profile',
        };

        await mutateStore((s) => {
          s.googleProfileCache = {
            data: liveProfile,
            expiresAt: Date.now() + CACHE_TTL_MS,
          };
        });
        return liveProfile;
      }
    } catch {
      // Fall through cleanly to snapshot or static fallback
    }
  }

  // Merge optional GBP sync snapshot if pushed via /api/gbp-sync
  if (state.gbpSnapshot && state.gbpSnapshot.displayName) {
    const base = buildStaticProfile();
    return {
      ...base,
      ...state.gbpSnapshot,
      source: 'gbp_snapshot',
      configured: true,
      cachedAt: state.gbpSnapshot.cachedAt || new Date().toISOString(),
      attribution: 'Synced Google Business Profile snapshot',
    };
  }

  return buildStaticProfile();
}

function getEffectiveEnvPassword(): string | null {
  const pw = process.env.ADMIN_PASSWORD?.trim();
  return pw && pw.length > 0 ? pw : null;
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Core security headers (enforces HSTS & frame-ancestors on production while keeping AI Studio preview iframe working)
  app.use((req, res, next) => {
    const secHeaders = getSecurityHeaders({
      hostHeader: req.get('host'),
      forwardedHostHeader: req.get('x-forwarded-host'),
    });
    for (const [key, value] of Object.entries(secHeaders)) {
      res.setHeader(key, value);
    }
    next();
  });

  // Canonical 301 Redirects: unify www/non-www subdomain, HTTPS, /index.html, and trailing slashes
  app.use((req, res, next) => {
    const host = req.get('x-forwarded-host') || req.get('host') || 'rainsmilesink.co.za';
    const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const redirect = getCanonicalRedirect({
      rawUrl: `${proto}://${host}${req.originalUrl || '/'}`,
      hostHeader: req.get('host'),
      forwardedHostHeader: req.get('x-forwarded-host'),
      forwardedProtoHeader: req.get('x-forwarded-proto'),
      method: req.method,
      configuredAppUrl: process.env.APP_URL,
    });
    if (redirect) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.redirect(redirect.status, redirect.location);
      return;
    }
    next();
  });

  // REAL STATIC CRAWL & AGENT INDEX FILES (registered before SPA fallback & Vite)
  app.get('/robots.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(buildRobotsTxt(getBaseUrl(req)));
  });

  app.get('/sitemap.xml', (req, res) => {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(buildSitemapXml(getBaseUrl(req)));
  });

  app.get('/llms.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(buildLlmsTxt(getBaseUrl(req)));
  });

  app.get('/llms-full.txt', (req, res) => {
    const cms = loadStore().cms;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(buildLlmsFullTxt(getBaseUrl(req), cms));
  });

  app.get('/.well-known/security.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(buildSecurityTxt(getBaseUrl(req)));
  });

  app.get('/security.txt', (_req, res) => {
    res.redirect(301, '/.well-known/security.txt');
  });

  app.get(['/google2732ca571baafba4.html', '/sitemap.xml/google2732ca571baafba4.html'], (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send('google-site-verification: google2732ca571baafba4.html');
  });

  // /styles is now a real, dedicated indexable portfolio route served via SSR below.

  // Body parsing (generous limit solely for validated base64 file uploads)
  app.use('/api/bookings', express.json({ limit: '16mb' }));
  app.use('/api/admin/bookings', express.json({ limit: '12mb' }));
  app.use('/api/admin/media', express.json({ limit: '30mb' }));
  app.use('/api/admin/cms', express.json({ limit: '10mb' }));
  app.use('/api', express.json({ limit: '1mb' }));

  // --- PUBLIC API: CMS Content (no-store so admin edits & removals appear immediately) ---
  app.get('/api/cms', (_req, res) => {
    const state = loadStore();
    res.setHeader('Cache-Control', 'no-store');
    res.json(redactPublicCms(state.cms));
  });

  // --- ADMIN API: Unredacted CMS Content for Admin Dashboard ---
  app.get('/api/admin/cms', requireAdmin, (_req, res) => {
    const state = loadStore();
    res.setHeader('Cache-Control', 'no-store');
    res.json(state.cms);
  });

  // --- PUBLIC API: Serve Admin-Uploaded CMS Media Safely (Images, Video, PDF Consent Form) ---
  app.get('/api/media/:name', (req, res) => {
    const filePath = resolvePublicMediaPath(String(req.params.name || ''));
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Media not found.' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
        ? 'image/webp'
        : ext === '.mp4'
        ? 'video/mp4'
        : ext === '.webm'
        ? 'video/webm'
        : ext === '.pdf'
        ? 'application/pdf'
        : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    fs.createReadStream(filePath).pipe(res);
  });

  // --- ADMIN API: Update Full Site CMS Content ---
  app.put('/api/admin/cms', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    try {
      const sanitized = sanitizeCmsContent({
        ...(req.body && typeof req.body === 'object' ? req.body : {}),
        updatedAt: new Date().toISOString(),
      });
      await mutateStore((state) => {
        state.cms = sanitized;
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: null,
          bookingReference: null,
          actor: session.email,
          action: 'cms_updated',
          details: 'Updated site CMS content, settings, schedules, imagery, FAQs, or ad configuration.',
          createdAt: new Date().toISOString(),
        });
      });
      res.json(sanitized);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid CMS payload.' });
    }
  });

  // --- ADMIN API: Upload CMS Image / Video / Consent PDF ---
  app.post('/api/admin/media', requireAdmin, (req, res) => {
    try {
      const base64Data = String(req.body?.base64Data || '');
      const originalName = String(req.body?.originalName || 'media');
      if (!base64Data) {
        res.status(400).json({ error: 'File data is required.' });
        return;
      }
      const saved = savePublicMediaUpload(base64Data, originalName);
      res.status(201).json(saved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  });

  // --- PUBLIC API: Google Business Profile Proxy (12-24h Cache) ---
  app.get('/api/google-profile', async (req, res) => {
    const force = req.query.refresh === '1';
    const data = await fetchGoogleProfileData(force);
    res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=43200');
    res.json(data);
  });

  // --- WEBHOOK API: Optional GBP Sync Snapshot ---
  app.post('/api/gbp-sync', async (req, res) => {
    const secret = process.env.GBP_SYNC_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({ error: 'GBP sync webhook secret is not configured.' });
      return;
    }
    const provided = req.get('x-gbp-sync-secret') || '';
    const a = Buffer.from(provided);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Invalid sync secret.' });
      return;
    }

    const body = req.body as Partial<GoogleBusinessProfileData>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid snapshot payload.' });
      return;
    }

    const snapshot: Partial<GoogleBusinessProfileData> = {
      displayName: String(body.displayName || BUSINESS_CONFIG.legalName).slice(0, 120),
      formattedAddress: String(body.formattedAddress || BUSINESS_CONFIG.address.full).slice(0, 240),
      nationalPhoneNumber: body.nationalPhoneNumber ? String(body.nationalPhoneNumber).slice(0, 40) : null,
      websiteUri: body.websiteUri ? String(body.websiteUri).slice(0, 200) : BUSINESS_CONFIG.canonicalUrl,
      googleMapsUri: body.googleMapsUri
        ? String(body.googleMapsUri).slice(0, 300)
        : BUSINESS_CONFIG.address.googleMapsSearchUrl,
      rating: typeof body.rating === 'number' && body.rating >= 0 && body.rating <= 5 ? body.rating : null,
      userRatingCount:
        typeof body.userRatingCount === 'number' && body.userRatingCount >= 0
          ? Math.floor(body.userRatingCount)
          : null,
      openingHours: Array.isArray(body.openingHours)
        ? body.openingHours.slice(0, 7).map((h) => String(h).slice(0, 120))
        : BUSINESS_CONFIG.hours.map((h) => `${h.day}: ${h.hours}`),
      reviews: Array.isArray(body.reviews)
        ? body.reviews.slice(0, 6).map((r) => ({
            authorName: String(r.authorName || 'Reviewer').slice(0, 80),
            rating: Number(r.rating || 5),
            relativeTimeDescription: String(r.relativeTimeDescription || '').slice(0, 60),
            text: String(r.text || '').slice(0, 800),
          }))
        : [],
      cachedAt: new Date().toISOString(),
    };

    await mutateStore((s) => {
      s.gbpSnapshot = snapshot;
      s.googleProfileCache = null;
      s.auditLogs.unshift({
        id: crypto.randomUUID(),
        bookingId: null,
        bookingReference: null,
        actor: 'gbp-sync',
        action: 'google_profile_synced',
        details: 'Updated Google Business Profile snapshot via webhook.',
        createdAt: new Date().toISOString(),
      });
    });

    res.json({ ok: true, syncedAt: snapshot.cachedAt });
  });

  // --- PUBLIC API: Cookie / POPIA Consent Preference ---
  app.post('/api/consent', (req, res) => {
    const level = req.body?.level === 'all' ? 'all' : 'essential';
    setCookieHeader(res, CONSENT_COOKIE_NAME, level, 60 * 60 * 24 * 180, true);
    res.json({ ok: true, level });
  });

  // --- PUBLIC API: Server-Checked Available Slots (uses CMS scheduling & blackout dates) ---
  app.get('/api/slots', (req, res) => {
    const date = String(req.query.date || '');
    const state = loadStore();
    const defaultArtistId =
      state.cms.scheduling.artists.find((a) => a.active)?.id || BUSINESS_CONFIG.artists[0].id;
    const artistId = String(req.query.artistId || defaultArtistId);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'Valid date (YYYY-MM-DD) is required.' });
      return;
    }

    const dayOfWeek = new Date(`${date}T12:00:00Z`).getUTCDay();
    const isClosedDay =
      !state.cms.scheduling.availableDays.includes(dayOfWeek) ||
      state.cms.scheduling.blackoutDates.includes(date);

    const slotTimes = state.cms.scheduling.slotTimes;

    const slots = slotTimes.map((time) => {
      if (isClosedDay) {
        return { time, available: false, reason: 'blocked' as const };
      }
      const slotKey = `${date}T${time}|${artistId}`;
      const blocked = state.blockedSlots.some(
        (b) => b.artistId === artistId && b.slotDate === date && b.slotTime === time
      );
      if (blocked) {
        return { time, available: false, reason: 'blocked' as const };
      }
      const existing = state.bookings.find(
        (b) => b.slotKey === slotKey && isHoldingStatus(b.status)
      );
      if (existing) {
        return {
          time,
          available: false,
          reason: existing.status === 'confirmed' ? ('booked' as const) : ('held' as const),
        };
      }
      return { time, available: true, reason: 'available' as const };
    });

    res.json({ artistId, date, isClosedDay, slots });
  });

  // --- PUBLIC API: Step 1 — Client Booking Request (NO POP uploaded yet) ---
  app.post('/api/bookings', async (req, res) => {
    try {
      const body = req.body || {};
      const stateSnapshot = loadStore();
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
        stateSnapshot.cms.scheduling.artists.find((a) => a.id === artistId && a.active) ||
        BUSINESS_CONFIG.artists.find((a) => a.id === artistId);
      const style = BUSINESS_CONFIG.tattooStyles.find((s) => s.id === styleId);
      const styleName = style ? style.name : String(body.styleName || 'Custom Design').slice(0, 80);

      if (!artist) {
        res.status(400).json({ error: 'Selected artist is unavailable.' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
        res.status(400).json({ error: 'Please select a valid appointment date.' });
        return;
      }
      const allowedSlots = stateSnapshot.cms.scheduling.slotTimes;
      if (!allowedSlots.includes(slotTime)) {
        res.status(400).json({ error: 'Please select an available studio time slot.' });
        return;
      }
      const dayOfWeek = new Date(`${slotDate}T12:00:00Z`).getUTCDay();
      if (
        !stateSnapshot.cms.scheduling.availableDays.includes(dayOfWeek) ||
        stateSnapshot.cms.scheduling.blackoutDates.includes(slotDate)
      ) {
        res.status(409).json({ error: 'The studio is closed on that date. Please choose another day.' });
        return;
      }
      if (clientName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
        res.status(400).json({ error: 'Please provide your full name and a valid email address.' });
        return;
      }
      if (clientPhone.length < 7 || placement.length < 2) {
        res.status(400).json({ error: 'Please provide your contact number and tattoo placement.' });
        return;
      }

      let refMeta = null;
      if (body.referencePhoto?.base64Data) {
        refMeta = savePrivateUpload(
          'booking-references',
          String(body.referencePhoto.name || 'reference'),
          String(body.referencePhoto.mimeType || ''),
          String(body.referencePhoto.base64Data)
        );
      }

      const slotKey = `${slotDate}T${slotTime}|${artistId}`;
      const reference = /^Tattoo-\d{6}$/i.test(providedRef)
        ? providedRef.replace(/^tattoo-/i, 'Tattoo-')
        : generateEftReference();

      const created = await mutateStore((state) => {
        const blocked = state.blockedSlots.some(
          (b) => b.artistId === artistId && b.slotDate === slotDate && b.slotTime === slotTime
        );
        if (blocked) throw new Error('SLOT_UNAVAILABLE');
        const collision = state.bookings.some(
          (b) => b.slotKey === slotKey && isHoldingStatus(b.status)
        );
        if (collision) throw new Error('SLOT_UNAVAILABLE');

        const now = new Date().toISOString();
        const uniqueRef = state.bookings.some((b) => b.reference === reference)
          ? generateEftReference()
          : reference;

        const clientSession = getAuthenticatedClientSession(req);
        const matchedAccount = clientSession
          ? state.clientAccounts.find((c) => c.id === clientSession.clientId)
          : state.clientAccounts.find((c) => c.email === clientEmail.toLowerCase());

        const record: BookingRecord = {
          id: crypto.randomUUID(),
          reference: uniqueRef,
          artistId: artist.id,
          artistName: artist.name,
          styleId: style?.id || 'custom',
          styleName,
          slotDate,
          slotTime,
          slotKey,
          quotedTotalZar: null,
          depositPercent: state.cms.studioSettings.depositPercent || 50,
          depositZar: 0,
          finalBalanceZar: 0,
          quoteNotes: '',
          quotedAt: null,
          quotedBy: null,
          clientAcceptedAt: null,
          clientDeclinedReason: null,
          clientId: matchedAccount?.id ?? null,
          clientName,
          clientEmail,
          clientPhone,
          placement,
          storyNotes,
          status: 'awaiting_quotation',
          rejectionReason: null,
          proofOfPayment: null,
          referencePhoto: refMeta,
          finalBalanceReceipt: null,
          completedAt: null,
          finalBalancePaidAt: null,
          finalBalanceMethod: null,
          finalBalanceStatus: 'unpaid',
          finalBalanceNotes: '',
          googleCalendarEventId: null,
          createdAt: now,
          updatedAt: now,
          verifiedAt: null,
          verifiedBy: null,
        };

        state.bookings.unshift(record);
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: record.id,
          bookingReference: record.reference,
          actor: 'client',
          action: 'booking_requested',
          details: `Booking request submitted for ${slotDate} at ${slotTime} (${styleName}). Awaiting artist quotation.${refMeta ? ` Reference attached: ${refMeta.originalName}.` : ''}`,
          createdAt: now,
        });
        return record;
      });

      const baseUrl = getBaseUrl(req);
      const refSignedLink = created.referencePhoto
        ? `${baseUrl}/api/admin/files/${encodeURIComponent(
            signFileToken('booking-references', created.referencePhoto, 5)
          )}`
        : null;
      const notify = await dispatchStudioNotification(getNotificationEnv(), {
        event: 'booking_requested',
        reference: created.reference,
        toAdminEmail: stateSnapshot.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `New Tattoo Quote Request: ${created.reference} (${created.clientName})`,
        summary: `${created.clientName} submitted a new custom tattoo request for ${created.slotDate} at ${created.slotTime}. Open /admin to review, send a disclosure form if needed, and issue a quote.`,
        trackingUrl: `${baseUrl}/admin`,
        signedFileUrl: refSignedLink,
        signedFileLabel: created.referencePhoto
          ? `Design Reference: ${created.referencePhoto.originalName} (5-min admin link)`
          : null,
        payload: {
          clientName: created.clientName,
          clientEmail: created.clientEmail,
          clientPhone: created.clientPhone,
          artist: created.artistName,
          slotDate: created.slotDate,
          slotTime: created.slotTime,
          placement: created.placement,
          notes: created.storyNotes || 'None provided',
          referenceFile: created.referencePhoto?.originalName || 'None uploaded',
        },
      });

      if (!notify.dispatched && notify.error) {
        await mutateStore((state) => {
          state.auditLogs.unshift({
            id: crypto.randomUUID(),
            bookingId: created.id,
            bookingReference: created.reference,
            actor: 'system',
            action: 'email_delivery_failed',
            details: `Email notification via ${notify.channel} failed: ${notify.error}`,
            createdAt: new Date().toISOString(),
          });
        }).catch(() => {});
      }

      res.status(201).json({
        reference: created.reference,
        status: created.status,
        slotDate: created.slotDate,
        slotTime: created.slotTime,
        depositPercent: created.depositPercent,
        trackingUrl: `/track?ref=${encodeURIComponent(created.reference)}`,
        notificationChannel: notify.channel,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to submit booking request.';
      if (msg === 'SLOT_UNAVAILABLE') {
        res.status(409).json({
          error: 'That time slot is already reserved or blocked. Please choose another slot.',
        });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  // --- PRIVATE API: Client Booking Status & Quote Lookup (ownership verified) ---
  app.get('/api/bookings/:reference', (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!checkTrackRateLimit(req)) {
      res.status(429).json({ error: 'Too many lookup attempts. Please wait a minute and try again.' });
      return;
    }
    const ref = String(req.params.reference || '').trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
      return;
    }
    const suppliedEmail = String(req.get('x-booking-email') || req.query.email || '').trim();
    const hasSession = Boolean(getAuthenticatedSession(req) || getAuthenticatedClientSession(req));
    if (!hasSession && !suppliedEmail) {
      res.status(401).json({
        error: 'Please provide both your Tattoo-XXXXXX reference and the email used on your booking.',
      });
      return;
    }
    const state = loadStore();
    const booking = state.bookings.find((b) => b.reference.toLowerCase() === ref.toLowerCase());
    if (!booking || !isAuthorizedForBooking(req, booking, suppliedEmail)) {
      res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
      return;
    }
    res.json(toClientStatusView(booking));
  });

  // --- PRIVATE API: Step 3 — Client Accepts or Declines Quotation (ownership verified) ---
  app.post('/api/bookings/:reference/respond', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!checkTrackRateLimit(req)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }
    const ref = String(req.params.reference || '').trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
      return;
    }
    const suppliedEmail = String(req.body?.clientEmail || req.get('x-booking-email') || '').trim();
    const action = String(req.body?.action || '').trim();
    const reason = String(req.body?.reason || '').trim().slice(0, 400);

    if (action !== 'accept' && action !== 'decline') {
      res.status(400).json({ error: 'Action must be "accept" or "decline".' });
      return;
    }

    try {
      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.reference.toLowerCase() === ref.toLowerCase());
        if (!booking || !isAuthorizedForBooking(req, booking, suppliedEmail)) {
          throw new Error('NOT_FOUND');
        }
        if (booking.status !== 'quoted') {
          throw new Error('INVALID_STATE');
        }
        const now = new Date().toISOString();
        if (action === 'accept') {
          booking.status = 'accepted';
          booking.clientAcceptedAt = now;
          booking.clientDeclinedReason = null;
        } else {
          booking.status = 'declined';
          booking.clientDeclinedReason = reason || 'Client declined quotation';
        }
        booking.updatedAt = now;
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          actor: 'client',
          action: action === 'accept' ? 'quote_accepted' : 'quote_declined',
          details:
            action === 'accept'
              ? `Client accepted quote of R${booking.quotedTotalZar} (${booking.depositPercent}% deposit: R${booking.depositZar}).`
              : `Client declined quotation.${reason ? ` Note: ${reason}` : ''}`,
          createdAt: now,
        });
        return booking;
      });

      const stateSnapshot = loadStore();
      await dispatchStudioNotification(getNotificationEnv(), {
        event: action === 'accept' ? 'quote_accepted' : 'quote_declined',
        reference: updated.reference,
        toAdminEmail: stateSnapshot.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `Quote ${action === 'accept' ? 'Accepted' : 'Declined'}: ${updated.reference}`,
        summary: `${updated.clientName} ${action === 'accept' ? 'accepted' : 'declined'} the quotation of R${updated.quotedTotalZar}.`,
        trackingUrl: `${getBaseUrl(req)}/admin`,
      });

      res.json(toClientStatusView(updated));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
        return;
      }
      if (err instanceof Error && err.message === 'INVALID_STATE') {
        res.status(409).json({ error: 'This booking is not currently awaiting quote acceptance.' });
        return;
      }
      res.status(400).json({ error: 'Unable to update quote response.' });
    }
  });

  // --- PRIVATE API: Step 4 — Upload 50% Deposit POP (ONLY after quote acceptance + ownership verified) ---
  app.post('/api/bookings/:reference/proof', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!checkTrackRateLimit(req)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }
    const ref = String(req.params.reference || '').trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
      return;
    }
    const suppliedEmail = String(req.body?.clientEmail || req.get('x-booking-email') || '').trim();
    const pop = req.body?.proofOfPayment;
    if (!pop?.base64Data) {
      res.status(400).json({ error: 'Please attach your EFT proof of payment (PDF, JPG, or PNG).' });
      return;
    }

    try {
      const preCheck = loadStore().bookings.find((b) => b.reference.toLowerCase() === ref.toLowerCase());
      if (!preCheck || !isAuthorizedForBooking(req, preCheck, suppliedEmail)) {
        res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
        return;
      }
      if (preCheck.status !== 'accepted' && preCheck.status !== 'rejected') {
        res.status(409).json({
          error: 'Please accept your quotation first before uploading proof of payment.',
        });
        return;
      }

      const proofMeta = savePrivateUpload(
        'proofs-of-payment',
        String(pop.name || 'pop'),
        String(pop.mimeType || ''),
        String(pop.base64Data)
      );

      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.reference.toLowerCase() === ref);
        if (!booking) throw new Error('NOT_FOUND');
        const now = new Date().toISOString();
        booking.proofOfPayment = proofMeta;
        booking.status = 'deposit_pending_verification';
        booking.rejectionReason = null;
        booking.updatedAt = now;
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          actor: 'client',
          action: 'deposit_pop_uploaded',
          details: `Client uploaded ${booking.depositPercent}% deposit proof of payment (R${booking.depositZar}): ${proofMeta.originalName}.`,
          createdAt: now,
        });
        return booking;
      });

      const stateSnapshot = loadStore();
      const baseUrl = getBaseUrl(req);
      const popSignedLink = `${baseUrl}/api/admin/files/${encodeURIComponent(
        signFileToken('proofs-of-payment', proofMeta, 5)
      )}`;
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'deposit_pop_uploaded',
        reference: updated.reference,
        toAdminEmail: stateSnapshot.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `Deposit POP Uploaded: ${updated.reference} (R${updated.depositZar})`,
        summary: `${updated.clientName} uploaded EFT proof of payment for the ${updated.depositPercent}% deposit (R${updated.depositZar}). Review in /admin to verify payment and confirm the slot.`,
        trackingUrl: `${baseUrl}/admin`,
        ctaLabel: 'Review POP in Admin',
        signedFileUrl: popSignedLink,
        signedFileLabel: `Proof of Payment: ${proofMeta.originalName} (5-min admin link)`,
        payload: {
          clientName: updated.clientName,
          clientEmail: updated.clientEmail,
          clientPhone: updated.clientPhone,
          depositDue: `R${updated.depositZar}.00`,
          slotDate: updated.slotDate,
          slotTime: updated.slotTime,
        },
      });

      // Notify client immediately that POP was received AND remind them to complete the Disclosure & Consent Form
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'deposit_pop_uploaded',
        reference: updated.reference,
        toClientEmail: updated.clientEmail,
        subject: `Deposit Proof Received — Next Step: Disclosure Form (${updated.reference})`,
        summary: `Hi ${updated.clientName}, thank you! We received your ${updated.depositPercent}% deposit proof of payment (R${updated.depositZar}.00) for your appointment on ${updated.slotDate} at ${updated.slotTime}. Our team is verifying your EFT manually.`,
        nextSteps: [
          'Sign your Disclosure & Consent Form BEFORE your tattoo session: open your Client Account Files Vault (/account) to sign digitally or print, sign, and upload a scan/photo.',
          'Wait for our confirmation email once your EFT clears (typically within 1 business day).',
          `Bring valid government photo ID (18+ required) and eat well before arriving at ${BUSINESS_CONFIG.address.full}.`,
        ],
        trackingUrl: `${baseUrl}/account`,
        ctaLabel: 'Open Disclosure & Consent Form',
        secondaryUrl: `${baseUrl}/track?ref=${encodeURIComponent(updated.reference)}`,
        secondaryLabel: 'Track Booking Status',
        payload: {
          clientName: updated.clientName,
          artist: updated.artistName,
          slotDate: updated.slotDate,
          slotTime: updated.slotTime,
          depositDue: `R${updated.depositZar}.00`,
          finalBalance: `R${updated.finalBalanceZar}.00 (due on completion via Cash or EFT)`,
        },
      });

      res.json(toClientStatusView(updated));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  });

  // --- CLIENT ACCOUNTS: Auth, Dashboard, Final Balance Payment, Disclosures ---
  app.get('/api/client/auth/status', (req, res) => {
    const session = getAuthenticatedClientSession(req);
    if (!session) {
      res.json({ authenticated: false, client: null });
      return;
    }
    const account = loadStore().clientAccounts.find((c) => c.id === session.clientId);
    if (!account) {
      clearCookieHeader(res, CLIENT_SESSION_COOKIE_NAME);
      res.json({ authenticated: false, client: null });
      return;
    }
    res.json({ authenticated: true, client: toClientProfile(account) });
  });

  app.post('/api/client/auth/register', async (req, res) => {
    if (!hasValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Request origin verification failed.' });
      return;
    }
    const firstName = String(req.body?.firstName || '').trim().slice(0, 60);
    const lastName = String(req.body?.lastName || '').trim().slice(0, 60);
    const phone = String(req.body?.phone || '').trim().slice(0, 40);
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
    const dateOfBirth = String(req.body?.dateOfBirth || '').trim();
    const password = String(req.body?.password || '');

    if (firstName.length < 2 || lastName.length < 2) {
      res.status(400).json({ error: 'Please provide your first and last name.' });
      return;
    }
    if (phone.replace(/[^\d]/g, '').length < 7) {
      res.status(400).json({ error: 'Please provide a valid phone or WhatsApp number.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (!isAtLeast18(dateOfBirth)) {
      res.status(400).json({
        error: `You must be at least ${BUSINESS_CONFIG.bookingPolicy.minimumAge} years old to create an account and book a tattoo session.`,
      });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    try {
      const created = await mutateStore((state) => {
        if (state.clientAccounts.some((c) => c.email === email)) {
          throw new Error('EMAIL_EXISTS');
        }
        const now = new Date().toISOString();
        const account: ClientAccountRecord = {
          id: crypto.randomUUID(),
          firstName,
          lastName,
          phone,
          email,
          dateOfBirth,
          passwordHash: hashPassword(password),
          createdAt: now,
          updatedAt: now,
        };
        state.clientAccounts.unshift(account);
        // Auto-link any prior booking requests or disclosures matching this email
        for (const b of state.bookings) {
          if (!b.clientId && b.clientEmail.toLowerCase() === email) {
            b.clientId = account.id;
          }
        }
        for (const d of state.disclosures) {
          if (!d.clientId && d.clientEmail.toLowerCase() === email) {
            d.clientId = account.id;
          }
        }
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: null,
          bookingReference: null,
          actor: email,
          action: 'client_account_created',
          details: `Client account created for ${firstName} ${lastName}.`,
          createdAt: now,
        });
        return account;
      });

      const token = signClientSessionToken({ clientId: created.id, email: created.email });
      setCookieHeader(res, CLIENT_SESSION_COOKIE_NAME, token, 60 * 60 * 24 * 14, true);
      res.status(201).json({ authenticated: true, client: toClientProfile(created) });
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
        res.status(409).json({
          error: 'An account with this email already exists. Please sign in instead.',
        });
        return;
      }
      res.status(500).json({ error: 'Unable to create client account.' });
    }
  });

  app.post('/api/client/auth/login', async (req, res) => {
    if (!hasValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Request origin verification failed.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const account = loadStore().clientAccounts.find((c) => c.email === email);
    if (!account || !verifyPassword(password, account.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const token = signClientSessionToken({ clientId: account.id, email: account.email });
    setCookieHeader(res, CLIENT_SESSION_COOKIE_NAME, token, 60 * 60 * 24 * 14, true);
    res.json({ authenticated: true, client: toClientProfile(account) });
  });

  app.post('/api/client/auth/logout', (_req, res) => {
    clearCookieHeader(res, CLIENT_SESSION_COOKIE_NAME);
    res.json({ ok: true });
  });

  // In-memory rate limits for password reset requests (protects Resend quota & prevents abuse)
  const resetEmailCooldown = new Map<string, number>();
  const resetIpHits = new Map<string, number[]>();

  app.post('/api/client/auth/forgot-password', async (req, res) => {
    if (!hasValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Request origin verification failed.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const now = Date.now();
    const rawIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      ?.trim() || 'unknown';
    const recentIp = (resetIpHits.get(rawIp) || []).filter((ts) => now - ts < 15 * 60 * 1000);
    if (recentIp.length >= 8) {
      res.status(429).json({
        error: 'Too many password reset requests. Please wait a few minutes and try again.',
      });
      return;
    }
    recentIp.push(now);
    resetIpHits.set(rawIp, recentIp);

    const lastEmailSent = resetEmailCooldown.get(email) || 0;
    const neutralMessage =
      'If an account exists for that email, we have sent a password reset link via email. Please check your inbox and spam folder.';
    if (now - lastEmailSent < 60 * 1000) {
      res.json({ ok: true, message: neutralMessage });
      return;
    }
    resetEmailCooldown.set(email, now);

    const account = loadStore().clientAccounts.find((c) => c.email === email);
    if (account) {
      const token = signClientPasswordResetToken({
        clientId: account.id,
        email: account.email,
        passwordHash: account.passwordHash,
      });
      const baseUrl = getBaseUrl(req);
      const resetUrl = `${baseUrl}/account?resetToken=${encodeURIComponent(token)}`;
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'password_reset',
        reference: 'ACCOUNT-SECURITY',
        toClientEmail: account.email,
        subject: 'Reset Your RainSmiles Ink Password',
        summary: `Hi ${account.firstName}, we received a request to reset the password for your RainSmiles Ink client account. Click the button below to choose a new password. This single-use link expires in 30 minutes.`,
        nextSteps: [
          'Click "Reset My Password" below to open the secure password form on RainSmiles Ink.',
          'Choose a strong password that is at least 8 characters long.',
          'If you did not request this email, you can safely ignore it — your password will remain unchanged.',
        ],
        trackingUrl: resetUrl,
        ctaLabel: 'Reset My Password',
      });
    }

    res.json({ ok: true, message: neutralMessage });
  });

  app.post('/api/client/auth/reset-password', async (req, res) => {
    if (!hasValidCsrfOrigin(req)) {
      res.status(403).json({ error: 'Request origin verification failed.' });
      return;
    }
    const token = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!token) {
      res.status(400).json({ error: 'Password reset token is required.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }

    const payload = verifyClientPasswordResetToken(token);
    if (!payload) {
      res.status(400).json({
        error: 'This password reset link is invalid or has expired. Please request a new one.',
      });
      return;
    }

    try {
      const updated = await mutateStore((state) => {
        const account = state.clientAccounts.find(
          (c) => c.id === payload.clientId && c.email === payload.email
        );
        if (!account) throw new Error('INVALID_TOKEN');
        const currentFp = Buffer.from(fingerprintPasswordHash(account.passwordHash));
        const tokenFp = Buffer.from(payload.pwfp);
        if (currentFp.length !== tokenFp.length || !crypto.timingSafeEqual(currentFp, tokenFp)) {
          throw new Error('INVALID_TOKEN');
        }
        const now = new Date().toISOString();
        account.passwordHash = hashPassword(newPassword);
        account.updatedAt = now;
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: null,
          bookingReference: null,
          actor: account.email,
          action: 'client_password_reset',
          details: 'Client reset account password via email reset link.',
          createdAt: now,
        });
        return account;
      });

      const sessionToken = signClientSessionToken({ clientId: updated.id, email: updated.email });
      setCookieHeader(res, CLIENT_SESSION_COOKIE_NAME, sessionToken, 60 * 60 * 24 * 14, true);
      res.json({ authenticated: true, client: toClientProfile(updated) });
    } catch (err) {
      if (err instanceof Error && err.message === 'INVALID_TOKEN') {
        res.status(400).json({
          error: 'This password reset link has already been used or is no longer valid. Please request a new one.',
        });
        return;
      }
      res.status(500).json({ error: 'Unable to reset password right now.' });
    }
  });

  const withDisclosureSignedUrls = (
    disc: DisclosureFormRecord,
    audience: 'admin' | 'client'
  ): DisclosureFormRecord => {
    const prefix = audience === 'admin' ? '/api/admin/files/' : '/api/client/files/';
    return {
      ...disc,
      signatureSignedUrl: disc.signatureImageMeta
        ? `${prefix}${encodeURIComponent(signFileToken('disclosures', disc.signatureImageMeta, 5))}`
        : null,
      signedDocumentUrl: disc.signedDocumentMeta
        ? `${prefix}${encodeURIComponent(signFileToken('disclosures', disc.signedDocumentMeta, 5))}`
        : null,
    };
  };

  app.get('/api/client/bookings', requireClient, (req, res) => {
    const session = (req as Request & { clientSession?: ClientSessionPayload }).clientSession!;
    const state = loadStore();
    const bookings = state.bookings
      .filter(
        (b) =>
          b.clientId === session.clientId ||
          b.clientEmail.toLowerCase() === session.email.toLowerCase()
      )
      .map(toClientStatusView);
    const disclosures = state.disclosures
      .filter(
        (d) =>
          d.clientId === session.clientId ||
          d.clientEmail.toLowerCase() === session.email.toLowerCase()
      )
      .map((d) => withDisclosureSignedUrls(d, 'client'));
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ bookings, disclosures });
  });

  app.get('/api/client/files/:token', requireClient, (req, res) => {
    const session = (req as Request & { clientSession?: ClientSessionPayload }).clientSession!;
    const token = String(req.params.token || '');
    const payload = verifyFileToken(token);
    if (!payload || (payload.bucket !== 'disclosures' && payload.bucket !== 'healed-submissions')) {
      res.status(403).json({ error: 'Signed document link is invalid or expired.' });
      return;
    }
    const state = loadStore();
    const ownsFile =
      payload.bucket === 'disclosures'
        ? state.disclosures.some(
            (d) =>
              (d.clientId === session.clientId ||
                d.clientEmail.toLowerCase() === session.email.toLowerCase()) &&
              (d.signatureImageMeta?.storedName === payload.storedName ||
                d.signedDocumentMeta?.storedName === payload.storedName)
          )
        : state.healedSubmissions.some(
            (h) =>
              (h.clientId === session.clientId ||
                h.clientEmail.toLowerCase() === session.email.toLowerCase()) &&
              h.photoMeta?.storedName === payload.storedName
          );
    if (!ownsFile) {
      res.status(403).json({ error: 'You do not have permission to access this file.' });
      return;
    }
    const filePath = resolvePrivateFilePath(payload.bucket, payload.storedName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.setHeader('Content-Type', payload.mimeType);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${payload.originalName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`
    );
    fs.createReadStream(filePath).pipe(res);
  });

  // Same-reference final balance EFT proof upload by signed-in client (or email-verified on /track)
  app.post('/api/bookings/:reference/final-proof', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!checkTrackRateLimit(req)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }
    const ref = String(req.params.reference || '').trim();
    if (!BOOKING_REF_REGEX.test(ref)) {
      res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
      return;
    }
    const suppliedEmail = String(req.body?.clientEmail || req.get('x-booking-email') || '').trim();
    const pop = req.body?.proofOfPayment;
    if (!pop?.base64Data) {
      res.status(400).json({ error: 'Please attach your final balance proof of payment (PDF, JPG, or PNG).' });
      return;
    }
    try {
      const preCheck = loadStore().bookings.find((b) => b.reference.toLowerCase() === ref.toLowerCase());
      if (!preCheck || !isAuthorizedForBooking(req, preCheck, suppliedEmail)) {
        res.status(404).json({ error: 'No matching booking was found for that reference and email.' });
        return;
      }
      if (preCheck.status !== 'confirmed') {
        res.status(409).json({
          error: 'Final balance payment is only available after your deposit has been verified and confirmed.',
        });
        return;
      }
      const receiptMeta = savePrivateUpload(
        'final-receipts',
        String(pop.name || 'final-balance'),
        String(pop.mimeType || ''),
        String(pop.base64Data)
      );
      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.reference.toLowerCase() === ref);
        if (!booking) throw new Error('NOT_FOUND');
        const now = new Date().toISOString();
        booking.finalBalanceReceipt = receiptMeta;
        booking.finalBalanceStatus = 'pending_verification';
        booking.finalBalanceMethod = 'eft';
        booking.updatedAt = now;
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          actor: 'client',
          action: 'final_pop_uploaded',
          details: `Client uploaded final balance EFT proof (R${booking.finalBalanceZar}): ${receiptMeta.originalName}.`,
          createdAt: now,
        });
        return booking;
      });
      const stateSnapshot = loadStore();
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'final_pop_uploaded',
        reference: updated.reference,
        toAdminEmail: stateSnapshot.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `Final Balance POP Uploaded: ${updated.reference} (R${updated.finalBalanceZar})`,
        summary: `${updated.clientName} uploaded final balance EFT proof under reference ${updated.reference}. Verify in /admin and mark session completed.`,
        trackingUrl: `${getBaseUrl(req)}/admin`,
      });
      res.json(toClientStatusView(updated));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  });

  app.post('/api/client/disclosures/:id/acknowledge', requireClient, async (req, res) => {
    const session = (req as Request & { clientSession?: ClientSessionPayload }).clientSession!;
    const signatureName = String(req.body?.signatureName || '').trim().slice(0, 120);
    const attestedConsent = Boolean(req.body?.attestedConsent);
    const signatureDataUrl = String(req.body?.signatureDataUrl || '').trim();
    if (signatureName.length < 3) {
      res.status(400).json({ error: 'Please type your full legal name to sign this disclosure form.' });
      return;
    }
    if (!attestedConsent) {
      res.status(400).json({ error: 'Please tick the attestation box confirming you read and agree to the disclosure.' });
      return;
    }
    try {
      let signatureImageMeta = null;
      if (signatureDataUrl) {
        signatureImageMeta = savePrivateUpload(
          'disclosures',
          `signature-${Date.now()}.png`,
          'image/png',
          signatureDataUrl
        );
      }
      const clientIp =
        String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim() ||
        req.socket.remoteAddress ||
        'unknown';
      const userAgent = String(req.headers['user-agent'] || '').slice(0, 240);

      const rawFields =
        req.body?.signedFields && typeof req.body.signedFields === 'object'
          ? (req.body.signedFields as Record<string, unknown>)
          : null;
      const sanitizedFields = rawFields
        ? {
            idOrPassport: String(rawFields.idOrPassport || '').trim().slice(0, 60),
            emergencyContactName: String(rawFields.emergencyContactName || '').trim().slice(0, 100),
            emergencyContactPhone: String(rawFields.emergencyContactPhone || '').trim().slice(0, 40),
            allergiesOrConditions: String(rawFields.allergiesOrConditions || '').trim().slice(0, 400),
            fitAndSoberConfirmed: Boolean(rawFields.fitAndSoberConfirmed),
            aftercareUnderstood: Boolean(rawFields.aftercareUnderstood),
          }
        : null;

      const updated = await mutateStore((state) => {
        const disc = state.disclosures.find((d) => d.id === req.params.id);
        if (!disc) throw new Error('NOT_FOUND');
        if (
          disc.clientId !== session.clientId &&
          disc.clientEmail.toLowerCase() !== session.email.toLowerCase()
        ) {
          throw new Error('FORBIDDEN');
        }
        const now = new Date().toISOString();
        disc.status = 'acknowledged';
        disc.completionMethod = 'digital';
        disc.acknowledgedAt = now;
        disc.signatureName = signatureName;
        disc.attestedConsent = true;
        disc.signedFields = sanitizedFields;
        disc.signedIp = clientIp;
        disc.signedUserAgent = userAgent;
        if (signatureImageMeta) {
          disc.signatureImageMeta = signatureImageMeta;
        }
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: disc.bookingId,
          bookingReference: disc.bookingReference,
          actor: session.email,
          action: 'disclosure_acknowledged',
          details: `Client digitally signed disclosure "${disc.title}" as "${signatureName}"${signatureImageMeta ? ' (canvas signature attached)' : ''}.`,
          createdAt: now,
        });
        return disc;
      });
      const stateSnapshot = loadStore();
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'disclosure_acknowledged',
        reference: updated.bookingReference,
        toAdminEmail: stateSnapshot.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `Disclosure Signed Digitally: ${updated.bookingReference} (${signatureName})`,
        summary: `${signatureName} digitally signed and attested "${updated.title}" for reference ${updated.bookingReference}.`,
        trackingUrl: `${getBaseUrl(req)}/admin`,
      });
      res.json(withDisclosureSignedUrls(updated, 'client'));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Disclosure form not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'You do not have access to this disclosure form.' });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not sign disclosure form.' });
    }
  });

  app.post('/api/client/disclosures/:id/upload-signed', requireClient, async (req, res) => {
    const session = (req as Request & { clientSession?: ClientSessionPayload }).clientSession!;
    const doc = req.body?.signedDocument;
    if (!doc?.base64Data) {
      res.status(400).json({ error: 'Please choose a signed PDF, JPG, or PNG scan/photo to upload.' });
      return;
    }
    try {
      const signedMeta = savePrivateUpload(
        'disclosures',
        String(doc.name || 'signed-disclosure'),
        String(doc.mimeType || ''),
        String(doc.base64Data)
      );
      const clientIp =
        String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim() ||
        req.socket.remoteAddress ||
        'unknown';
      const userAgent = String(req.headers['user-agent'] || '').slice(0, 240);

      const updated = await mutateStore((state) => {
        const disc = state.disclosures.find((d) => d.id === req.params.id);
        if (!disc) throw new Error('NOT_FOUND');
        if (
          disc.clientId !== session.clientId &&
          disc.clientEmail.toLowerCase() !== session.email.toLowerCase()
        ) {
          throw new Error('FORBIDDEN');
        }
        const now = new Date().toISOString();
        disc.status = 'acknowledged';
        disc.completionMethod = 'printed_upload';
        disc.acknowledgedAt = now;
        disc.signedDocumentMeta = signedMeta;
        disc.signedIp = clientIp;
        disc.signedUserAgent = userAgent;
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: disc.bookingId,
          bookingReference: disc.bookingReference,
          actor: session.email,
          action: 'disclosure_printed_uploaded',
          details: `Client uploaded signed printed disclosure "${disc.title}" (${signedMeta.originalName}).`,
          createdAt: now,
        });
        return disc;
      });
      const stateSnapshot = loadStore();
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'disclosure_acknowledged',
        reference: updated.bookingReference,
        toAdminEmail: stateSnapshot.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `Signed Disclosure Uploaded: ${updated.bookingReference}`,
        summary: `Client uploaded a signed copy of "${updated.title}" (${signedMeta.originalName}) for ${updated.bookingReference}.`,
        trackingUrl: `${getBaseUrl(req)}/admin`,
      });
      res.json(withDisclosureSignedUrls(updated, 'client'));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Disclosure form not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'FORBIDDEN') {
        res.status(403).json({ error: 'You do not have access to this disclosure form.' });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not upload signed disclosure.' });
    }
  });

  // --- AUTH ROUTES (HttpOnly; Secure; SameSite=None; Partitioned) ---
  app.get('/api/auth/status', (req, res) => {
    const state = loadStore();
    const envPw = getEffectiveEnvPassword();
    const session = getAuthenticatedSession(req);
    res.json({
      authenticated: Boolean(session),
      setupRequired: !envPw && !state.admin,
      envManaged: Boolean(envPw),
      adminEmail: session?.email ?? null,
      role: session?.role ?? null,
    });
  });

  // One-time bootstrap claim when ADMIN_PASSWORD env var is unset and no admin exists yet
  app.post('/api/auth/setup', async (req, res) => {
    const envPw = getEffectiveEnvPassword();
    if (envPw) {
      res.status(409).json({ error: 'Admin access is managed via environment configuration.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid admin email address.' });
      return;
    }
    if (password.length < 10) {
      res.status(400).json({ error: 'Admin password must be at least 10 characters.' });
      return;
    }

    try {
      await mutateStore((state) => {
        if (state.admin) {
          throw new Error('ALREADY_CLAIMED');
        }
        state.admin = {
          email,
          passwordHash: hashPassword(password),
          role: 'admin',
          claimedAt: new Date().toISOString(),
        };
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: null,
          bookingReference: null,
          actor: email,
          action: 'admin_account_claimed',
          details: 'Initial studio administrator credentials configured.',
          createdAt: new Date().toISOString(),
        });
      });

      const token = signSessionToken({ email, role: 'admin' });
      setCookieHeader(res, SESSION_COOKIE_NAME, token, 60 * 60 * 12, true);
      res.status(201).json({ ok: true, email, role: 'admin' });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_CLAIMED') {
        res.status(409).json({ error: 'Admin account has already been claimed. Please sign in.' });
        return;
      }
      res.status(500).json({ error: 'Failed to configure admin account.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    const envPw = getEffectiveEnvPassword();
    if (envPw) {
      const a = Buffer.from(password);
      const b = Buffer.from(envPw);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const adminEmail = email || 'admin@rainsmilesink.co.za';
        const token = signSessionToken({ email: adminEmail, role: 'admin' });
        setCookieHeader(res, SESSION_COOKIE_NAME, token, 60 * 60 * 12, true);
        res.json({ ok: true, email: adminEmail, role: 'admin' });
        return;
      }
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const state = loadStore();
    if (!state.admin) {
      res.status(409).json({ error: 'First-run admin setup is required before signing in.' });
      return;
    }

    if (
      state.admin.email.toLowerCase() !== email ||
      !verifyPassword(password, state.admin.passwordHash)
    ) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signSessionToken({ email: state.admin.email, role: state.admin.role });
    setCookieHeader(res, SESSION_COOKIE_NAME, token, 60 * 60 * 12, true);
    res.json({ ok: true, email: state.admin.email, role: state.admin.role });
  });

  app.post('/api/auth/logout', (_req, res) => {
    clearCookieHeader(res, SESSION_COOKIE_NAME);
    res.json({ ok: true });
  });

  // --- ADMIN API: Paginated Verification Queue & Explicit Columns ---
  app.get('/api/admin/bookings', requireAdmin, (req, res) => {
    const statusFilter = String(req.query.status || 'all');
    const search = String(req.query.search || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize || 15)));

    const state = loadStore();
    let list = state.bookings;

    if (statusFilter !== 'all') {
      if (statusFilter === 'deposit_pending_verification') {
        list = list.filter(
          (b) => b.status === 'deposit_pending_verification' || b.status === 'pending_verification'
        );
      } else {
        list = list.filter((b) => b.status === statusFilter);
      }
    }
    if (search) {
      list = list.filter(
        (b) =>
          b.reference.toLowerCase().includes(search) ||
          b.clientName.toLowerCase().includes(search) ||
          b.clientEmail.toLowerCase().includes(search) ||
          b.styleName.toLowerCase().includes(search)
      );
    }

    const counts = {
      all: state.bookings.length,
      awaiting_quotation: state.bookings.filter((b) => b.status === 'awaiting_quotation').length,
      quoted: state.bookings.filter((b) => b.status === 'quoted').length,
      accepted: state.bookings.filter((b) => b.status === 'accepted').length,
      deposit_pending_verification: state.bookings.filter(
        (b) => b.status === 'deposit_pending_verification' || b.status === 'pending_verification'
      ).length,
      confirmed: state.bookings.filter((b) => b.status === 'confirmed').length,
      completed: state.bookings.filter((b) => b.status === 'completed').length,
      rejected: state.bookings.filter(
        (b) => b.status === 'rejected' || b.status === 'declined'
      ).length,
      cancelled: state.bookings.filter((b) => b.status === 'cancelled').length,
      pendingTotalZar: state.bookings
        .filter(
          (b) => b.status === 'deposit_pending_verification' || b.status === 'pending_verification'
        )
        .reduce((acc, b) => acc + b.depositZar, 0),
    };

    const total = list.length;
    const items = list.slice((page - 1) * pageSize, page * pageSize).map(toAdminView);

    res.json({ items, total, page, pageSize, counts });
  });

  // --- ADMIN API: Booking Detail with Short-Lived Signed URLs ---
  app.get('/api/admin/bookings/:id', requireAdmin, (req, res) => {
    const state = loadStore();
    const booking = state.bookings.find((b) => b.id === req.params.id);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    const proofSignedUrl = booking.proofOfPayment
      ? `/api/admin/files/${encodeURIComponent(
          signFileToken('proofs-of-payment', booking.proofOfPayment, 5)
        )}`
      : null;

    const referenceSignedUrl = booking.referencePhoto
      ? `/api/admin/files/${encodeURIComponent(
          signFileToken('booking-references', booking.referencePhoto, 5)
        )}`
      : null;

    const finalReceiptSignedUrl = booking.finalBalanceReceipt
      ? `/api/admin/files/${encodeURIComponent(
          signFileToken('final-receipts', booking.finalBalanceReceipt, 5)
        )}`
      : null;

    const disclosures = state.disclosures
      .filter(
        (d) =>
          d.bookingId === booking.id ||
          d.bookingReference.toLowerCase() === booking.reference.toLowerCase()
      )
      .map((d) => withDisclosureSignedUrls(d, 'admin'));

    const auditLogs = state.auditLogs.filter(
      (log) => log.bookingId === booking.id || log.bookingReference === booking.reference
    );

    res.json({
      ...toAdminView(booking),
      proofSignedUrl,
      referenceSignedUrl,
      finalReceiptSignedUrl,
      disclosures,
      auditLogs,
    });
  });

  // --- ADMIN API: Step 2 — Accept Request & Issue Quotation (Auto-calculates 50% Deposit) ---
  app.post('/api/admin/bookings/:id/quote', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const total = Number(req.body?.quotedTotalZar);
    const quoteNotes = String(req.body?.quoteNotes || '').trim().slice(0, 800);

    if (!Number.isFinite(total) || total <= 0 || total > 500000) {
      res.status(400).json({ error: 'Please enter a valid total tattoo quotation amount in ZAR.' });
      return;
    }

    try {
      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.id === req.params.id);
        if (!booking) throw new Error('NOT_FOUND');

        const pct = state.cms.studioSettings.depositPercent || 50;
        const roundedTotal = Math.round(total);
        const depositZar = Math.round((roundedTotal * pct) / 100);
        const finalBalanceZar = Math.max(0, roundedTotal - depositZar);
        const now = new Date().toISOString();

        booking.quotedTotalZar = roundedTotal;
        booking.depositPercent = pct;
        booking.depositZar = depositZar;
        booking.finalBalanceZar = finalBalanceZar;
        booking.quoteNotes = quoteNotes;
        booking.quotedAt = now;
        booking.quotedBy = session.email;
        booking.status = 'quoted';
        booking.updatedAt = now;

        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          actor: session.email,
          action: 'quote_issued',
          details: `Issued quotation of R${roundedTotal} (${pct}% deposit: R${depositZar}, final balance: R${finalBalanceZar}).`,
          createdAt: now,
        });
        return booking;
      });

      const baseUrl = getBaseUrl(req);
      const bank = loadStore().cms.studioSettings;
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'quote_issued',
        reference: updated.reference,
        toClientEmail: updated.clientEmail,
        subject: `Your RainSmiles Ink Quote & Next Steps — ${updated.reference}`,
        summary: `Hi ${updated.clientName}, thank you for choosing RainSmiles Ink! Your custom tattoo quotation is R${updated.quotedTotalZar}.00 (${updated.depositPercent}% manual EFT deposit required: R${updated.depositZar}.00; remaining balance R${updated.finalBalanceZar}.00 due on completion).${updated.quoteNotes ? ` Artist notes: ${updated.quoteNotes}` : ''}`,
        nextSteps: [
          `Step 1: Open your booking tracker link below to review and Accept or Decline your quotation.`,
          `Step 2: After accepting, pay the ${updated.depositPercent}% deposit (R${updated.depositZar}.00) via manual EFT using mandatory reference ${updated.reference}. Bank: ${bank.bankName} | Account: ${bank.accountNumber} | Branch: ${bank.branchCode} | Name: ${bank.accountHolder}.`,
          `Step 3: Upload your EFT Proof of Payment (PDF, JPG, or PNG) on the tracking page.`,
          `Step 4: Sign your Disclosure & Consent Form in your Client Account Files Vault (/account) before your tattoo appointment.`,
        ],
        trackingUrl: `${baseUrl}/track?ref=${encodeURIComponent(updated.reference)}`,
        ctaLabel: 'Review & Accept Quote',
        secondaryUrl: `${baseUrl}/account`,
        secondaryLabel: 'Open Client Account & Disclosure Form',
        payload: {
          clientName: updated.clientName,
          artist: updated.artistName,
          slotDate: updated.slotDate,
          slotTime: updated.slotTime,
          placement: updated.placement,
          quotedTotal: `R${updated.quotedTotalZar}.00`,
          depositDue: `R${updated.depositZar}.00 (${updated.depositPercent}%)`,
          finalBalance: `R${updated.finalBalanceZar}.00`,
          eftReference: updated.reference,
        },
      });

      res.json(toAdminView(updated));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      res.status(500).json({ error: 'Could not save quotation.' });
    }
  });

  // --- ADMIN API: Step 5 — Approve Deposit / Reject / Cancel ---
  app.post('/api/admin/bookings/:id/verify', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const decision = String(req.body?.decision || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 400);

    if (!['confirmed', 'rejected', 'cancelled'].includes(decision)) {
      res.status(400).json({ error: 'Invalid verification decision.' });
      return;
    }
    if ((decision === 'rejected' || decision === 'cancelled') && reason.length < 3) {
      res.status(400).json({ error: 'A clear reason is required when rejecting or cancelling a booking.' });
      return;
    }

    try {
      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.id === req.params.id);
        if (!booking) throw new Error('NOT_FOUND');

        const now = new Date().toISOString();
        booking.status = decision as BookingStatus;
        booking.rejectionReason = decision === 'confirmed' ? null : reason;
        booking.updatedAt = now;
        booking.verifiedAt = now;
        booking.verifiedBy = session.email;

        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          actor: session.email,
          action:
            decision === 'confirmed'
              ? 'deposit_approved'
              : decision === 'rejected'
              ? 'deposit_rejected'
              : 'booking_cancelled',
          details:
            decision === 'confirmed'
              ? `Approved ${booking.depositPercent}% manual EFT deposit (R${booking.depositZar}) and confirmed slot ${booking.slotDate} ${booking.slotTime}.`
              : `${decision === 'rejected' ? 'Rejected' : 'Cancelled'} booking. Reason: ${reason}`,
          createdAt: now,
        });

        return booking;
      });

      const baseUrl = getBaseUrl(req);
      await dispatchStudioNotification(getNotificationEnv(), {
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
            ? `${baseUrl}/account`
            : `${baseUrl}/track?ref=${encodeURIComponent(updated.reference)}`,
        ctaLabel: decision === 'confirmed' ? 'Complete Disclosure Form (/account)' : 'Update Proof of Payment',
        secondaryUrl:
          decision === 'confirmed'
            ? `${baseUrl}/track?ref=${encodeURIComponent(updated.reference)}`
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

      res.json(toAdminView(updated));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      res.status(500).json({ error: 'Could not update booking status.' });
    }
  });

  // --- ADMIN API: Step 6 — Mark Session Completed & Record Final 50% Balance Paid ---
  app.post('/api/admin/bookings/:id/complete', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const method = req.body?.method === 'cash' ? 'cash' : 'eft';
    const notes = String(req.body?.notes || '').trim().slice(0, 400);
    const receipt = req.body?.receipt;

    try {
      let receiptMeta = null;
      if (receipt?.base64Data) {
        receiptMeta = savePrivateUpload(
          'final-receipts',
          String(receipt.name || 'final-receipt'),
          String(receipt.mimeType || ''),
          String(receipt.base64Data)
        );
      }

      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.id === req.params.id);
        if (!booking) throw new Error('NOT_FOUND');

        const now = new Date().toISOString();
        booking.status = 'completed';
        booking.completedAt = now;
        booking.finalBalancePaidAt = now;
        booking.finalBalanceMethod = method;
        booking.finalBalanceStatus = 'paid';
        booking.finalBalanceNotes = notes;
        if (receiptMeta) booking.finalBalanceReceipt = receiptMeta;
        booking.updatedAt = now;

        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          actor: session.email,
          action: 'session_completed',
          details: `Marked session completed. Final balance (R${booking.finalBalanceZar}) paid via ${method.toUpperCase()}.${notes ? ` Note: ${notes}` : ''}`,
          createdAt: now,
        });
        return booking;
      });

      const baseUrl = getBaseUrl(req);
      const stateSnapshot = loadStore();
      const totalQuoted = updated.quotedTotalZar ?? updated.depositZar + updated.finalBalanceZar;
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'session_completed',
        reference: updated.reference,
        toClientEmail: updated.clientEmail,
        subject: `Thank you for choosing RainSmiles Ink — Official Receipt (${updated.reference})`,
        summary: `Hi ${updated.clientName}, thank you so much for trusting RainSmiles Ink with your story and skin! Your tattoo session is complete and your final balance of R${updated.finalBalanceZar}.00 has been paid in full via ${method.toUpperCase()}. Please keep the official receipt below for your records.`,
        receipt: {
          receiptNumber: `RCP-${updated.reference.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}-${new Date(updated.completedAt || Date.now()).getFullYear()}`,
          clientName: updated.clientName,
          artistName: updated.artistName,
          sessionDateTime: `${updated.slotDate} at ${updated.slotTime}`,
          placement: updated.placement,
          quotedTotalZar: totalQuoted,
          depositPercent: updated.depositPercent,
          depositPaidZar: updated.depositZar,
          finalBalancePaidZar: updated.finalBalanceZar,
          finalPaymentMethod: method.toUpperCase() as 'CASH' | 'EFT',
          paidAt: updated.completedAt || new Date().toISOString(),
          businessRegNumber: stateSnapshot.cms.studioSettings.businessRegNumber || undefined,
        },
        nextSteps: [
          'Follow our day-by-day Aftercare Guide closely for the next 14 days (gentle wash, thin breathable balm, no soaking, sunburn, or picking).',
          'Once your tattoo is fully healed (around 4–6 weeks), please share healed photos in your Client Account ("Healed Photos" tab) so we can celebrate your artwork in our gallery!',
          'Reach out anytime if you have healing questions or want to plan your next piece.',
        ],
        trackingUrl: `${baseUrl}/aftercare`,
        ctaLabel: 'Read Aftercare Guide',
        secondaryUrl: `${baseUrl}/account`,
        secondaryLabel: 'Share Healed Photos in Account',
      });

      res.json(toAdminView(updated));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not complete session.' });
    }
  });

  // --- ADMIN API: Send Disclosure Form to Client Account ---
  app.post('/api/admin/bookings/:id/disclosures', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const title = String(req.body?.title || '').trim().slice(0, 120) || 'Tattoo Health & Consent Disclosure';
    const instructions =
      String(req.body?.instructions || '').trim().slice(0, 1500) ||
      'Please review the studio disclosure details carefully and type your full legal name to acknowledge before your session.';
    const useStudioConsentPdf = Boolean(req.body?.useStudioConsentPdf);
    const uploadedUrl = String(req.body?.fileUrl || '').trim().slice(0, 300);
    const uploadedName = String(req.body?.fileName || '').trim().slice(0, 100);

    try {
      const record = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.id === req.params.id);
        if (!booking) throw new Error('NOT_FOUND');

        const safeFileUrl = uploadedUrl && /^(\/api\/media\/|https:\/\/)/i.test(uploadedUrl)
          ? uploadedUrl
          : useStudioConsentPdf
          ? state.cms.studioSettings.consentFormUrl
          : '';
        const safeFileName = uploadedUrl
          ? uploadedName || 'Disclosure.pdf'
          : useStudioConsentPdf
          ? state.cms.studioSettings.consentFormName || `RainSmiles-Ink-Disclosure-${booking.reference}.pdf`
          : '';

        const now = new Date().toISOString();
        const disclosure: DisclosureFormRecord = {
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          clientId: booking.clientId ?? null,
          clientEmail: booking.clientEmail.toLowerCase(),
          title,
          instructions,
          fileUrl: safeFileUrl,
          fileName: safeFileName,
          status: 'sent',
          completionMethod: null,
          sentAt: now,
          sentBy: session.email,
          acknowledgedAt: null,
          signatureName: null,
          attestedConsent: false,
          requiresBeforeSession: req.body?.requiresBeforeSession !== false,
          signatureImageMeta: null,
          signedDocumentMeta: null,
          signedIp: null,
          signedUserAgent: null,
        };
        state.disclosures.unshift(disclosure);
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: booking.id,
          bookingReference: booking.reference,
          actor: session.email,
          action: 'disclosure_sent',
          details: `Sent disclosure form "${title}" to ${booking.clientEmail}.`,
          createdAt: now,
        });
        return { disclosure, booking };
      });

      const baseUrl = getBaseUrl(req);
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'disclosure_sent',
        reference: record.booking.reference,
        toClientEmail: record.booking.clientEmail,
        subject: `Action Required: Disclosure & Consent Form — ${record.booking.reference}`,
        summary: `Hi ${record.booking.clientName}, RainSmiles Ink sent you "${record.disclosure.title}" for your session on ${record.booking.slotDate} at ${record.booking.slotTime}. This must be completed prior to tattooing.`,
        nextSteps: [
          'Option 1 (Fastest): Sign in to your Client Account (/account), open the Files Vault tab, fill out the health & emergency details, draw your signature, and submit digitally.',
          'Option 2 (Paper Copy): Download/print the branded Disclosure PDF from your account, sign by hand, and upload a clear photo/scan or bring it on session day.',
          'Remember to bring valid government photo ID (18+ required).',
        ],
        trackingUrl: `${baseUrl}/account`,
        ctaLabel: 'Open Files Vault & Sign Form',
        secondaryUrl: `${baseUrl}/track?ref=${encodeURIComponent(record.booking.reference)}`,
        secondaryLabel: 'View Booking Tracker',
      });

      res.status(201).json(withDisclosureSignedUrls(record.disclosure, 'admin'));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      res.status(400).json({ error: 'Unable to send disclosure form.' });
    }
  });

  app.post('/api/admin/disclosures/:id/upload-signed', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const doc = req.body?.signedDocument;
    if (!doc?.base64Data) {
      res.status(400).json({ error: 'Please select a signed PDF, JPG, or PNG file.' });
      return;
    }
    try {
      const signedMeta = savePrivateUpload(
        'disclosures',
        String(doc.name || 'in-person-signed-consent'),
        String(doc.mimeType || ''),
        String(doc.base64Data)
      );
      const updated = await mutateStore((state) => {
        const disc = state.disclosures.find((d) => d.id === req.params.id);
        if (!disc) throw new Error('NOT_FOUND');
        const now = new Date().toISOString();
        disc.status = 'acknowledged';
        disc.completionMethod = 'printed_upload';
        disc.acknowledgedAt = now;
        disc.signedDocumentMeta = signedMeta;
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: disc.bookingId,
          bookingReference: disc.bookingReference,
          actor: session.email,
          action: 'disclosure_admin_uploaded',
          details: `Staff uploaded signed in-person copy of "${disc.title}" (${signedMeta.originalName}).`,
          createdAt: now,
        });
        return disc;
      });
      res.json(withDisclosureSignedUrls(updated, 'admin'));
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Disclosure form not found.' });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  });

  app.delete('/api/admin/disclosures/:id', requireAdmin, async (req, res) => {
    await mutateStore((state) => {
      state.disclosures = state.disclosures.filter((d) => d.id !== req.params.id);
    });
    res.json({ ok: true });
  });

  // --- ADMIN API: Resend Quote Email ---
  app.post('/api/admin/bookings/:id/resend-quote', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const state = loadStore();
    const booking = state.bookings.find((b) => b.id === req.params.id);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (booking.quotedTotalZar === null) {
      res.status(400).json({ error: 'No quotation has been issued for this booking yet.' });
      return;
    }
    const baseUrl = getBaseUrl(req);
    const bank = state.cms.studioSettings;
    const result = await dispatchStudioNotification(getNotificationEnv(), {
      event: 'quote_issued',
      reference: booking.reference,
      toClientEmail: booking.clientEmail,
      subject: `Reminder: Your RainSmiles Ink Quote — ${booking.reference}`,
      summary: `Hi ${booking.clientName}, here is a reminder copy of your RainSmiles Ink quotation: R${booking.quotedTotalZar}.00 (${booking.depositPercent}% manual EFT deposit required: R${booking.depositZar}.00; remaining balance R${booking.finalBalanceZar}.00 due on completion).${booking.quoteNotes ? ` Artist notes: ${booking.quoteNotes}` : ''}`,
      nextSteps: [
        'Step 1: Open your booking tracker link below to review and Accept or Decline your quotation.',
        `Step 2: Pay the ${booking.depositPercent}% deposit (R${booking.depositZar}.00) via manual EFT using reference ${booking.reference}. Bank: ${bank.bankName} | Account: ${bank.accountNumber} | Branch: ${bank.branchCode} | Name: ${bank.accountHolder}.`,
        'Step 3: Upload your EFT Proof of Payment on the tracking page.',
        'Step 4: Sign your Disclosure & Consent Form in your Client Account Files Vault (/account) before your session.',
      ],
      trackingUrl: `${baseUrl}/track?ref=${encodeURIComponent(booking.reference)}`,
      ctaLabel: 'Review & Accept Quote',
      secondaryUrl: `${baseUrl}/account`,
      secondaryLabel: 'Open Client Account & Disclosure Form',
      payload: {
        clientName: booking.clientName,
        artist: booking.artistName,
        slotDate: booking.slotDate,
        slotTime: booking.slotTime,
        quotedTotal: `R${booking.quotedTotalZar}.00`,
        depositDue: `R${booking.depositZar}.00 (${booking.depositPercent}%)`,
        finalBalance: `R${booking.finalBalanceZar}.00`,
        eftReference: booking.reference,
      },
    });
    await mutateStore((s) => {
      s.auditLogs.unshift({
        id: crypto.randomUUID(),
        bookingId: booking.id,
        bookingReference: booking.reference,
        actor: session.email,
        action: 'quote_resent',
        details: `Resent quotation reminder email to ${booking.clientEmail} via ${result.channel}.`,
        createdAt: new Date().toISOString(),
      });
    });
    res.json({ ok: result.dispatched, channel: result.channel, error: result.error || null });
  });

  // --- ADMIN API: Resend Disclosure Form Reminder ---
  app.post('/api/admin/disclosures/:id/resend', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const state = loadStore();
    const disc = state.disclosures.find((d) => d.id === req.params.id);
    if (!disc) {
      res.status(404).json({ error: 'Disclosure form not found.' });
      return;
    }
    const booking = state.bookings.find((b) => b.id === disc.bookingId);
    const baseUrl = getBaseUrl(req);
    const result = await dispatchStudioNotification(getNotificationEnv(), {
      event: 'disclosure_sent',
      reference: disc.bookingReference,
      toClientEmail: disc.clientEmail,
      subject: `Reminder: Please Complete Your Disclosure Form — ${disc.bookingReference}`,
      summary: `Hi${booking ? ` ${booking.clientName}` : ''}, this is a friendly reminder to complete "${disc.title}" before your tattoo session${booking ? ` on ${booking.slotDate} at ${booking.slotTime}` : ''}.`,
      nextSteps: [
        'Option 1 (Fastest): Sign in to your Client Account (/account), open the Files Vault tab, fill out the health & emergency details, draw your signature, and submit digitally.',
        'Option 2 (Paper Copy): Download/print the branded Disclosure PDF from your account, sign by hand, and upload a scan/photo or bring it on session day.',
        'Bring valid government photo ID (18+ required).',
      ],
      trackingUrl: `${baseUrl}/account`,
      ctaLabel: 'Open Files Vault & Sign Form',
      secondaryUrl: `${baseUrl}/track?ref=${encodeURIComponent(disc.bookingReference)}`,
      secondaryLabel: 'View Booking Tracker',
    });
    await mutateStore((s) => {
      s.auditLogs.unshift({
        id: crypto.randomUUID(),
        bookingId: disc.bookingId,
        bookingReference: disc.bookingReference,
        actor: session.email,
        action: 'disclosure_resent',
        details: `Resent disclosure form reminder email to ${disc.clientEmail} via ${result.channel}.`,
        createdAt: new Date().toISOString(),
      });
    });
    res.json({ ok: result.dispatched, channel: result.channel, error: result.error || null });
  });

  // --- CLIENT API: Healed Tattoo Photo Submissions ---
  app.get('/api/client/healed-photos', requireClient, (req, res) => {
    const session = (req as Request & { clientSession?: ClientSessionPayload }).clientSession!;
    const state = loadStore();
    const items = state.healedSubmissions
      .filter(
        (h) =>
          h.clientId === session.clientId ||
          h.clientEmail.toLowerCase() === session.email.toLowerCase()
      )
      .map((h) => ({
        ...h,
        previewSignedUrl: `/api/client/files/${encodeURIComponent(
          signFileToken('healed-submissions', h.photoMeta, 15)
        )}`,
      }));
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ items });
  });

  app.post('/api/client/healed-photos', requireClient, async (req, res) => {
    const session = (req as Request & { clientSession?: ClientSessionPayload }).clientSession!;
    const file = req.body?.photo;
    const title = String(req.body?.title || '').trim().slice(0, 100);
    const timeframe = String(req.body?.timeframe || '').trim().slice(0, 60) || 'Healed 4–6 weeks';
    const caption = String(req.body?.caption || '').trim().slice(0, 300);
    const bookingReference = String(req.body?.bookingReference || '').trim().slice(0, 40);

    if (!file?.base64Data) {
      res.status(400).json({ error: 'Please select a JPG or PNG photo of your healed tattoo.' });
      return;
    }
    if (String(file.mimeType || '') === 'application/pdf') {
      res.status(400).json({ error: 'Healed tattoo submissions must be an image (JPG or PNG).' });
      return;
    }
    try {
      const photoMeta = savePrivateUpload(
        'healed-submissions',
        String(file.name || 'healed-tattoo'),
        String(file.mimeType || ''),
        String(file.base64Data)
      );
      if (!photoMeta.mimeType.startsWith('image/')) {
        throw new Error('Only authentic JPG or PNG image files are accepted.');
      }
      const stateSnapshot = loadStore();
      const acct = stateSnapshot.clientAccounts.find((c) => c.id === session.clientId);
      const clientName = acct ? `${acct.firstName} ${acct.lastName}`.trim() : session.email;
      const now = new Date().toISOString();

      const submission: HealedPhotoSubmission = {
        id: crypto.randomUUID(),
        clientId: session.clientId,
        clientEmail: session.email.toLowerCase(),
        clientName,
        bookingReference: bookingReference || 'Portfolio',
        title: title || 'Healed Custom Piece',
        timeframe,
        caption,
        photoMeta,
        status: 'pending',
        publicImageUrl: null,
        submittedAt: now,
        reviewedAt: null,
      };

      await mutateStore((state) => {
        state.healedSubmissions.unshift(submission);
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: 'healed-submission',
          bookingReference: submission.bookingReference,
          actor: session.email,
          action: 'healed_photo_submitted',
          details: `${clientName} submitted a healed tattoo photo ("${submission.title}" — ${submission.timeframe}) for gallery review.`,
          createdAt: now,
        });
      });

      const baseUrl = getBaseUrl(req);
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'healed_photo_submitted',
        reference: submission.bookingReference,
        toAdminEmail: stateSnapshot.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email,
        subject: `New Healed Tattoo Photo Submitted by ${clientName}`,
        summary: `${clientName} submitted a healed tattoo photo ("${submission.title}" · ${submission.timeframe}) for your review. Open /admin → Healed Photos to preview and publish directly to the Aftercare Gallery.`,
        trackingUrl: `${baseUrl}/admin`,
        ctaLabel: 'Review Healed Photo',
        payload: {
          clientName,
          clientEmail: session.email,
          bookingReference: submission.bookingReference,
          timeframe: submission.timeframe,
          caption: caption || 'None',
        },
      });

      res.status(201).json({
        ...submission,
        previewSignedUrl: `/api/client/files/${encodeURIComponent(
          signFileToken('healed-submissions', submission.photoMeta, 15)
        )}`,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  });

  // --- ADMIN API: Review & Publish Client Healed Tattoo Photos ---
  app.get('/api/admin/healed-photos', requireAdmin, (_req, res) => {
    const state = loadStore();
    const items = state.healedSubmissions.map((h) => ({
      ...h,
      previewSignedUrl: `/api/admin/files/${encodeURIComponent(
        signFileToken('healed-submissions', h.photoMeta, 15)
      )}`,
    }));
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ items });
  });

  app.post('/api/admin/healed-photos/:id/publish', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    try {
      const state = loadStore();
      const target = state.healedSubmissions.find((h) => h.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Healed photo submission not found.' });
        return;
      }
      const pub = publishPrivateImageToPublicMedia('healed-submissions', target.photoMeta.storedName);
      const title = String(req.body?.title || target.title).trim().slice(0, 100) || target.title;
      const timeframe = String(req.body?.timeframe || target.timeframe).trim().slice(0, 60) || target.timeframe;
      const caption = String(req.body?.caption ?? target.caption).trim().slice(0, 300);
      const galleryId = `healed-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();

      const updated = await mutateStore((s) => {
        const item = s.healedSubmissions.find((h) => h.id === req.params.id);
        if (!item) throw new Error('NOT_FOUND');
        item.status = 'published';
        item.title = title;
        item.timeframe = timeframe;
        item.caption = caption;
        item.publicImageUrl = pub.url;
        item.reviewedAt = now;
        s.cms.healedGallery.unshift({
          id: galleryId,
          title,
          timeframe,
          caption: caption || `Shared by ${item.clientName} (${timeframe}).`,
          imageUrl: pub.url,
          alt: `${title} — ${timeframe}`,
        });
        s.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: 'healed-submission',
          bookingReference: item.bookingReference,
          actor: session.email,
          action: 'healed_photo_published',
          details: `Published healed photo "${title}" (${timeframe}) from ${item.clientName} to Aftercare Gallery.`,
          createdAt: now,
        });
        return item;
      });

      res.json({
        ...updated,
        previewSignedUrl: `/api/admin/files/${encodeURIComponent(
          signFileToken('healed-submissions', updated.photoMeta, 15)
        )}`,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not publish healed photo.' });
    }
  });

  app.delete('/api/admin/healed-photos/:id', requireAdmin, async (req, res) => {
    await mutateStore((state) => {
      const idx = state.healedSubmissions.findIndex((h) => h.id === req.params.id);
      if (idx === -1) return;
      const item = state.healedSubmissions[idx]!;
      const fp = resolvePrivateFilePath('healed-submissions', item.photoMeta.storedName);
      if (fp && fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {
          // ignore unlink failure
        }
      }
      state.healedSubmissions.splice(idx, 1);
    });
    res.json({ ok: true });
  });

  // --- ADMIN API: Delete Booking (clears test bookings & frees slot) ---
  app.delete('/api/admin/bookings/:id', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    try {
      const deleted = await mutateStore((state) => {
        const idx = state.bookings.findIndex((b) => b.id === req.params.id);
        if (idx === -1) throw new Error('NOT_FOUND');
        const booking = state.bookings[idx]!;
        const removeFile = (
          bucket: 'proofs-of-payment' | 'booking-references' | 'final-receipts' | 'disclosures',
          meta?: { storedName?: string } | null
        ) => {
          if (!meta?.storedName) return;
          const p = resolvePrivateFilePath(bucket, meta.storedName);
          if (p && fs.existsSync(p)) {
            try {
              fs.unlinkSync(p);
            } catch {
              // ignore file unlink failure
            }
          }
        };
        removeFile('proofs-of-payment', booking.proofOfPayment);
        removeFile('booking-references', booking.referencePhoto);
        removeFile('final-receipts', booking.finalBalanceReceipt);

        state.disclosures = state.disclosures.filter((d) => {
          const matches =
            d.bookingId === booking.id ||
            d.bookingReference.toLowerCase() === booking.reference.toLowerCase();
          if (matches) {
            removeFile('disclosures', d.signatureImageMeta);
            removeFile('disclosures', d.signedDocumentMeta);
          }
          return !matches;
        });

        state.bookings.splice(idx, 1);
        state.auditLogs.unshift({
          id: crypto.randomUUID(),
          bookingId: null,
          bookingReference: booking.reference,
          actor: session.email,
          action: 'booking_deleted',
          details: `Deleted booking ${booking.reference} (${booking.clientName}, ${booking.slotDate} ${booking.slotTime}).`,
          createdAt: new Date().toISOString(),
        });
        return { id: booking.id, reference: booking.reference };
      });
      res.json({ ok: true, ...deleted });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      res.status(500).json({ error: 'Could not delete booking.' });
    }
  });

  // --- ADMIN API: Link Google Calendar Event ID to Booking ---
  app.post('/api/admin/bookings/:id/calendar-event', requireAdmin, async (req, res) => {
    const eventId = String(req.body?.googleCalendarEventId || '').trim().slice(0, 200);
    if (!eventId) {
      res.status(400).json({ error: 'Google Calendar event ID is required.' });
      return;
    }
    try {
      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.id === req.params.id);
        if (!booking) throw new Error('NOT_FOUND');
        booking.googleCalendarEventId = eventId;
        booking.updatedAt = new Date().toISOString();
        return booking;
      });
      res.json(toAdminView(updated));
    } catch {
      res.status(404).json({ error: 'Booking not found.' });
    }
  });

  // --- ADMIN API: Quick Notification Email Setting + Relay Status ---
  app.get('/api/admin/settings/notifications', requireAdmin, (_req, res) => {
    const state = loadStore();
    res.json({
      adminNotificationEmail: state.cms.studioSettings.adminNotificationEmail || '',
      emailRelayConfigured: Boolean(
        process.env.RESEND_API_KEY?.trim() || process.env.NOTIFICATION_WEBHOOK_URL?.trim()
      ),
      relayProvider: process.env.NOTIFICATION_WEBHOOK_URL?.trim()
        ? 'webhook'
        : process.env.RESEND_API_KEY?.trim()
        ? 'resend'
        : 'in_app_only',
    });
  });

  app.put('/api/admin/settings/notification-email', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const email = String(req.body?.adminNotificationEmail || '').trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid notification email address.' });
      return;
    }
    const saved = await mutateStore((state) => {
      state.cms.studioSettings.adminNotificationEmail = email;
      state.cms.updatedAt = new Date().toISOString();
      state.auditLogs.unshift({
        id: crypto.randomUUID(),
        bookingId: null,
        bookingReference: null,
        actor: session.email,
        action: 'notification_email_updated',
        details: email
          ? `Updated admin notification email to ${email}.`
          : 'Cleared admin notification email.',
        createdAt: state.cms.updatedAt,
      });
      return state.cms;
    });
    res.json({
      adminNotificationEmail: saved.studioSettings.adminNotificationEmail,
      emailRelayConfigured: Boolean(
        process.env.RESEND_API_KEY?.trim() || process.env.NOTIFICATION_WEBHOOK_URL?.trim()
      ),
    });
  });

  app.post('/api/admin/settings/test-email', requireAdmin, async (req, res) => {
    const state = loadStore();
    const targetEmail = (
      state.cms.studioSettings.adminNotificationEmail || BUSINESS_CONFIG.contact.email
    ).trim();
    const env = getNotificationEnv();
    const hasRelay = Boolean(env.RESEND_API_KEY?.trim() || env.NOTIFICATION_WEBHOOK_URL?.trim());
    if (!hasRelay) {
      res.status(400).json({
        ok: false,
        channel: 'in_app_only',
        recipient: targetEmail,
        error:
          'RESEND_API_KEY is not set on this server runtime. Add RESEND_API_KEY (and RESEND_FROM_EMAIL if rainsmilesink.co.za is not verified yet in Resend) in environment secrets.',
      });
      return;
    }
    const result = await dispatchStudioNotification(env, {
      event: 'booking_requested',
      reference: 'Tattoo-TEST01',
      toAdminEmail: targetEmail,
      subject: 'RainSmiles Ink Test Email Notification',
      summary: `This is a test booking notification to verify email delivery to ${targetEmail}.`,
      trackingUrl: `${getBaseUrl(req)}/admin`,
      payload: {
        configuredRecipient: targetEmail,
        sender: env.RESEND_FROM_EMAIL?.trim() || 'RainSmiles Ink <notifications@rainsmilesink.co.za>',
      },
    });
    if (!result.dispatched) {
      res.status(502).json({
        ok: false,
        channel: result.channel,
        recipient: targetEmail,
        error: result.error || 'Email relay rejected the test message.',
      });
      return;
    }
    res.json({ ok: true, channel: result.channel, recipient: targetEmail });
  });

  // --- ADMIN API: Private Signed File Streaming ---
  app.get('/api/admin/files/:token', requireAdmin, (req, res) => {
    const token = String(req.params.token || '');
    const payload = verifyFileToken(token);
    if (!payload) {
      res.status(403).json({ error: 'Signed file link is invalid or expired.' });
      return;
    }
    const filePath = resolvePrivateFilePath(payload.bucket, payload.storedName);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Private file not found.' });
      return;
    }
    res.setHeader('Content-Type', payload.mimeType);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${payload.originalName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`
    );
    fs.createReadStream(filePath).pipe(res);
  });

  // --- ADMIN API: Manual Slot Blocking ---
  app.get('/api/admin/slots/blocked', requireAdmin, (_req, res) => {
    const state = loadStore();
    res.json({ items: state.blockedSlots });
  });

  app.post('/api/admin/slots/block', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    const artistId = String(req.body?.artistId || BUSINESS_CONFIG.artists[0].id);
    const slotDate = String(req.body?.slotDate || '');
    const slotTime = String(req.body?.slotTime || '');
    const reason = String(req.body?.reason || 'Studio unavailable').trim().slice(0, 180);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
      res.status(400).json({ error: 'Valid date is required.' });
      return;
    }
    const stateSlotTimes =
      loadStore().cms.scheduling.slotTimes.length > 0
        ? loadStore().cms.scheduling.slotTimes
        : [...BUSINESS_CONFIG.slotSchedule];
    if (!stateSlotTimes.includes(slotTime)) {
      res.status(400).json({ error: 'Valid slot time is required.' });
      return;
    }

    const entry = await mutateStore((state) => {
      const existing = state.blockedSlots.find(
        (b) => b.artistId === artistId && b.slotDate === slotDate && b.slotTime === slotTime
      );
      if (existing) return existing;

      const blocked = {
        id: crypto.randomUUID(),
        artistId,
        slotDate,
        slotTime,
        reason,
        createdBy: session.email,
        createdAt: new Date().toISOString(),
      };
      state.blockedSlots.unshift(blocked);
      state.auditLogs.unshift({
        id: crypto.randomUUID(),
        bookingId: null,
        bookingReference: null,
        actor: session.email,
        action: 'slot_blocked',
        details: `Blocked slot ${slotDate} at ${slotTime}. Reason: ${reason}`,
        createdAt: blocked.createdAt,
      });
      return blocked;
    });

    res.status(201).json(entry);
  });

  app.delete('/api/admin/slots/block/:id', requireAdmin, async (req, res) => {
    const session = (req as Request & { adminSession?: SessionPayload }).adminSession!;
    await mutateStore((state) => {
      const idx = state.blockedSlots.findIndex((b) => b.id === req.params.id);
      if (idx === -1) return;
      const [removed] = state.blockedSlots.splice(idx, 1);
      state.auditLogs.unshift({
        id: crypto.randomUUID(),
        bookingId: null,
        bookingReference: null,
        actor: session.email,
        action: 'slot_unblocked',
        details: `Unblocked slot ${removed.slotDate} at ${removed.slotTime}.`,
        createdAt: new Date().toISOString(),
      });
    });
    res.json({ ok: true });
  });

  // --- ADMIN API: Immutable Audit Logs ---
  app.get('/api/admin/audit-logs', requireAdmin, (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 30)));
    const state = loadStore();
    const total = state.auditLogs.length;
    const items = state.auditLogs.slice((page - 1) * pageSize, page * pageSize);
    res.json({ items, total, page, pageSize });
  });

  // --- ADMIN API: On-Demand CSV Reconciliation Export ---
  app.get('/api/admin/export-csv', requireAdmin, (req, res) => {
    const statusFilter = String(req.query.status || 'all');
    const state = loadStore();
    const rows =
      statusFilter === 'all'
        ? state.bookings
        : state.bookings.filter((b) => b.status === statusFilter);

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
      'Quoted Total (ZAR)',
      'Deposit %',
      'Deposit Due (ZAR)',
      'Final Balance (ZAR)',
      'Final Method',
      'Final Paid At',
      'Placement',
      'Rejection Reason',
      'Created At',
      'Verified At',
      'Verified By',
    ];

    const csvLines = [
      headers.map(safeCsvCell).join(','),
      ...rows.map((b) =>
        [
          b.reference,
          b.status,
          b.clientName,
          b.clientEmail,
          b.clientPhone,
          b.artistName,
          b.styleName,
          b.slotDate,
          b.slotTime,
          b.quotedTotalZar ?? '',
          b.depositPercent,
          b.depositZar,
          b.finalBalanceZar,
          b.finalBalanceMethod || '',
          b.finalBalancePaidAt || '',
          b.placement,
          b.rejectionReason || '',
          b.createdAt,
          b.verifiedAt || '',
          b.verifiedBy || '',
        ]
          .map(safeCsvCell)
          .join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="rainsmiles-bookings-${new Date().toISOString().split('T')[0]}.csv"`
    );
    res.status(200).send(csvLines.join('\r\n'));
  });

  // --- SSR & STATIC ASSET SERVING ---
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const pathname = req.originalUrl.split('?')[0] || '/';
        const cms = loadStore().cms;
        const baseUrl = getBaseUrl(req);

        if (wantsMarkdownResponse(req.get('accept'))) {
          const { status, markdown } = buildMarkdownPage(pathname, baseUrl, cms);
          res
            .status(status)
            .set({
              'Content-Type': 'text/markdown; charset=utf-8',
              Vary: 'Accept',
              'Cache-Control': isPrivateAppRoute(pathname)
                ? 'private, no-store, no-cache, must-revalidate'
                : 'public, max-age=0, must-revalidate',
              ...(isPrivateAppRoute(pathname) ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
            })
            .end(markdown);
          return;
        }

        const templatePath = path.resolve(process.cwd(), 'index.html');
        const rawTemplate = fs.readFileSync(templatePath, 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const profile = await fetchGoogleProfileData(false);
        const html = injectSsrHtml(transformed, pathname, baseUrl, profile, cms);
        const status = getRouteStatusCode(pathname);
        res
          .status(status)
          .set({
            'Content-Type': 'text/html; charset=utf-8',
            Vary: 'Accept',
            'Cache-Control': isPrivateAppRoute(pathname)
              ? 'private, no-store, no-cache, must-revalidate'
              : 'public, max-age=0, must-revalidate',
            ...(isPrivateAppRoute(pathname) ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
          })
          .end(html);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '30d',
        setHeaders: (res, filePath) => {
          if (/[\\/]assets[\\/].+\.(js|mjs|css)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (/[\\/]media[\\/]/i.test(filePath)) {
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
          }
        },
      })
    );
    app.use('*', async (req, res) => {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const pathname = req.originalUrl.split('?')[0] || '/';
      const cms = loadStore().cms;
      const baseUrl = getBaseUrl(req);

      if (wantsMarkdownResponse(req.get('accept'))) {
        const { status, markdown } = buildMarkdownPage(pathname, baseUrl, cms);
        res
          .status(status)
          .set({
            'Content-Type': 'text/markdown; charset=utf-8',
            Vary: 'Accept',
            'Cache-Control': isPrivateAppRoute(pathname)
              ? 'private, no-store, no-cache, must-revalidate'
              : 'public, max-age=0, must-revalidate',
            ...(isPrivateAppRoute(pathname) ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
          })
          .end(markdown);
        return;
      }

      const template = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
      const profile = await fetchGoogleProfileData(false);
      const html = injectSsrHtml(template, pathname, baseUrl, profile, cms);
      const status = getRouteStatusCode(pathname);
      res
        .status(status)
        .set({
          'Content-Type': 'text/html; charset=utf-8',
          Vary: 'Accept',
          'Cache-Control': isPrivateAppRoute(pathname)
            ? 'private, no-store, no-cache, must-revalidate'
            : 'public, max-age=0, must-revalidate',
          ...(isPrivateAppRoute(pathname) ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
        })
        .end(html);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RainSmiles Ink server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
