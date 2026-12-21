import type { AdminBookingView } from '../types/studio.ts';

export const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
].join(' ');

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (resp: GoogleTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => { requestAccessToken: (overrideConfig?: { prompt?: string }) => void };
  revoke?: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

let cachedAccessToken: string | null = null;
let cachedUserEmail: string | null = null;

function formatGoogleTemplateUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function getBookingStartEndDates(slotDate: string, slotTime: string, durationHours = 3) {
  // South Africa Standard Time is UTC+02:00 (no DST)
  const safeTime = /^\d{2}:\d{2}$/.test(slotTime) ? slotTime : '10:00';
  const start = new Date(`${slotDate}T${safeTime}:00+02:00`);
  if (Number.isNaN(start.getTime())) {
    const fallback = new Date();
    return {
      start: fallback,
      end: new Date(fallback.getTime() + durationHours * 60 * 60 * 1000),
    };
  }
  return {
    start,
    end: new Date(start.getTime() + durationHours * 60 * 60 * 1000),
  };
}

export function buildGoogleCalendarTemplateUrl(
  booking: AdminBookingView,
  studioLocation: string,
  durationHours = 3
): string {
  const { start, end } = getBookingStartEndDates(booking.slotDate, booking.slotTime, durationHours);
  const title = `Tattoo Session: ${booking.clientName} (${booking.reference})`;
  const details = [
    `Reference: ${booking.reference}`,
    `Client: ${booking.clientName}`,
    `Phone: ${booking.clientPhone}`,
    `Email: ${booking.clientEmail}`,
    `Style: ${booking.styleName}`,
    `Placement: ${booking.placement}`,
    `Final Balance Due: R${booking.finalBalanceZar}.00`,
  ].join('\n');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${formatGoogleTemplateUtc(start)}/${formatGoogleTemplateUtc(end)}`,
    details,
    location: studioLocation,
    ctz: 'Africa/Johannesburg',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function downloadBookingIcsFile(
  booking: AdminBookingView,
  studioLocation: string,
  durationHours = 3
): void {
  const { start, end } = getBookingStartEndDates(booking.slotDate, booking.slotTime, durationHours);
  const nowUtc = formatGoogleTemplateUtc(new Date());
  const uid = `${booking.reference.toLowerCase()}@rainsmilesink.co.za`;
  const summary = `Tattoo Session: ${booking.clientName} (${booking.reference})`;
  const description = [
    `Reference: ${booking.reference}`,
    `Client: ${booking.clientName}`,
    `Phone: ${booking.clientPhone}`,
    `Email: ${booking.clientEmail}`,
    `Style: ${booking.styleName}`,
    `Placement: ${booking.placement}`,
    `Final Balance Due: R${booking.finalBalanceZar}.00`,
  ].join('\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RainSmiles Ink//Studio Portal//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${nowUtc}`,
    `DTSTART:${formatGoogleTemplateUtc(start)}`,
    `DTEND:${formatGoogleTemplateUtc(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(studioLocation)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([lines], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${booking.reference}-${booking.slotDate}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

let gisLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser environment required.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const existing = document.getElementById('google-gsi-client');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.id = 'google-gsi-client';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Could not load Google Identity Services. Check network/ad-blocker.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function connectGoogleCalendarDirect(
  clientId: string
): Promise<{ accessToken: string; email: string | null }> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Add a Google OAuth Client ID in Site CMS & Settings -> Studio & Banking first.');
  }
  await loadGoogleIdentityScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services did not initialize.');
  }

  const accessToken = await new Promise<string>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: cleanClientId,
      scope: CALENDAR_SCOPES,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google authorisation cancelled.'));
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err?.message || 'Google popup was blocked or closed.'));
      },
    });
    tokenClient.requestAccessToken({ prompt: cachedAccessToken ? '' : 'consent' });
  });

  cachedAccessToken = accessToken;

  // Fetch connected Google account email cleanly (optional)
  try {
    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (userRes.ok) {
      const info = (await userRes.json()) as { email?: string };
      cachedUserEmail = info.email || null;
    }
  } catch {
    cachedUserEmail = null;
  }

  return { accessToken, email: cachedUserEmail };
}

export function getCalendarAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCalendarUserEmail(): string | null {
  return cachedUserEmail;
}

export async function disconnectGoogleCalendarDirect(token?: string | null): Promise<void> {
  const target = token ?? cachedAccessToken;
  cachedAccessToken = null;
  cachedUserEmail = null;
  if (target && window.google?.accounts?.oauth2?.revoke) {
    await new Promise<void>((resolve) => {
      window.google!.accounts!.oauth2!.revoke!(target, () => resolve());
    });
  }
}

export interface GoogleCalendarSummary {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string;
}

export interface GoogleCalendarEventItem {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export async function listGoogleCalendars(token: string): Promise<GoogleCalendarSummary[]> {
  const res = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) throw new Error(`Calendar list request failed (${res.status}).`);
  const data = (await res.json()) as { items?: GoogleCalendarSummary[] };
  return data.items ?? [];
}

export async function listUpcomingCalendarEvents(
  token: string,
  calendarId = 'primary',
  maxResults = 25
): Promise<GoogleCalendarEventItem[]> {
  const timeMin = new Date().toISOString();
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin,
    maxResults: String(maxResults),
  });
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) throw new Error(`Calendar events request failed (${res.status}).`);
  const data = (await res.json()) as { items?: GoogleCalendarEventItem[] };
  return data.items ?? [];
}

export async function createGoogleCalendarEvent(
  token: string,
  calendarId: string,
  input: {
    summary: string;
    description: string;
    location: string;
    slotDate: string; // YYYY-MM-DD
    slotTime: string; // HH:mm
    durationHours?: number;
  }
): Promise<GoogleCalendarEventItem> {
  const { start, end } = getBookingStartEndDates(
    input.slotDate,
    input.slotTime,
    input.durationHours ?? 3
  );
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: input.summary,
        description: input.description,
        location: input.location,
        start: { dateTime: start.toISOString(), timeZone: 'Africa/Johannesburg' },
        end: { dateTime: end.toISOString(), timeZone: 'Africa/Johannesburg' },
      }),
    }
  );
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) throw new Error(`Failed to add calendar event (${res.status}).`);
  return (await res.json()) as GoogleCalendarEventItem;
}
