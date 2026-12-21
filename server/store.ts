import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogEntry,
  BlockedSlot,
  BookingRecord,
  DisclosureFormRecord,
  GoogleBusinessProfileData,
  HealedPhotoSubmission,
  UploadedFileMeta,
} from '../src/types/studio.ts';
import { BUSINESS_CONFIG } from '../src/config/business.ts';
import { DEFAULT_CMS_CONTENT } from '../src/config/defaultCms.ts';
import type { CmsContent } from '../src/types/cms.ts';
import { normalizeLoadedCms } from './cmsSanitize.ts';

export interface AdminCredentialRecord {
  email: string;
  passwordHash: string; // scrypt salt:derived
  role: 'admin' | 'artist';
  claimedAt: string;
}

export interface ClientAccountRecord {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string; // normalized lowercase
  dateOfBirth: string; // YYYY-MM-DD
  passwordHash: string; // scrypt salt:derived
  createdAt: string;
  updatedAt: string;
}

export interface StoreState {
  admin: AdminCredentialRecord | null;
  clientAccounts: ClientAccountRecord[];
  disclosures: DisclosureFormRecord[];
  healedSubmissions: HealedPhotoSubmission[];
  bookings: BookingRecord[];
  blockedSlots: BlockedSlot[];
  auditLogs: AuditLogEntry[];
  gbpSnapshot: Partial<GoogleBusinessProfileData> | null;
  googleProfileCache: {
    data: GoogleBusinessProfileData;
    expiresAt: number;
  } | null;
  cms: CmsContent;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_FILE = path.join(DATA_DIR, 'studio-store.json');
const PRIVATE_UPLOADS_DIR = path.resolve(process.cwd(), '.private_uploads');
export const PROOFS_DIR = path.join(PRIVATE_UPLOADS_DIR, 'proofs-of-payment');
export const REFS_DIR = path.join(PRIVATE_UPLOADS_DIR, 'booking-references');
export const RECEIPTS_DIR = path.join(PRIVATE_UPLOADS_DIR, 'final-receipts');
export const DISCLOSURES_DIR = path.join(PRIVATE_UPLOADS_DIR, 'disclosures');
export const HEALED_DIR = path.join(PRIVATE_UPLOADS_DIR, 'healed-submissions');
export const PUBLIC_MEDIA_DIR = path.join(DATA_DIR, 'public_media');

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PROOFS_DIR, { recursive: true });
  fs.mkdirSync(REFS_DIR, { recursive: true });
  fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
  fs.mkdirSync(DISCLOSURES_DIR, { recursive: true });
  fs.mkdirSync(HEALED_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_MEDIA_DIR, { recursive: true });
}

function defaultState(): StoreState {
  return {
    admin: null,
    clientAccounts: [],
    disclosures: [],
    healedSubmissions: [],
    bookings: [],
    blockedSlots: [],
    auditLogs: [],
    gbpSnapshot: null,
    googleProfileCache: null,
    cms: DEFAULT_CMS_CONTENT,
  };
}

let cachedState: StoreState | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function normalizeBookingRecord(raw: Partial<BookingRecord>): BookingRecord {
  const quotedTotalZar =
    typeof raw.quotedTotalZar === 'number' && Number.isFinite(raw.quotedTotalZar)
      ? raw.quotedTotalZar
      : null;
  const depositPercent =
    typeof raw.depositPercent === 'number' && raw.depositPercent > 0 ? raw.depositPercent : 50;
  const depositZar =
    typeof raw.depositZar === 'number' && Number.isFinite(raw.depositZar)
      ? raw.depositZar
      : quotedTotalZar !== null
      ? Math.round((quotedTotalZar * depositPercent) / 100)
      : 0;
  const finalBalanceZar =
    typeof raw.finalBalanceZar === 'number' && Number.isFinite(raw.finalBalanceZar)
      ? raw.finalBalanceZar
      : quotedTotalZar !== null
      ? Math.max(0, quotedTotalZar - depositZar)
      : 0;

  return {
    id: String(raw.id || crypto.randomUUID()),
    reference: String(raw.reference || generateEftReference()),
    artistId: String(raw.artistId || BUSINESS_CONFIG.artists[0].id),
    artistName: String(raw.artistName || BUSINESS_CONFIG.artists[0].name),
    styleId: String(raw.styleId || 'custom'),
    styleName: String(raw.styleName || 'Custom Design'),
    slotDate: String(raw.slotDate || ''),
    slotTime: String(raw.slotTime || ''),
    slotKey: String(raw.slotKey || `${raw.slotDate}T${raw.slotTime}|${raw.artistId}`),
    quotedTotalZar,
    depositPercent,
    depositZar,
    finalBalanceZar,
    quoteNotes: String(raw.quoteNotes || ''),
    quotedAt: raw.quotedAt ?? null,
    quotedBy: raw.quotedBy ?? null,
    clientAcceptedAt: raw.clientAcceptedAt ?? null,
    clientDeclinedReason: raw.clientDeclinedReason ?? null,
    clientId: raw.clientId ?? null,
    clientName: String(raw.clientName || ''),
    clientEmail: String(raw.clientEmail || ''),
    clientPhone: String(raw.clientPhone || ''),
    placement: String(raw.placement || ''),
    storyNotes: String(raw.storyNotes || ''),
    status: raw.status || 'awaiting_quotation',
    rejectionReason: raw.rejectionReason ?? null,
    proofOfPayment: raw.proofOfPayment ?? null,
    referencePhoto: raw.referencePhoto ?? null,
    finalBalanceReceipt: raw.finalBalanceReceipt ?? null,
    completedAt: raw.completedAt ?? null,
    finalBalancePaidAt: raw.finalBalancePaidAt ?? null,
    finalBalanceMethod: raw.finalBalanceMethod ?? null,
    finalBalanceStatus:
      raw.finalBalanceStatus ??
      (raw.status === 'completed'
        ? 'paid'
        : raw.finalBalanceReceipt
        ? 'pending_verification'
        : 'unpaid'),
    finalBalanceNotes: String(raw.finalBalanceNotes || ''),
    googleCalendarEventId: raw.googleCalendarEventId ?? null,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
    verifiedAt: raw.verifiedAt ?? null,
    verifiedBy: raw.verifiedBy ?? null,
  };
}

export function loadStore(): StoreState {
  ensureDirs();
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreState>;
      cachedState = {
        admin: parsed.admin ?? null,
        clientAccounts: Array.isArray(parsed.clientAccounts) ? parsed.clientAccounts : [],
        disclosures: Array.isArray(parsed.disclosures) ? parsed.disclosures : [],
        healedSubmissions: Array.isArray(parsed.healedSubmissions) ? parsed.healedSubmissions : [],
        bookings: Array.isArray(parsed.bookings)
          ? parsed.bookings.map((b) => normalizeBookingRecord(b))
          : [],
        blockedSlots: Array.isArray(parsed.blockedSlots) ? parsed.blockedSlots : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        gbpSnapshot: parsed.gbpSnapshot ?? null,
        googleProfileCache: parsed.googleProfileCache ?? null,
        cms: parsed.cms ? normalizeLoadedCms(parsed.cms) : DEFAULT_CMS_CONTENT,
      };
      return cachedState;
    }
  } catch {
    // Corrupted store resets cleanly to empty state
  }
  cachedState = defaultState();
  return cachedState;
}

export async function mutateStore<T>(fn: (state: StoreState) => T | Promise<T>): Promise<T> {
  let result!: T;
  const task = writeQueue.then(async () => {
    const state = loadStore();
    result = await fn(state);
    ensureDirs();
    const tmpFile = `${STORE_FILE}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpFile, STORE_FILE);
  });
  writeQueue = task.catch(() => {
    // keep queue alive after errors
  });
  await task;
  return result;
}

// Password hashing via scrypt
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

// Persisted random fallback when SESSION_SECRET env var is unset (prevents logouts on dev server restart)
function resolveSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  ensureDirs();
  const secretFile = path.join(DATA_DIR, '.session-secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    // fall through to regenerate
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  } catch {
    // keep in memory if disk write fails
  }
  return generated;
}

const SESSION_SECRET = resolveSessionSecret();

export interface SessionPayload {
  email: string;
  role: 'admin' | 'artist';
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>, ttlHours = 12): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + ttlHours * 60 * 60 * 1000,
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest()
  );
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest()
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as SessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!parsed.email || (parsed.role !== 'admin' && parsed.role !== 'artist')) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface ClientSessionPayload {
  clientId: string;
  email: string;
  exp: number;
}

export function signClientSessionToken(
  payload: Omit<ClientSessionPayload, 'exp'>,
  ttlDays = 14
): string {
  const fullPayload: ClientSessionPayload = {
    ...payload,
    exp: Date.now() + ttlDays * 24 * 60 * 60 * 1000,
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`client:${encoded}`).digest()
  );
  return `${encoded}.${sig}`;
}

export function verifyClientSessionToken(
  token: string | undefined | null
): ClientSessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`client:${encoded}`).digest()
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as ClientSessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!parsed.clientId || !parsed.email) return null;
    return parsed;
  } catch {
    return null;
  }
}

// Single-use password reset tokens bound to the user's current passwordHash fingerprint
export interface ClientPasswordResetPayload {
  clientId: string;
  email: string;
  pwfp: string;
  exp: number;
}

export function fingerprintPasswordHash(passwordHash: string): string {
  return crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 16);
}

export function signClientPasswordResetToken(
  payload: { clientId: string; email: string; passwordHash: string },
  ttlMinutes = 30
): string {
  const fullPayload: ClientPasswordResetPayload = {
    clientId: payload.clientId,
    email: payload.email.toLowerCase(),
    pwfp: fingerprintPasswordHash(payload.passwordHash),
    exp: Date.now() + ttlMinutes * 60 * 1000,
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`reset:${encoded}`).digest()
  );
  return `${encoded}.${sig}`;
}

export function verifyClientPasswordResetToken(
  token: string | undefined | null
): ClientPasswordResetPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`reset:${encoded}`).digest()
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as ClientPasswordResetPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!parsed.clientId || !parsed.email || !parsed.pwfp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export type PrivateBucket =
  | 'proofs-of-payment'
  | 'booking-references'
  | 'final-receipts'
  | 'disclosures'
  | 'healed-submissions';

// Short-lived signed file URLs (valid for 5 minutes)
export interface FileTokenPayload {
  bucket: PrivateBucket;
  storedName: string;
  originalName: string;
  mimeType: string;
  exp: number;
}

export function signFileToken(
  bucket: PrivateBucket,
  file: UploadedFileMeta,
  ttlMinutes = 5
): string {
  const payload: FileTokenPayload = {
    bucket,
    storedName: file.storedName,
    originalName: file.originalName,
    mimeType: file.mimeType,
    exp: Date.now() + ttlMinutes * 60 * 1000,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`file:${encoded}`).digest()
  );
  return `${encoded}.${sig}`;
}

export function verifyFileToken(token: string): FileTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SECRET).update(`file:${encoded}`).digest()
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(encoded)) as FileTokenPayload;
    if (!payload.exp || Date.now() > payload.exp) return null;
    if (
      payload.bucket !== 'proofs-of-payment' &&
      payload.bucket !== 'booking-references' &&
      payload.bucket !== 'final-receipts' &&
      payload.bucket !== 'disclosures' &&
      payload.bucket !== 'healed-submissions'
    ) {
      return null;
    }
    if (!payload.storedName || payload.storedName.includes('/') || payload.storedName.includes('\\')) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function resolvePrivateFilePath(
  bucket: PrivateBucket,
  storedName: string
): string | null {
  const baseDir =
    bucket === 'proofs-of-payment'
      ? PROOFS_DIR
      : bucket === 'final-receipts'
      ? RECEIPTS_DIR
      : bucket === 'disclosures'
      ? DISCLOSURES_DIR
      : bucket === 'healed-submissions'
      ? HEALED_DIR
      : REFS_DIR;
  const resolved = path.resolve(baseDir, path.basename(storedName));
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

export function publishPrivateImageToPublicMedia(
  bucket: PrivateBucket,
  storedName: string
): { url: string; storedName: string } {
  ensureDirs();
  const srcPath = resolvePrivateFilePath(bucket, storedName);
  if (!srcPath || !fs.existsSync(srcPath)) {
    throw new Error('Source image file not found.');
  }
  const buffer = fs.readFileSync(srcPath);
  const verifiedMime = detectPublicMediaMime(buffer);
  if (!verifiedMime || !verifiedMime.startsWith('image/')) {
    throw new Error('Only authentic JPG, PNG, or WebP images can be published to the gallery.');
  }
  const ext =
    verifiedMime === 'image/png' ? '.png' : verifiedMime === 'image/webp' ? '.webp' : '.jpg';
  const pubName = `${crypto.randomUUID()}${ext}`;
  const target = path.resolve(PUBLIC_MEDIA_DIR, path.basename(pubName));
  if (!target.startsWith(PUBLIC_MEDIA_DIR + path.sep)) {
    throw new Error('Invalid destination media path.');
  }
  fs.writeFileSync(target, buffer);
  return { url: `/api/media/${pubName}`, storedName: pubName };
}

// Strict magic-byte validation for PDF, JPEG, PNG
export function detectVerifiedMime(buffer: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (buffer.length < 8) return null;
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  return null;
}

export function savePrivateUpload(
  bucket: PrivateBucket,
  originalName: string,
  declaredMime: string,
  base64Data: string
): UploadedFileMeta {
  ensureDirs();
  const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] ?? '' : base64Data;
  const buffer = Buffer.from(cleanBase64, 'base64');

  if (buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes) {
    throw new Error(`File exceeds maximum size of ${BUSINESS_CONFIG.bookingPolicy.maxFileSizeLabel}.`);
  }

  const verifiedMime = detectVerifiedMime(buffer);
  if (!verifiedMime) {
    throw new Error('Invalid file format. Only authentic PDF, JPG, or PNG files are accepted.');
  }
  if (declaredMime && verifiedMime !== declaredMime) {
    throw new Error('File content does not match the declared file type.');
  }

  const ext =
    verifiedMime === 'application/pdf'
      ? '.pdf'
      : verifiedMime === 'image/png'
      ? '.png'
      : '.jpg';

  const storedName = `${crypto.randomUUID()}${ext}`;
  const targetPath = resolvePrivateFilePath(bucket, storedName);
  if (!targetPath) {
    throw new Error('Invalid upload target path.');
  }
  fs.writeFileSync(targetPath, buffer);

  const safeOriginal = path
    .basename(originalName || `upload${ext}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);

  return {
    storedName,
    originalName: safeOriginal || `upload${ext}`,
    mimeType: verifiedMime,
    sizeBytes: buffer.length,
    uploadedAt: new Date().toISOString(),
  };
}

export function detectPublicMediaMime(
  buffer: Buffer
): 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/webm' | 'application/pdf' | null {
  if (buffer.length < 12) return null;
  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // PNG
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  // PDF: %PDF-
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  // MP4: ....ftyp
  if (
    buffer[4] === 0x66 &&
    buffer[5] === 0x74 &&
    buffer[6] === 0x79 &&
    buffer[7] === 0x70
  ) {
    return 'video/mp4';
  }
  // WebM: 1A 45 DF A3
  if (
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return 'video/webm';
  }
  return null;
}

export function savePublicMediaUpload(
  base64Data: string,
  originalName = 'media'
): { url: string; mimeType: string; storedName: string; originalName: string; kind: 'image' | 'video' | 'pdf' } {
  ensureDirs();
  const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] ?? '' : base64Data;
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0) throw new Error('Uploaded file is empty.');
  const verifiedMime = detectPublicMediaMime(buffer);
  if (!verifiedMime) {
    throw new Error('Only authentic JPG, PNG, WebP images, MP4/WebM videos, or PDF documents are allowed.');
  }
  const maxBytes = verifiedMime.startsWith('video/')
    ? 20 * 1024 * 1024
    : verifiedMime === 'application/pdf'
    ? 10 * 1024 * 1024
    : 5 * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw new Error(
      verifiedMime.startsWith('video/')
        ? 'Video must be 20 MB or smaller.'
        : verifiedMime === 'application/pdf'
        ? 'PDF must be 10 MB or smaller.'
        : 'Image must be 5 MB or smaller.'
    );
  }
  const ext =
    verifiedMime === 'image/png'
      ? '.png'
      : verifiedMime === 'image/webp'
      ? '.webp'
      : verifiedMime === 'video/mp4'
      ? '.mp4'
      : verifiedMime === 'video/webm'
      ? '.webm'
      : verifiedMime === 'application/pdf'
      ? '.pdf'
      : '.jpg';
  const storedName = `${crypto.randomUUID()}${ext}`;
  const target = path.resolve(PUBLIC_MEDIA_DIR, path.basename(storedName));
  if (!target.startsWith(PUBLIC_MEDIA_DIR + path.sep)) {
    throw new Error('Invalid media path.');
  }
  fs.writeFileSync(target, buffer);
  const safeOriginal = path
    .basename(originalName || `media${ext}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  return {
    url: `/api/media/${storedName}`,
    mimeType: verifiedMime,
    storedName,
    originalName: safeOriginal || `media${ext}`,
    kind: verifiedMime.startsWith('video/')
      ? 'video'
      : verifiedMime === 'application/pdf'
      ? 'pdf'
      : 'image',
  };
}

export function resolvePublicMediaPath(fileName: string): string | null {
  const safe = path.basename(fileName);
  if (!/^[a-f0-9-]+\.(jpg|png|webp|mp4|webm|pdf)$/i.test(safe)) return null;
  const resolved = path.resolve(PUBLIC_MEDIA_DIR, safe);
  if (!resolved.startsWith(PUBLIC_MEDIA_DIR + path.sep)) return null;
  return resolved;
}

export function generateEftReference(): string {
  const num = crypto.randomInt(100000, 999999);
  return `Tattoo-${num}`;
}

export function safeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}
