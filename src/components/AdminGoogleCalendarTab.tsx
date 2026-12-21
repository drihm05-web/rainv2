import { useCallback, useEffect, useState } from 'react';
import { Calendar, CheckCircle2, ExternalLink, LogOut, Plus, RefreshCw } from 'lucide-react';
import type { User } from 'firebase/auth';
import { BUSINESS_CONFIG } from '../config/business.ts';
import {
  connectGoogleCalendar,
  createGoogleCalendarEvent,
  disconnectGoogleCalendar,
  initCalendarAuth,
  listGoogleCalendars,
  listUpcomingCalendarEvents,
  type GoogleCalendarEventItem,
  type GoogleCalendarSummary,
} from '../services/googleCalendar.ts';
import { linkGoogleCalendarEvent } from '../services/bookingApi.ts';
import type { AdminBookingView } from '../types/studio.ts';

interface AdminGoogleCalendarTabProps {
  confirmedBookings: AdminBookingView[];
  onBookingLinked: () => void;
}

function OfficialGoogleButton({
  onClick,
  busy,
}: {
  onClick: () => void;
  busy: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-3 rounded-sm border border-[#dadce0] bg-white px-5 py-2.5 text-sm font-medium text-[#3c4043] shadow-sm transition-colors hover:bg-[#f8f9fa] disabled:opacity-60"
    >
      <svg className="h-5 w-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      <span>{busy ? 'Connecting…' : 'Sign in with Google'}</span>
    </button>
  );
}

export function AdminGoogleCalendarTab({
  confirmedBookings,
  onBookingLinked,
}: AdminGoogleCalendarTabProps) {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [calendars, setCalendars] = useState<GoogleCalendarSummary[]>([]);
  const [selectedCalendarId, setSelectedCalendarId] = useState('primary');
  const [events, setEvents] = useState<GoogleCalendarEventItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Explicit confirmation modal before mutating Google Calendar
  const [pendingAdd, setPendingAdd] = useState<AdminBookingView | null>(null);
  const [creatingEvent, setCreatingEvent] = useState(false);

  useEffect(() => {
    const unsub = initCalendarAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsub;
  }, []);

  const loadCalendarData = useCallback(
    async (activeToken: string, calId: string) => {
      setLoadingEvents(true);
      setError(null);
      try {
        const [calList, evList] = await Promise.all([
          listGoogleCalendars(activeToken),
          listUpcomingCalendarEvents(activeToken, calId),
        ]);
        setCalendars(calList);
        setEvents(evList);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load Google Calendar.';
        if (msg === 'AUTH_EXPIRED') {
          setNeedsAuth(true);
          setToken(null);
          setError('Your Google Calendar session expired. Please sign in again.');
        } else {
          setError(msg);
        }
      } finally {
        setLoadingEvents(false);
      }
    },
    []
  );

  useEffect(() => {
    if (token && !needsAuth) {
      loadCalendarData(token, selectedCalendarId);
    }
  }, [token, needsAuth, selectedCalendarId, loadCalendarData]);

  const handleConnect = async () => {
    setIsSigningIn(true);
    setError(null);
    try {
      const res = await connectGoogleCalendar();
      setUser(res.user);
      setToken(res.accessToken);
      setNeedsAuth(false);
    } catch {
      setError('Sign-in was cancelled or blocked. Please allow pop-ups and try again.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleDisconnect = async () => {
    await disconnectGoogleCalendar();
    setUser(null);
    setToken(null);
    setCalendars([]);
    setEvents([]);
    setNeedsAuth(true);
  };

  const handleConfirmAddEvent = async () => {
    if (!pendingAdd || !token) return;
    setCreatingEvent(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createGoogleCalendarEvent(token, selectedCalendarId, {
        summary: `Tattoo Session: ${pendingAdd.clientName} (${pendingAdd.reference})`,
        description: `Style: ${pendingAdd.styleName}\nPlacement: ${pendingAdd.placement}\nPhone: ${pendingAdd.clientPhone}\nEmail: ${pendingAdd.clientEmail}\nFinal Balance: R${pendingAdd.finalBalanceZar}.00`,
        location: BUSINESS_CONFIG.address.full,
        slotDate: pendingAdd.slotDate,
        slotTime: pendingAdd.slotTime,
        durationHours: 3,
      });
      await linkGoogleCalendarEvent(pendingAdd.id, created.id);
      setNotice(`Added ${pendingAdd.reference} (${pendingAdd.slotDate} ${pendingAdd.slotTime}) to your Google Calendar.`);
      setPendingAdd(null);
      onBookingLinked();
      await loadCalendarData(token, selectedCalendarId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create calendar event.';
      if (msg === 'AUTH_EXPIRED') {
        setNeedsAuth(true);
        setToken(null);
        setError('Your Google Calendar session expired. Please reconnect.');
      } else {
        setError(msg);
      }
    } finally {
      setCreatingEvent(false);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-10 text-center text-xs text-[#C7B897]">
        Checking Google Calendar connection…
      </div>
    );
  }

  if (needsAuth) {
    return (
      <section className="mx-auto max-w-xl border border-[#D4A857]/30 bg-[#0B1F3D]/85 p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-sm border border-[#D4A857]/40 bg-[#06142B] text-[#EED084]">
          <Calendar className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 font-display text-xl font-semibold text-[#F6EFE0]">
          Connect Your Google Calendar
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">
          Link your Google account to view upcoming events across your calendars, spot scheduling conflicts alongside studio requests, and add confirmed RainSmiles Ink tattoo sessions directly to your calendar.
        </p>
        {error && (
          <div role="alert" className="mt-4 border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#F6EFE0]">
            {error}
          </div>
        )}
        <div className="mt-6 flex justify-center">
          <OfficialGoogleButton onClick={handleConnect} busy={isSigningIn} />
        </div>
      </section>
    );
  }

  const activeCalName =
    calendars.find((c) => c.id === selectedCalendarId)?.summary || 'Primary Calendar';

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#D4A857]/30 bg-[#0B1F3D] px-5 py-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#10B981]">
            Google Calendar Connected
          </p>
          <p className="mt-0.5 text-sm font-medium text-[#F6EFE0]">
            {user?.email || 'Connected Google Account'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {calendars.length > 0 && (
            <select
              aria-label="Select Google Calendar"
              value={selectedCalendarId}
              onChange={(e) => setSelectedCalendarId(e.target.value)}
              className="rounded-sm border border-[#D4A857]/35 bg-[#06142B] px-3 py-1.5 text-xs text-[#F6EFE0]"
            >
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.summary} {c.primary ? '(Primary)' : ''}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={loadingEvents}
            onClick={() => token && loadCalendarData(token, selectedCalendarId)}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 px-3 py-1.5 text-xs text-[#EED084] hover:border-[#EED084]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleDisconnect}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/30 px-3 py-1.5 text-xs text-[#C7B897] hover:text-[#F6EFE0]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Disconnect
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-2.5 text-xs text-[#F6EFE0]">
          <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-2.5 text-xs text-[#F6EFE0]">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Upcoming Google Calendar Events */}
        <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
          <h2 className="font-display text-lg font-semibold text-[#EED084]">
            Upcoming Events — {activeCalName}
          </h2>
          {loadingEvents ? (
            <div className="mt-4 space-y-2.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-sm bg-[#06142B]/80" />
              ))}
            </div>
          ) : events.length === 0 ? (
            <p className="mt-4 text-xs text-[#C7B897]">
              No upcoming events found on this calendar.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#D4A857]/15">
              {events.map((ev) => {
                const startVal = ev.start?.dateTime || ev.start?.date || '';
                const startLabel = startVal
                  ? new Date(startVal).toLocaleString()
                  : 'Date unavailable';
                return (
                  <li key={ev.id} className="flex items-start justify-between gap-3 py-3 text-xs">
                    <div>
                      <p className="font-medium text-[#F6EFE0]">{ev.summary || 'Untitled event'}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#C7B897]">{startLabel}</p>
                      {ev.location && (
                        <p className="mt-0.5 text-[11px] text-[#C7B897]/80">{ev.location}</p>
                      )}
                    </div>
                    {ev.htmlLink && (
                      <a
                        href={ev.htmlLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#EED084] hover:underline"
                      >
                        Open <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Sync Confirmed Bookings to Calendar */}
        <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
          <h2 className="font-display text-lg font-semibold text-[#EED084]">
            Confirmed Sessions Ready to Sync ({confirmedBookings.length})
          </h2>
          <p className="mt-1 text-xs text-[#C7B897]">
            You will always be asked to confirm before adding any booking to Google Calendar.
          </p>
          {confirmedBookings.length === 0 ? (
            <p className="mt-4 text-xs text-[#C7B897]">
              No deposit-confirmed sessions waiting to be added right now.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#D4A857]/15">
              {confirmedBookings.map((b) => {
                const alreadyAdded = Boolean(b.googleCalendarEventId);
                return (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                    <div>
                      <p className="font-mono text-[#EED084]">
                        {b.reference} · {b.clientName}
                      </p>
                      <p className="mt-0.5 text-[#C7B897]">
                        {b.slotDate} at {b.slotTime} · {b.placement}
                      </p>
                    </div>
                    {alreadyAdded ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#10B981]">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Synced
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPendingAdd(b)}
                        className="inline-flex items-center gap-1 rounded-sm bg-[#D4A857] px-3 py-1.5 text-[11px] font-semibold text-[#06142B] hover:bg-[#EED084]"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add to Calendar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Explicit Confirmation Modal before creating calendar event */}
      {pendingAdd && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Google Calendar Event"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md border border-[#D4A857]/50 bg-[#0B1F3D] p-6 text-xs text-[#F6EFE0] shadow-2xl">
            <h3 className="font-display text-lg font-semibold text-[#EED084]">
              Add Event to Google Calendar?
            </h3>
            <p className="mt-2 leading-relaxed text-[#C7B897]">
              This will create a 3-hour appointment on <strong className="text-[#F6EFE0]">{activeCalName}</strong>:
            </p>
            <dl className="mt-3 space-y-1.5 border border-[#D4A857]/25 bg-[#06142B] p-3">
              <div>
                <dt className="text-[#C7B897]">Title</dt>
                <dd className="font-medium text-[#F6EFE0]">
                  Tattoo Session: {pendingAdd.clientName} ({pendingAdd.reference})
                </dd>
              </div>
              <div>
                <dt className="text-[#C7B897]">Date &amp; Start Time (SAST)</dt>
                <dd className="font-mono text-[#EED084]">
                  {pendingAdd.slotDate} at {pendingAdd.slotTime}
                </dd>
              </div>
              <div>
                <dt className="text-[#C7B897]">Location</dt>
                <dd className="text-[#F6EFE0]">{BUSINESS_CONFIG.address.full}</dd>
              </div>
            </dl>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={creatingEvent}
                onClick={() => setPendingAdd(null)}
                className="rounded-sm border border-[#D4A857]/35 px-4 py-2 text-xs text-[#C7B897] hover:text-[#F6EFE0]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingEvent}
                onClick={handleConfirmAddEvent}
                className="rounded-sm bg-[#D4A857] px-4 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084] disabled:opacity-60"
              >
                {creatingEvent ? 'Adding…' : 'Confirm & Add Event'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
