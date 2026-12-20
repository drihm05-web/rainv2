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
  GoogleBusinessProfileData,
  GoogleReview,
} from './src/types/studio.ts';
import {
  generateEftReference,
  hashPassword,
  loadStore,
  mutateStore,
  resolvePrivateFilePath,
  safeCsvCell,
  savePrivateUpload,
  signFileToken,
  signSessionToken,
  verifyFileToken,
  verifyPassword,
  verifySessionToken,
  type SessionPayload,
} from './server/store.ts';
import { buildRobotsTxt, buildSitemapXml, injectSsrHtml } from './server/ssr.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'rsi_admin_session';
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

function toAdminView(b: BookingRecord): AdminBookingView {
  const { proofOfPayment, referencePhoto, ...rest } = b;
  return {
    ...rest,
    hasProofOfPayment: Boolean(proofOfPayment),
    hasReferencePhoto: Boolean(referencePhoto),
    proofOriginalName: proofOfPayment?.originalName ?? null,
    referenceOriginalName: referencePhoto?.originalName ?? null,
    proofMimeType: proofOfPayment?.mimeType ?? null,
    referenceMimeType: referencePhoto?.mimeType ?? null,
  };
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

  // Body parsing (generous limit solely for validated base64 file uploads)
  app.use('/api/bookings', express.json({ limit: '16mb' }));
  app.use('/api', express.json({ limit: '1mb' }));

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

  // --- PUBLIC API: Server-Checked Available Slots ---
  app.get('/api/slots', (req, res) => {
    const date = String(req.query.date || '');
    const artistId = String(req.query.artistId || BUSINESS_CONFIG.artists[0].id);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'Valid date (YYYY-MM-DD) is required.' });
      return;
    }

    const state = loadStore();
    const slots = BUSINESS_CONFIG.slotSchedule.map((time) => {
      const slotKey = `${date}T${time}|${artistId}`;
      const blocked = state.blockedSlots.some(
        (b) => b.artistId === artistId && b.slotDate === date && b.slotTime === time
      );
      if (blocked) {
        return { time, available: false, reason: 'blocked' as const };
      }
      const existing = state.bookings.find(
        (b) =>
          b.slotKey === slotKey &&
          (b.status === 'confirmed' || b.status === 'pending_verification')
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

    res.json({ artistId, date, slots });
  });

  // --- PUBLIC API: Manual EFT Booking Creation (Atomic Slot Lock) ---
  app.post('/api/bookings', async (req, res) => {
    try {
      const body = req.body || {};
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
      if (!artist || !style) {
        res.status(400).json({ error: 'Selected artist or tattoo style is invalid.' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
        res.status(400).json({ error: 'Please select a valid appointment date.' });
        return;
      }
      if (!(BUSINESS_CONFIG.slotSchedule as readonly string[]).includes(slotTime)) {
        res.status(400).json({ error: 'Please select an available studio time slot.' });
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

      // Validate Proof of Payment (required for pending_verification)
      if (!body.proofOfPayment?.base64Data) {
        res.status(400).json({ error: 'Please attach your EFT proof of payment (PDF, JPG, or PNG).' });
        return;
      }

      const proofMeta = savePrivateUpload(
        'proofs-of-payment',
        String(body.proofOfPayment.name || 'pop'),
        String(body.proofOfPayment.mimeType || ''),
        String(body.proofOfPayment.base64Data)
      );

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
      const reference = /^RSI-\d{6}$/.test(providedRef) ? providedRef : generateEftReference();

      const created = await mutateStore((state) => {
        const blocked = state.blockedSlots.some(
          (b) => b.artistId === artistId && b.slotDate === slotDate && b.slotTime === slotTime
        );
        if (blocked) {
          throw new Error('SLOT_UNAVAILABLE');
        }
        const collision = state.bookings.some(
          (b) =>
            b.slotKey === slotKey &&
            (b.status === 'confirmed' || b.status === 'pending_verification')
        );
        if (collision) {
          throw new Error('SLOT_UNAVAILABLE');
        }

        const now = new Date().toISOString();
        const uniqueRef = state.bookings.some((b) => b.reference === reference)
          ? generateEftReference()
          : reference;

        const record: BookingRecord = {
          id: crypto.randomUUID(),
          reference: uniqueRef,
          artistId: artist.id,
          artistName: artist.name,
          styleId: style.id,
          styleName: style.name,
          slotDate,
          slotTime,
          slotKey,
          depositZar: style.depositZar,
          clientName,
          clientEmail,
          clientPhone,
          placement,
          storyNotes,
          status: 'pending_verification',
          rejectionReason: null,
          proofOfPayment: proofMeta,
          referencePhoto: refMeta,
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
          action: 'booking_created',
          details: `Manual EFT booking submitted for ${slotDate} at ${slotTime} (${style.name}, R${style.depositZar}). POP uploaded: ${proofMeta.originalName}.`,
          createdAt: now,
        });
        return record;
      });

      res.status(201).json({
        reference: created.reference,
        status: created.status,
        slotDate: created.slotDate,
        slotTime: created.slotTime,
        depositZar: created.depositZar,
        verificationWindow: BUSINESS_CONFIG.bookingPolicy.verificationWindow,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to submit booking.';
      if (msg === 'SLOT_UNAVAILABLE') {
        res.status(409).json({
          error: 'That time slot was just reserved or blocked. Please choose another available slot.',
        });
        return;
      }
      res.status(400).json({ error: msg });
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
      list = list.filter((b) => b.status === statusFilter);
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
      pending_verification: state.bookings.filter((b) => b.status === 'pending_verification').length,
      confirmed: state.bookings.filter((b) => b.status === 'confirmed').length,
      rejected: state.bookings.filter((b) => b.status === 'rejected').length,
      cancelled: state.bookings.filter((b) => b.status === 'cancelled').length,
      pendingTotalZar: state.bookings
        .filter((b) => b.status === 'pending_verification')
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

    const auditLogs = state.auditLogs.filter(
      (log) => log.bookingId === booking.id || log.bookingReference === booking.reference
    );

    res.json({
      ...toAdminView(booking),
      proofSignedUrl,
      referenceSignedUrl,
      auditLogs,
    });
  });

  // --- ADMIN API: Approve / Reject / Cancel with Immutable Audit Log ---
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
              ? 'eft_approved'
              : decision === 'rejected'
              ? 'eft_rejected'
              : 'booking_cancelled',
          details:
            decision === 'confirmed'
              ? `Approved manual EFT deposit (R${booking.depositZar}) and confirmed slot ${booking.slotDate} ${booking.slotTime}.`
              : `${decision === 'rejected' ? 'Rejected' : 'Cancelled'} booking. Reason: ${reason}`,
          createdAt: now,
        });

        return booking;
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
    if (!(BUSINESS_CONFIG.slotSchedule as readonly string[]).includes(slotTime)) {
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
      'Deposit (ZAR)',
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
          b.depositZar,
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
        const html = injectSsrHtml(transformed, pathname, getBaseUrl(req), profile);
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
      const html = injectSsrHtml(template, pathname, getBaseUrl(req), profile);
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
