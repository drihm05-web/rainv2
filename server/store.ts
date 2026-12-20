import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogEntry,
  BlockedSlot,
  BookingRecord,
  GoogleBusinessProfileData,
  UploadedFileMeta,
} from '../src/types/studio.ts';
import { BUSINESS_CONFIG } from '../src/config/business.ts';

export interface AdminCredentialRecord {
  email: string;
  passwordHash: string; // scrypt salt:derived
  role: 'admin' | 'artist';
  claimedAt: string;
}

export interface StoreState {
  admin: AdminCredentialRecord | null;
  bookings: BookingRecord[];
  blockedSlots: BlockedSlot[];
  auditLogs: AuditLogEntry[];
  gbpSnapshot: Partial<GoogleBusinessProfileData> | null;
  googleProfileCache: {
    data: GoogleBusinessProfileData;
    expiresAt: number;
  } | null;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_FILE = path.join(DATA_DIR, 'studio-store.json');
const PRIVATE_UPLOADS_DIR = path.resolve(process.cwd(), '.private_uploads');
export const PROOFS_DIR = path.join(PRIVATE_UPLOADS_DIR, 'proofs-of-payment');
export const REFS_DIR = path.join(PRIVATE_UPLOADS_DIR, 'booking-references');

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PROOFS_DIR, { recursive: true });
  fs.mkdirSync(REFS_DIR, { recursive: true });
}

function defaultState(): StoreState {
  return {
    admin: null,
    bookings: [],
    blockedSlots: [],
    auditLogs: [],
    gbpSnapshot: null,
    googleProfileCache: null,
  };
}

let cachedState: StoreState | null = null;
let writeQueue: Promise<void> = Promise.resolve();

export function loadStore(): StoreState {
  ensureDirs();
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreState>;
      cachedState = {
        admin: parsed.admin ?? null,
        bookings: Array.isArray(parsed.bookings) ? parsed.bookings : [],
        blockedSlots: Array.isArray(parsed.blockedSlots) ? parsed.blockedSlots : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        gbpSnapshot: parsed.gbpSnapshot ?? null,
        googleProfileCache: parsed.googleProfileCache ?? null,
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

// Ephemeral session secret fallback (never hardcoded)
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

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

// Short-lived signed file URLs (valid for 5 minutes)
export interface FileTokenPayload {
  bucket: 'proofs-of-payment' | 'booking-references';
  storedName: string;
  originalName: string;
  mimeType: string;
  exp: number;
}

export function signFileToken(
  bucket: FileTokenPayload['bucket'],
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
      payload.bucket !== 'booking-references'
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
  bucket: FileTokenPayload['bucket'],
  storedName: string
): string | null {
  const baseDir = bucket === 'proofs-of-payment' ? PROOFS_DIR : REFS_DIR;
  const resolved = path.resolve(baseDir, path.basename(storedName));
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

// Strict magic-byte validation for PDF, JPEG, PNG
export function detectVerifiedMime(buffer: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (buffer.length < 8) return null;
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
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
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
  bucket: FileTokenPayload['bucket'],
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

export function generateEftReference(): string {
  const num = crypto.randomInt(100000, 999999);
  return `RSI-${num}`;
}

export function safeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}
