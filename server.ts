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
} from './src/types/studio.ts';
import {
  generateEftReference,
  hashPassword,
  loadStore,
  mutateStore,
  resolvePrivateFilePath,
  resolvePublicMediaPath,
  safeCsvCell,
  savePrivateUpload,
  savePublicMediaUpload,
  signClientSessionToken,
  signFileToken,
  signSessionToken,
  verifyClientSessionToken,
  verifyFileToken,
  verifyPassword,
  verifySessionToken,
  type ClientAccountRecord,
  type ClientSessionPayload,
  type SessionPayload,
} from './server/store.ts';
import { sanitizeCmsContent } from './server/cmsSanitize.ts';
import { dispatchStudioNotification } from './server/notifications.ts';
import { buildRobotsTxt, buildSitemapXml, injectSsrHtml } from './server/ssr.ts';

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
  if (process.env.APP_URL && /^https?:\/\//.test(process.env.APP_URL)) {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  const host = req.get('x-forwarded-host') || req.get('host') || 'rainsmilesink.co.za';
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  return `${proto}://${host}`;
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
    attribution: 'Powered by RainSmiles Ink Studio Profile (connect Google Places API for live ratings)',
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

  // Security headers compatible with AI Studio iframe
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // REAL STATIC CRAWL FILES (registered before SPA fallback & Vite)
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

  // Permanent 301 redirect for removed /styles route (prevents soft-404s and preserves SEO)
  app.get('/styles', (_req, res) => {
    res.redirect(301, '/#portfolio');
  });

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

  // --- PUBLIC API: Client Booking Status & Quote Lookup ---
  app.get('/api/bookings/:reference', (req, res) => {
    const ref = String(req.params.reference || '').trim().toLowerCase();
    const state = loadStore();
    const booking = state.bookings.find((b) => b.reference.toLowerCase() === ref);
    if (!booking) {
      res.status(404).json({ error: 'No booking request found for that reference.' });
      return;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(toClientStatusView(booking));
  });

  // --- PUBLIC API: Step 3 — Client Accepts or Declines Quotation ---
  app.post('/api/bookings/:reference/respond', async (req, res) => {
    const ref = String(req.params.reference || '').trim().toLowerCase();
    const action = String(req.body?.action || '').trim();
    const reason = String(req.body?.reason || '').trim().slice(0, 400);

    if (action !== 'accept' && action !== 'decline') {
      res.status(400).json({ error: 'Action must be "accept" or "decline".' });
      return;
    }

    try {
      const updated = await mutateStore((state) => {
        const booking = state.bookings.find((b) => b.reference.toLowerCase() === ref);
        if (!booking) throw new Error('NOT_FOUND');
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
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'INVALID_STATE') {
        res.status(409).json({ error: 'This booking is not currently awaiting quote acceptance.' });
        return;
      }
      res.status(400).json({ error: 'Unable to update quote response.' });
    }
  });

  // --- PUBLIC API: Step 4 — Upload 50% Deposit POP (ONLY after quote acceptance) ---
  app.post('/api/bookings/:reference/proof', async (req, res) => {
    const ref = String(req.params.reference || '').trim().toLowerCase();
    const pop = req.body?.proofOfPayment;
    if (!pop?.base64Data) {
      res.status(400).json({ error: 'Please attach your EFT proof of payment (PDF, JPG, or PNG).' });
      return;
    }

    try {
      const preCheck = loadStore().bookings.find((b) => b.reference.toLowerCase() === ref);
      if (!preCheck) {
        res.status(404).json({ error: 'Booking not found.' });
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
        summary: `${updated.clientName} uploaded EFT proof of payment for the ${updated.depositPercent}% deposit (R${updated.depositZar}). Review in /admin to confirm slot.`,
        trackingUrl: `${baseUrl}/admin`,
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
    if (!payload || payload.bucket !== 'disclosures') {
      res.status(403).json({ error: 'Signed document link is invalid or expired.' });
      return;
    }
    const state = loadStore();
    const ownsFile = state.disclosures.some(
      (d) =>
        (d.clientId === session.clientId ||
          d.clientEmail.toLowerCase() === session.email.toLowerCase()) &&
        (d.signatureImageMeta?.storedName === payload.storedName ||
          d.signedDocumentMeta?.storedName === payload.storedName)
    );
    if (!ownsFile) {
      res.status(403).json({ error: 'You do not have permission to access this file.' });
      return;
    }
    const filePath = resolvePrivateFilePath('disclosures', payload.storedName);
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

  // Same-reference final balance EFT proof upload by signed-in client (or on /track)
  app.post('/api/bookings/:reference/final-proof', async (req, res) => {
    const ref = String(req.params.reference || '').trim().toLowerCase();
    const pop = req.body?.proofOfPayment;
    if (!pop?.base64Data) {
      res.status(400).json({ error: 'Please attach your final balance proof of payment (PDF, JPG, or PNG).' });
      return;
    }
    try {
      const preCheck = loadStore().bookings.find((b) => b.reference.toLowerCase() === ref);
      if (!preCheck) {
        res.status(404).json({ error: 'Booking not found.' });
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
      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'quote_issued',
        reference: updated.reference,
        toClientEmail: updated.clientEmail,
        subject: `Your RainSmiles Ink Quote: ${updated.reference}`,
        summary: `Hi ${updated.clientName}, your custom tattoo quotation is R${updated.quotedTotalZar}. Required ${updated.depositPercent}% manual EFT deposit: R${updated.depositZar}. Review and accept your quote using the link below.`,
        trackingUrl: `${baseUrl}/track?ref=${encodeURIComponent(updated.reference)}`,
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

      await dispatchStudioNotification(getNotificationEnv(), {
        event: decision === 'confirmed' ? 'deposit_approved' : 'deposit_rejected',
        reference: updated.reference,
        toClientEmail: updated.clientEmail,
        subject:
          decision === 'confirmed'
            ? `Deposit Confirmed — ${updated.reference}`
            : `Deposit Update Required — ${updated.reference}`,
        summary:
          decision === 'confirmed'
            ? `Your ${updated.depositPercent}% deposit (R${updated.depositZar}) is verified. Your session on ${updated.slotDate} at ${updated.slotTime} is confirmed!`
            : `Your deposit verification needs attention. Reason: ${reason}`,
        trackingUrl: `${getBaseUrl(req)}/track?ref=${encodeURIComponent(updated.reference)}`,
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

      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'session_completed',
        reference: updated.reference,
        toClientEmail: updated.clientEmail,
        subject: `Thank you from RainSmiles Ink — ${updated.reference}`,
        summary: `Your session is marked complete and final balance payment (${method.toUpperCase()}) recorded. Follow our aftercare guide to keep your tattoo crisp while healing.`,
        trackingUrl: `${getBaseUrl(req)}/aftercare`,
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

      await dispatchStudioNotification(getNotificationEnv(), {
        event: 'disclosure_sent',
        reference: record.booking.reference,
        toClientEmail: record.booking.clientEmail,
        subject: `Disclosure Form for Your Session — ${record.booking.reference}`,
        summary: `RainSmiles Ink sent you "${record.disclosure.title}". Sign digitally in your Client Account Files Vault or download/print and upload your signed copy before tattooing.`,
        trackingUrl: `${getBaseUrl(req)}/account`,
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
        const templatePath = path.resolve(process.cwd(), 'index.html');
        const rawTemplate = fs.readFileSync(templatePath, 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const profile = await fetchGoogleProfileData(false);
        const cms = loadStore().cms;
        const html = injectSsrHtml(transformed, pathname, getBaseUrl(req), profile, cms);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.use('*', async (req, res) => {
      if (req.originalUrl.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const pathname = req.originalUrl.split('?')[0] || '/';
      const template = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
      const profile = await fetchGoogleProfileData(false);
      const cms = loadStore().cms;
      const html = injectSsrHtml(template, pathname, getBaseUrl(req), profile, cms);
      res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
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
