import type {
  AdminBookingDetail,
  AdminBookingView,
  AuditLogEntry,
  AuthStatusResponse,
  AvailableSlotsResponse,
  BlockedSlot,
  ClientBookingStatusView,
} from '../types/studio.ts';

const MUTATION_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'RainSmilesStudio',
};

async function readJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      (data as { error?: string })?.error || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchAvailableSlots(
  date: string,
  artistId: string
): Promise<AvailableSlotsResponse> {
  const params = new URLSearchParams({ date, artistId });
  const res = await fetch(`/api/slots?${params.toString()}`);
  return readJson<AvailableSlotsResponse>(res);
}

export interface SubmitBookingRequestPayload {
  reference: string;
  artistId: string;
  styleId: string;
  slotDate: string;
  slotTime: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  placement: string;
  storyNotes: string;
  referencePhoto?: {
    name: string;
    mimeType: string;
    base64Data: string;
  } | null;
}

export interface SubmitBookingRequestResponse {
  reference: string;
  status: string;
  slotDate: string;
  slotTime: string;
  depositPercent: number;
  trackingUrl: string;
  notificationChannel?: string;
}

/** Step 1: Submit booking request WITHOUT proof of payment (awaiting quotation). */
export async function submitBookingRequest(
  payload: SubmitBookingRequestPayload
): Promise<SubmitBookingRequestResponse> {
  const res = await fetch('/api/bookings', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    body: JSON.stringify(payload),
  });
  return readJson<SubmitBookingRequestResponse>(res);
}

/** Private client tracking lookup by Tattoo-XXXXXX reference + matching booking email (or authenticated session). */
export async function fetchBookingByReference(
  reference: string,
  email?: string
): Promise<ClientBookingStatusView> {
  const headers: Record<string, string> = {};
  if (email && email.trim()) {
    headers['X-Booking-Email'] = email.trim().toLowerCase();
  }
  const res = await fetch(`/api/bookings/${encodeURIComponent(reference.trim())}`, {
    credentials: 'same-origin',
    headers,
  });
  return readJson<ClientBookingStatusView>(res);
}

/** Step 3: Client accepts or declines the issued quotation. */
export async function respondToQuote(
  reference: string,
  action: 'accept' | 'decline',
  reason?: string,
  clientEmail?: string
): Promise<ClientBookingStatusView> {
  const res = await fetch(`/api/bookings/${encodeURIComponent(reference.trim())}/respond`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: MUTATION_HEADERS,
    body: JSON.stringify({
      action,
      reason,
      ...(clientEmail && clientEmail.trim() ? { clientEmail: clientEmail.trim().toLowerCase() } : {}),
    }),
  });
  return readJson<ClientBookingStatusView>(res);
}

/** Step 4: Client uploads 50% deposit EFT proof of payment after accepting quote. */
export async function uploadDepositProof(
  reference: string,
  proofOfPayment: { name: string; mimeType: string; base64Data: string },
  clientEmail?: string
): Promise<ClientBookingStatusView> {
  const res = await fetch(`/api/bookings/${encodeURIComponent(reference.trim())}/proof`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: MUTATION_HEADERS,
    body: JSON.stringify({
      proofOfPayment,
      ...(clientEmail && clientEmail.trim() ? { clientEmail: clientEmail.trim().toLowerCase() } : {}),
    }),
  });
  return readJson<ClientBookingStatusView>(res);
}

export async function saveConsentPreference(level: 'essential' | 'all'): Promise<void> {
  await fetch('/api/consent', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ level }),
  }).catch(() => {});
}

// --- Auth & Admin APIs ---

const AUTH_STATUS_CACHE_TTL_MS = 5000;
let cachedAuthStatus: { value: AuthStatusResponse; expiresAt: number } | null = null;
let inflightAuthStatus: Promise<AuthStatusResponse> | null = null;

export function invalidateAuthStatusCache(): void {
  cachedAuthStatus = null;
  inflightAuthStatus = null;
}

export async function fetchAuthStatus(forceRefresh = false): Promise<AuthStatusResponse> {
  if (!forceRefresh && cachedAuthStatus && Date.now() < cachedAuthStatus.expiresAt) {
    return cachedAuthStatus.value;
  }
  if (!forceRefresh && inflightAuthStatus) {
    return inflightAuthStatus;
  }
  const req = fetch('/api/auth/status', { credentials: 'same-origin' })
    .then((res) => readJson<AuthStatusResponse>(res))
    .then((value) => {
      cachedAuthStatus = { value, expiresAt: Date.now() + AUTH_STATUS_CACHE_TTL_MS };
      return value;
    })
    .finally(() => {
      if (inflightAuthStatus === req) inflightAuthStatus = null;
    });
  inflightAuthStatus = req;
  return req;
}

export async function setupAdminAccount(
  email: string,
  password: string
): Promise<{ ok: boolean; email: string; role: string }> {
  const res = await fetch('/api/auth/setup', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ email, password }),
  });
  const data = await readJson<{ ok: boolean; email: string; role: string }>(res);
  invalidateAuthStatusCache();
  return data;
}

export async function loginAdmin(
  email: string,
  password: string
): Promise<{ ok: boolean; email: string; role: string }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ email, password }),
  });
  const data = await readJson<{ ok: boolean; email: string; role: string }>(res);
  invalidateAuthStatusCache();
  return data;
}

export async function logoutAdmin(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  invalidateAuthStatusCache();
}

export interface AdminBookingsResponse {
  items: AdminBookingView[];
  total: number;
  page: number;
  pageSize: number;
  counts: {
    all: number;
    awaiting_quotation: number;
    quoted: number;
    accepted: number;
    deposit_pending_verification: number;
    confirmed: number;
    completed: number;
    rejected: number;
    cancelled: number;
    pendingTotalZar: number;
  };
}

export async function fetchAdminBookings(params: {
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<AdminBookingsResponse> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.search) qs.set('search', params.search);
  if (params.page) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));
  const res = await fetch(`/api/admin/bookings?${qs.toString()}`, {
    credentials: 'same-origin',
  });
  return readJson<AdminBookingsResponse>(res);
}

export async function fetchAdminBookingDetail(id: string): Promise<AdminBookingDetail> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}`, {
    credentials: 'same-origin',
  });
  return readJson<AdminBookingDetail>(res);
}

/** Step 2: Admin issues quotation (50% deposit auto-calculated server-side). */
export async function issueAdminQuote(
  id: string,
  quotedTotalZar: number,
  quoteNotes: string
): Promise<AdminBookingView> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}/quote`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ quotedTotalZar, quoteNotes }),
  });
  return readJson<AdminBookingView>(res);
}

/** Step 5: Admin approves 50% deposit or rejects/cancels with reason. */
export async function verifyBookingDecision(
  id: string,
  decision: 'confirmed' | 'rejected' | 'cancelled',
  reason: string
): Promise<AdminBookingView> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ decision, reason }),
  });
  return readJson<AdminBookingView>(res);
}

/** Delete a booking record (e.g., clearing test bookings and freeing up time slots). */
export async function deleteAdminBooking(
  id: string
): Promise<{ ok: boolean; id: string; reference: string }> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  return readJson<{ ok: boolean; id: string; reference: string }>(res);
}

/** Step 6: Admin marks session completed and records final 50% balance paid. */
export async function completeBookingSession(
  id: string,
  payload: {
    method: 'eft' | 'cash';
    notes: string;
    receipt?: { name: string; mimeType: string; base64Data: string } | null;
  }
): Promise<AdminBookingView> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return readJson<AdminBookingView>(res);
}

export async function fetchBlockedSlots(): Promise<{ items: BlockedSlot[] }> {
  const res = await fetch('/api/admin/slots/blocked', { credentials: 'same-origin' });
  return readJson<{ items: BlockedSlot[] }>(res);
}

export async function blockStudioSlot(payload: {
  artistId: string;
  slotDate: string;
  slotTime: string;
  reason: string;
}): Promise<BlockedSlot> {
  const res = await fetch('/api/admin/slots/block', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return readJson<BlockedSlot>(res);
}

export async function unblockStudioSlot(id: string): Promise<void> {
  const res = await fetch(`/api/admin/slots/block/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  await readJson(res);
}

export async function fetchAuditLogs(
  page = 1
): Promise<{ items: AuditLogEntry[]; total: number; page: number; pageSize: number }> {
  const res = await fetch(`/api/admin/audit-logs?page=${page}&pageSize=40`, {
    credentials: 'same-origin',
  });
  return readJson(res);
}

export async function fetchAdminCms<T>(): Promise<T> {
  const res = await fetch('/api/admin/cms', {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  return readJson<T>(res);
}

export async function saveAdminCms<T>(cms: T): Promise<T> {
  const res = await fetch('/api/admin/cms', {
    method: 'PUT',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(cms),
  });
  return readJson<T>(res);
}

export async function recoverAdminCmsMedia<T>(): Promise<{
  restoredCount: number;
  restoredKeys: string[];
  stillMissingKeys: string[];
  checkedSnapshots: number;
  cms: T;
}> {
  const res = await fetch('/api/admin/cms/recover-media', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  return readJson(res);
}

export async function uploadAdminMedia(
  base64Data: string,
  originalName?: string
): Promise<{ url: string; mimeType?: string; originalName?: string; kind?: string }> {
  const res = await fetch('/api/admin/media', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ base64Data, originalName }),
  });
  return readJson(res);
}

export interface AiCaptionResult {
  title: string;
  category: string;
  alt: string;
  description: string;
  fallback?: boolean;
}

export async function requestAiCaption(
  imageBase64: string,
  categories: string[],
  originalName?: string
): Promise<AiCaptionResult> {
  const fallbackCategory = categories.includes('Main') ? 'Main' : categories[0] || 'Main';
  const fallback: AiCaptionResult = {
    title: 'Custom Tattoo Artwork',
    category: fallbackCategory,
    alt: 'Custom tattoo design by RainSmiles Ink Midrand',
    description:
      'Custom tattoo artwork crafted at RainSmiles Ink in Midrand, Johannesburg. Reach out for a consultation to plan your next piece.',
    fallback: true,
  };
  try {
    const res = await fetch('/api/ai-caption', {
      method: 'POST',
      headers: MUTATION_HEADERS,
      credentials: 'same-origin',
      body: JSON.stringify({ imageBase64, categories, originalName }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as Partial<AiCaptionResult>;
    return {
      title: String(data.title || '').trim() || fallback.title,
      category:
        data.category && categories.includes(data.category)
          ? data.category
          : fallbackCategory,
      alt: String(data.alt || '').trim() || fallback.alt,
      description: String(data.description || '').trim() || fallback.description,
      fallback: Boolean(data.fallback),
    };
  } catch {
    return fallback;
  }
}

// --- Client Account Auth & Portal APIs ---

export interface ClientRegisterPayload {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  dateOfBirth: string;
  password: string;
}

export async function fetchClientAuthStatus(): Promise<
  import('../types/studio.ts').ClientAuthStatusResponse
> {
  const res = await fetch('/api/client/auth/status', { credentials: 'same-origin' });
  return readJson(res);
}

export async function registerClientAccount(
  payload: ClientRegisterPayload
): Promise<import('../types/studio.ts').ClientAuthStatusResponse> {
  const res = await fetch('/api/client/auth/register', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return readJson(res);
}

export async function loginClientAccount(
  email: string,
  password: string
): Promise<import('../types/studio.ts').ClientAuthStatusResponse> {
  const res = await fetch('/api/client/auth/login', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ email, password }),
  });
  return readJson(res);
}

export async function logoutClientAccount(): Promise<void> {
  await fetch('/api/client/auth/logout', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
}

export async function requestClientPasswordReset(
  email: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/client/auth/forgot-password', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ email }),
  });
  return readJson(res);
}

export async function confirmClientPasswordReset(
  token: string,
  newPassword: string
): Promise<import('../types/studio.ts').ClientAuthStatusResponse> {
  const res = await fetch('/api/client/auth/reset-password', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ token, newPassword }),
  });
  return readJson(res);
}

export async function fetchClientBookings(): Promise<{
  bookings: ClientBookingStatusView[];
  disclosures: import('../types/studio.ts').DisclosureFormRecord[];
}> {
  const res = await fetch('/api/client/bookings', { credentials: 'same-origin' });
  return readJson(res);
}

export async function uploadFinalBalanceProof(
  reference: string,
  proofOfPayment: { name: string; mimeType: string; base64Data: string },
  clientEmail?: string
): Promise<ClientBookingStatusView> {
  const res = await fetch(
    `/api/bookings/${encodeURIComponent(reference.trim())}/final-proof`,
    {
      method: 'POST',
      headers: MUTATION_HEADERS,
      credentials: 'same-origin',
      body: JSON.stringify({
        proofOfPayment,
        ...(clientEmail && clientEmail.trim() ? { clientEmail: clientEmail.trim().toLowerCase() } : {}),
      }),
    }
  );
  return readJson<ClientBookingStatusView>(res);
}

export async function acknowledgeDisclosureForm(
  id: string,
  payload: {
    signatureName: string;
    attestedConsent: boolean;
    signatureDataUrl?: string | null;
    signedFields?: import('../types/studio.ts').DisclosureSignedFields | null;
  }
): Promise<import('../types/studio.ts').DisclosureFormRecord> {
  const res = await fetch(`/api/client/disclosures/${encodeURIComponent(id)}/acknowledge`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return readJson(res);
}

export async function uploadClientSignedDisclosure(
  id: string,
  signedDocument: { name: string; mimeType: string; base64Data: string }
): Promise<import('../types/studio.ts').DisclosureFormRecord> {
  const res = await fetch(`/api/client/disclosures/${encodeURIComponent(id)}/upload-signed`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ signedDocument }),
  });
  return readJson(res);
}

// --- Admin Disclosures, Notification Email & Calendar Link ---

export async function sendAdminDisclosureForm(
  bookingId: string,
  payload: {
    title: string;
    instructions: string;
    useStudioConsentPdf?: boolean;
    requiresBeforeSession?: boolean;
    fileUrl?: string;
    fileName?: string;
  }
): Promise<import('../types/studio.ts').DisclosureFormRecord> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(bookingId)}/disclosures`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return readJson(res);
}

export async function uploadAdminSignedDisclosure(
  id: string,
  signedDocument: { name: string; mimeType: string; base64Data: string }
): Promise<import('../types/studio.ts').DisclosureFormRecord> {
  const res = await fetch(`/api/admin/disclosures/${encodeURIComponent(id)}/upload-signed`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ signedDocument }),
  });
  return readJson(res);
}

export async function deleteAdminDisclosureForm(id: string): Promise<void> {
  const res = await fetch(`/api/admin/disclosures/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  await readJson(res);
}

export async function linkGoogleCalendarEvent(
  bookingId: string,
  googleCalendarEventId: string
): Promise<AdminBookingView> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(bookingId)}/calendar-event`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ googleCalendarEventId }),
  });
  return readJson<AdminBookingView>(res);
}

export async function fetchAdminNotificationSettings(): Promise<{
  adminNotificationEmail: string;
  emailRelayConfigured: boolean;
  relayProvider: 'webhook' | 'resend' | 'in_app_only';
}> {
  const res = await fetch('/api/admin/settings/notifications', { credentials: 'same-origin' });
  return readJson(res);
}

export async function saveAdminNotificationEmail(
  adminNotificationEmail: string
): Promise<{ adminNotificationEmail: string; emailRelayConfigured: boolean }> {
  const res = await fetch('/api/admin/settings/notification-email', {
    method: 'PUT',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ adminNotificationEmail }),
  });
  return readJson(res);
}

export async function sendAdminTestEmail(email?: string): Promise<{
  ok: boolean;
  channel: string;
  recipient: string;
  error?: string;
}> {
  const res = await fetch('/api/admin/settings/test-email', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(email ? { email } : {}),
  });
  return readJson(res);
}

// --- Resend Reminders & Healed Tattoo Photos ---

export async function resendAdminQuote(
  bookingId: string
): Promise<{ ok: boolean; channel: string; error: string | null }> {
  const res = await fetch(`/api/admin/bookings/${encodeURIComponent(bookingId)}/resend-quote`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  return readJson(res);
}

export async function resendAdminDisclosure(
  disclosureId: string
): Promise<{ ok: boolean; channel: string; error: string | null }> {
  const res = await fetch(`/api/admin/disclosures/${encodeURIComponent(disclosureId)}/resend`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  return readJson(res);
}

export async function fetchClientHealedPhotos(): Promise<{
  items: import('../types/studio.ts').HealedPhotoSubmission[];
}> {
  const res = await fetch('/api/client/healed-photos', { credentials: 'same-origin' });
  return readJson(res);
}

export async function submitClientHealedPhoto(payload: {
  photo: { name: string; mimeType: string; base64Data: string };
  title: string;
  timeframe: string;
  caption: string;
  bookingReference: string;
}): Promise<import('../types/studio.ts').HealedPhotoSubmission> {
  const res = await fetch('/api/client/healed-photos', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return readJson(res);
}

export async function fetchAdminHealedPhotos(): Promise<{
  items: import('../types/studio.ts').HealedPhotoSubmission[];
}> {
  const res = await fetch('/api/admin/healed-photos', { credentials: 'same-origin' });
  return readJson(res);
}

export async function publishAdminHealedPhoto(
  id: string,
  payload: { title?: string; timeframe?: string; caption?: string }
): Promise<import('../types/studio.ts').HealedPhotoSubmission> {
  const res = await fetch(`/api/admin/healed-photos/${encodeURIComponent(id)}/publish`, {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return readJson(res);
}

export async function deleteAdminHealedPhoto(id: string): Promise<void> {
  const res = await fetch(`/api/admin/healed-photos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
  await readJson(res);
}


