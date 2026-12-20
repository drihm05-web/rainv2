import type {
  AdminBookingDetail,
  AdminBookingView,
  AuditLogEntry,
  AuthStatusResponse,
  AvailableSlotsResponse,
  BlockedSlot,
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

export interface SubmitBookingPayload {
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
  proofOfPayment: {
    name: string;
    mimeType: string;
    base64Data: string;
  };
  referencePhoto?: {
    name: string;
    mimeType: string;
    base64Data: string;
  } | null;
}

export interface SubmitBookingResponse {
  reference: string;
  status: string;
  slotDate: string;
  slotTime: string;
  depositZar: number;
  verificationWindow: string;
}

export async function submitManualEftBooking(
  payload: SubmitBookingPayload
): Promise<SubmitBookingResponse> {
  const res = await fetch('/api/bookings', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    body: JSON.stringify(payload),
  });
  return readJson<SubmitBookingResponse>(res);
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

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
  return readJson<AuthStatusResponse>(res);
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
  return readJson(res);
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
  return readJson(res);
}

export async function logoutAdmin(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    headers: MUTATION_HEADERS,
    credentials: 'same-origin',
  });
}

export interface AdminBookingsResponse {
  items: AdminBookingView[];
  total: number;
  page: number;
  pageSize: number;
  counts: {
    all: number;
    pending_verification: number;
    confirmed: number;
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
