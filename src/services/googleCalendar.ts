import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];

const app = getApps().length > 0 ? getApps()[0]! : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of CALENDAR_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// In-memory only: access token is never stored in localStorage or sessionStorage
let cachedAccessToken: string | null = null;

export function initCalendarAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function connectGoogleCalendar(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain a Google Calendar access token. Please try again.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getCalendarAccessToken(): string | null {
  return cachedAccessToken;
}

export async function disconnectGoogleCalendar(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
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
  const duration = input.durationHours ?? 3;
  // South Africa Standard Time is UTC+02:00 (no DST)
  const startIso = `${input.slotDate}T${input.slotTime}:00+02:00`;
  const startDate = new Date(startIso);
  const endDate = new Date(startDate.getTime() + duration * 60 * 60 * 1000);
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
        start: { dateTime: startDate.toISOString(), timeZone: 'Africa/Johannesburg' },
        end: { dateTime: endDate.toISOString(), timeZone: 'Africa/Johannesburg' },
      }),
    }
  );
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) throw new Error(`Failed to add calendar event (${res.status}).`);
  return (await res.json()) as GoogleCalendarEventItem;
}
