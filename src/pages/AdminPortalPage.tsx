import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  LogOut,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useRouter } from '../lib/router.tsx';
import {
  blockStudioSlot,
  fetchAdminBookingDetail,
  fetchAdminBookings,
  fetchAuditLogs,
  fetchAuthStatus,
  fetchBlockedSlots,
  logoutAdmin,
  unblockStudioSlot,
  verifyBookingDecision,
  type AdminBookingsResponse,
} from '../services/bookingApi.ts';
import { fetchBusinessData } from '../services/businessData.ts';
import type {
  AdminBookingDetail,
  AuditLogEntry,
  BlockedSlot,
  BookingStatus,
  GoogleBusinessProfileData,
} from '../types/studio.ts';
import { MonogramIcon } from '../components/MonogramIcon.tsx';

type AdminTab = 'queue' | 'schedules' | 'clients' | 'audit' | 'google';

const QUICK_REASONS = [
  'Invalid or mismatched EFT reference',
  'Incorrect deposit amount',
  'Unreadable proof of payment document',
  'Funds not reflected in bank statement',
];

function StatusText({ status }: { status: BookingStatus }) {
  if (status === 'confirmed') {
    return <span className="font-mono text-[11px] font-medium text-[#10B981]">CONFIRMED</span>;
  }
  if (status === 'pending_verification') {
    return <span className="font-mono text-[11px] font-medium text-[#F59E0B]">PENDING VERIFICATION</span>;
  }
  if (status === 'rejected') {
    return <span className="font-mono text-[11px] font-medium text-[#F43F5E]">REJECTED</span>;
  }
  return <span className="font-mono text-[11px] font-medium text-[#F43F5E]/80">CANCELLED</span>;
}

export function AdminPortalPage() {
  const { navigate } = useRouter();
  const [authReady, setAuthReady] = useState(false);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('queue');

  // Queue state
  const [statusFilter, setStatusFilter] = useState<string>('pending_verification');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [queueData, setQueueData] = useState<AdminBookingsResponse | null>(null);
  const [queueLoading, setQueueLoading] = useState(false);

  // Selected Booking Workspace
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminBookingDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Blocked slots state
  const [blockedSlots, setBlockedSlots] = useState<BlockedSlot[]>([]);
  const [blockDate, setBlockDate] = useState(() => new Date().toISOString().split('T')[0] || '');
  const [blockTime, setBlockTime] = useState<string>(BUSINESS_CONFIG.slotSchedule[0]);
  const [blockReason, setBlockReason] = useState('Studio unavailable');

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Google profile sync state
  const [profile, setProfile] = useState<GoogleBusinessProfileData | null>(null);
  const [profileRefreshing, setProfileRefreshing] = useState(false);

  useEffect(() => {
    fetchAuthStatus()
      .then((status) => {
        if (!status.authenticated) {
          navigate('/admin/login', { replace: true });
          return;
        }
        setAdminEmail(status.adminEmail);
        setAuthReady(true);
      })
      .catch(() => navigate('/admin/login', { replace: true }));
  }, [navigate]);

  // Debounce search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadBookings = useCallback(async () => {
    if (!authReady) return;
    setQueueLoading(true);
    try {
      const effectiveStatus = tab === 'clients' ? 'all' : statusFilter;
      const res = await fetchAdminBookings({
        status: effectiveStatus,
        search: debouncedSearch,
        page,
        pageSize: 15,
      });
      setQueueData(res);
      setSelectedId((prev) => {
        if (prev && res.items.some((i) => i.id === prev)) return prev;
        return res.items[0]?.id ?? null;
      });
    } catch {
      setActionError('Unable to load bookings queue.');
    } finally {
      setQueueLoading(false);
    }
  }, [authReady, statusFilter, debouncedSearch, page, tab]);

  useEffect(() => {
    loadBookings();
  }, [loadBookings]);

  useEffect(() => {
    if (!authReady || !selectedId) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    setActionError(null);
    fetchAdminBookingDetail(selectedId)
      .then(setDetail)
      .catch(() => setDetail(null))
      .finally(() => setDetailLoading(false));
  }, [authReady, selectedId]);

  const loadAuxiliary = useCallback(async () => {
    if (!authReady) return;
    if (tab === 'schedules') {
      const data = await fetchBlockedSlots().catch(() => ({ items: [] }));
      setBlockedSlots(data.items);
    } else if (tab === 'audit') {
      const data = await fetchAuditLogs(1).catch(() => ({ items: [], total: 0, page: 1, pageSize: 40 }));
      setAuditLogs(data.items);
    } else if (tab === 'google') {
      const data = await fetchBusinessData(false);
      setProfile(data);
    }
  }, [authReady, tab]);

  useEffect(() => {
    loadAuxiliary();
  }, [loadAuxiliary]);

  const handleDecision = async (decision: 'confirmed' | 'rejected') => {
    if (!detail) return;
    setActionError(null);
    setFeedback(null);
    if (decision === 'rejected' && rejectReason.trim().length < 3) {
      setActionError('Please enter or select a clear rejection reason first.');
      return;
    }
    setActionBusy(true);
    try {
      await verifyBookingDecision(
        detail.id,
        decision,
        decision === 'confirmed' ? 'Verified EFT deposit' : rejectReason.trim()
      );
      setRejectReason('');
      setFeedback(
        decision === 'confirmed'
          ? `Approved ${detail.reference} and confirmed slot.`
          : `Rejected ${detail.reference} and recorded audit reason.`
      );
      await loadBookings();
      const updatedDetail = await fetchAdminBookingDetail(detail.id);
      setDetail(updatedDetail);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBlockSlot = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await blockStudioSlot({
        artistId: BUSINESS_CONFIG.artists[0].id,
        slotDate: blockDate,
        slotTime: blockTime,
        reason: blockReason,
      });
      await loadAuxiliary();
      setFeedback(`Blocked ${blockDate} at ${blockTime}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not block slot.');
    }
  };

  const handleUnblock = async (id: string) => {
    await unblockStudioSlot(id);
    await loadAuxiliary();
  };

  const handleRefreshGoogle = async () => {
    setProfileRefreshing(true);
    const updated = await fetchBusinessData(true);
    setProfile(updated);
    setProfileRefreshing(false);
  };

  const handleLogout = async () => {
    await logoutAdmin();
    navigate('/admin/login', { replace: true });
  };

  if (!authReady) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-sm text-[#C7B897]">
        Verifying studio session…
      </div>
    );
  }

  const pendingCount = queueData?.counts.pending_verification ?? 0;

  return (
    <div data-native-cursor="true" className="min-h-[82vh] bg-[#06142B] text-[#F6EFE0]">
      {/* Top Admin Workspace Bar */}
      <div className="border-b border-[#D4A857]/25 bg-[#051024]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <MonogramIcon className="h-8 w-8" />
            <div>
              <p className="font-display text-base font-semibold tracking-[0.1em] text-[#EED084]">
                {BUSINESS_CONFIG.brandName.toUpperCase()}
              </p>
              <p className="text-[11px] uppercase tracking-[0.14em] text-[#C7B897]">
                Admin Workspace · Midrand, JHB
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-[#C7B897] sm:inline">{adminEmail}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 px-3 py-1.5 text-xs text-[#F6EFE0] hover:border-[#EED084]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Workspace Tabs */}
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 border-t border-[#D4A857]/15 px-4 sm:px-6 lg:px-8">
          <nav aria-label="Admin Navigation" className="flex items-center gap-1 overflow-x-auto">
            {[
              { id: 'queue' as const, label: `EFT Verification Queue (${pendingCount})` },
              { id: 'schedules' as const, label: 'Booking Schedules' },
              { id: 'clients' as const, label: 'Client Records' },
              { id: 'audit' as const, label: 'Audit Logs' },
              { id: 'google' as const, label: 'Google Profile Sync' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`border-b-2 px-3.5 py-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? 'border-[#D4A857] text-[#EED084]'
                    : 'border-transparent text-[#C7B897] hover:text-[#F6EFE0]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <a
            href={`/api/admin/export-csv?status=${encodeURIComponent(statusFilter)}`}
            className="my-2 inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/45 bg-[#0B1F3D] px-3.5 py-1.5 text-[11px] font-semibold tracking-[0.06em] text-[#EED084] hover:border-[#EED084] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            EXPORT CSV RECONCILIATION
          </a>
        </div>
      </div>

      {/* Main Content */}
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
        {feedback && (
          <div className="mb-4 flex items-center gap-2 border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-2.5 text-xs text-[#F6EFE0]">
            <CheckCircle2 className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
            {feedback}
          </div>
        )}
        {actionError && (
          <div role="alert" className="mb-4 border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-2.5 text-xs text-[#F6EFE0]">
            {actionError}
          </div>
        )}

        {/* QUEUE & CLIENT RECORDS VIEW */}
        {(tab === 'queue' || tab === 'clients') && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left Ledger */}
            <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 lg:col-span-7">
              <div className="border-b border-[#D4A857]/15 p-5">
                <h1 className="font-display text-lg font-semibold text-[#F6EFE0]">
                  {tab === 'clients' ? 'Client Booking Records' : 'Manual EFT Deposits Queue'}
                </h1>

                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1 max-w-xs">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#C7B897]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search Reference / Client Name…"
                      className="w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] py-2 pl-9 pr-3 text-xs text-[#F6EFE0] placeholder:text-[#C7B897]/50"
                    />
                  </div>

                  {tab === 'queue' && (
                    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Status Filter">
                      {[
                        { key: 'all', label: `All (${queueData?.counts.all ?? 0})` },
                        { key: 'pending_verification', label: `Pending (${pendingCount})` },
                        { key: 'confirmed', label: `Confirmed (${queueData?.counts.confirmed ?? 0})` },
                        { key: 'rejected', label: `Rejected (${queueData?.counts.rejected ?? 0})` },
                      ].map((f) => (
                        <button
                          key={f.key}
                          type="button"
                          onClick={() => {
                            setStatusFilter(f.key);
                            setPage(1);
                          }}
                          className={`rounded-sm border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            statusFilter === f.key
                              ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                              : 'border-[#D4A857]/20 bg-[#06142B] text-[#C7B897] hover:text-[#F6EFE0]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D4A857]/15 bg-[#06142B]/60 text-[11px] uppercase tracking-[0.08em] text-[#C7B897]">
                      <th className="px-4 py-3 font-medium">Reference</th>
                      <th className="px-4 py-3 font-medium">Client</th>
                      <th className="px-4 py-3 font-medium">Slot</th>
                      <th className="px-4 py-3 font-medium">Session</th>
                      <th className="px-4 py-3 text-right font-medium">Deposit</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D4A857]/10">
                    {queueLoading ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-[#C7B897]">
                          Loading studio records…
                        </td>
                      </tr>
                    ) : !queueData || queueData.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-12 text-center text-[#C7B897]">
                          No booking submissions match this filter yet. New manual EFT bookings submitted on the site appear here immediately.
                        </td>
                      </tr>
                    ) : (
                      queueData.items.map((row) => (
                        <tr
                          key={row.id}
                          onClick={() => setSelectedId(row.id)}
                          className={`cursor-pointer transition-colors ${
                            selectedId === row.id
                              ? 'bg-[#D4A857]/15'
                              : 'hover:bg-[#06142B]/50'
                          }`}
                        >
                          <td className="px-4 py-3 font-mono font-medium text-[#EED084] whitespace-nowrap">
                            {row.reference}
                          </td>
                          <td className="px-4 py-3 text-[#F6EFE0] whitespace-nowrap">
                            {row.clientName}
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-[#C7B897] whitespace-nowrap">
                            {row.slotDate} · {row.slotTime}
                          </td>
                          <td className="px-4 py-3 text-[#C7B897]">{row.styleName}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F6EFE0] whitespace-nowrap">
                            R{row.depositZar}.00
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusText status={row.status} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-[#D4A857]/15 bg-[#06142B]/50 px-5 py-3 text-xs text-[#C7B897]">
                <span className="font-mono tabular-nums">
                  Pending total: {pendingCount} bookings (R{queueData?.counts.pendingTotalZar ?? 0}.00)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="border border-[#D4A857]/25 px-2.5 py-1 text-[11px] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span className="font-mono tabular-nums">Page {page}</span>
                  <button
                    type="button"
                    disabled={!queueData || page * queueData.pageSize >= queueData.total}
                    onClick={() => setPage((p) => p + 1)}
                    className="border border-[#D4A857]/25 px-2.5 py-1 text-[11px] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            </section>

            {/* Right Verification Workspace */}
            <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5 lg:col-span-5">
              {detailLoading ? (
                <p className="py-12 text-center text-xs text-[#C7B897]">
                  Generating short-lived signed document URLs…
                </p>
              ) : !detail ? (
                <div className="py-14 text-center">
                  <p className="font-display text-base text-[#EED084]">Verification Workspace</p>
                  <p className="mt-2 text-xs text-[#C7B897]">
                    Select a booking row to inspect proof of payment, reference photo, and audit history.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="border-b border-[#D4A857]/15 pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-display text-base font-semibold text-[#F6EFE0]">
                        REF: <span className="font-mono text-[#EED084]">{detail.reference}</span>
                      </h2>
                      <StatusText status={detail.status} />
                    </div>
                    <p className="mt-1 text-xs text-[#C7B897]">
                      {detail.clientName} · {detail.slotDate} at {detail.slotTime} · {detail.artistName}
                    </p>
                    <p className="mt-1 text-xs text-[#C7B897]">
                      {detail.clientEmail} · {detail.clientPhone}
                    </p>
                  </div>

                  {/* Signed Proof of Payment Preview */}
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#D4A857]">
                        Proof of Payment (Signed 5m Link)
                      </h3>
                      {detail.proofSignedUrl && (
                        <a
                          href={detail.proofSignedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[#EED084] hover:underline"
                        >
                          Open <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    <div className="mt-2 overflow-hidden border border-[#D4A857]/25 bg-[#06142B] p-3">
                      {!detail.proofSignedUrl ? (
                        <p className="text-xs text-[#C7B897]">No file uploaded.</p>
                      ) : detail.proofMimeType?.startsWith('image/') ? (
                        <img
                          src={detail.proofSignedUrl}
                          alt={`Proof of payment for ${detail.reference}`}
                          className="max-h-56 w-full object-contain"
                        />
                      ) : (
                        <div className="space-y-2 py-4 text-center">
                          <p className="font-mono text-xs text-[#F6EFE0]">{detail.proofOriginalName}</p>
                          <a
                            href={detail.proofSignedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block rounded-sm border border-[#D4A857]/40 px-3 py-1.5 text-xs text-[#EED084]"
                          >
                            View Private PDF
                          </a>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Optional Reference Photo + Placement */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="border border-[#D4A857]/20 bg-[#06142B] p-3">
                      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#D4A857]">
                        Placement &amp; Reference
                      </p>
                      <p className="mt-1.5 text-xs text-[#F6EFE0]">{detail.placement}</p>
                      {detail.storyNotes && (
                        <p className="mt-1 text-[11px] text-[#C7B897]">{detail.storyNotes}</p>
                      )}
                      {detail.referenceSignedUrl && detail.referenceMimeType?.startsWith('image/') && (
                        <img
                          src={detail.referenceSignedUrl}
                          alt={`Client reference photo for ${detail.reference}`}
                          className="mt-2 max-h-28 w-full object-cover"
                        />
                      )}
                    </div>

                    {/* Verification Actions */}
                    <div className="flex flex-col justify-between border border-[#D4A857]/35 bg-[#06142B] p-3">
                      <div className="space-y-2">
                        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084]">
                          Verification Actions
                        </p>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleDecision('confirmed')}
                          className="w-full rounded-sm bg-[#D4A857] px-3 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
                        >
                          Approve &amp; Confirm Slot
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleDecision('rejected')}
                          className="w-full rounded-sm border border-[#F43F5E]/60 bg-[#F43F5E]/15 px-3 py-2 text-xs font-semibold text-[#F6EFE0] hover:bg-[#F43F5E]/25 disabled:opacity-50"
                        >
                          Reject (Requires Reason)
                        </button>
                      </div>

                      <div className="mt-2.5 space-y-1.5">
                        <select
                          aria-label="Quick rejection reason"
                          value=""
                          onChange={(e) => {
                            if (e.target.value) setRejectReason(e.target.value);
                          }}
                          className="w-full rounded-sm border border-[#D4A857]/25 bg-[#0B1F3D] px-2 py-1.5 text-[11px] text-[#C7B897]"
                        >
                          <option value="">Select quick rejection reason…</option>
                          {QUICK_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Reason if rejecting…"
                          className="w-full rounded-sm border border-[#D4A857]/25 bg-[#0B1F3D] px-2 py-1.5 text-[11px] text-[#F6EFE0]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Audit Log for selected booking */}
                  <div className="border-t border-[#D4A857]/15 pt-3">
                    <h3 className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#D4A857]">
                      Immutable Audit Log
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-[11px] text-[#C7B897]">
                      {detail.auditLogs.map((log) => (
                        <li key={log.id} className="leading-snug">
                          <span className="font-mono text-[#F6EFE0]/80">
                            {new Date(log.createdAt).toLocaleString()}
                          </span>{' '}
                          — {log.details} ({log.actor})
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {/* SCHEDULES / MANUAL SLOT BLOCKING */}
        {tab === 'schedules' && (
          <div className="grid gap-6 md:grid-cols-12">
            <form
              onSubmit={handleBlockSlot}
              className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6 md:col-span-5"
            >
              <h1 className="font-display text-lg font-semibold text-[#F6EFE0]">
                Block Studio Slot
              </h1>
              <p className="text-xs text-[#C7B897]">
                Prevent client bookings during private sessions, travel, or studio maintenance.
              </p>
              <div>
                <label htmlFor="blk-date" className="block text-xs text-[#C7B897]">Date</label>
                <input
                  id="blk-date"
                  type="date"
                  required
                  value={blockDate}
                  onChange={(e) => setBlockDate(e.target.value)}
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-sm text-[#F6EFE0]"
                />
              </div>
              <div>
                <label htmlFor="blk-time" className="block text-xs text-[#C7B897]">Time Slot</label>
                <select
                  id="blk-time"
                  value={blockTime}
                  onChange={(e) => setBlockTime(e.target.value)}
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-sm text-[#F6EFE0]"
                >
                  {BUSINESS_CONFIG.slotSchedule.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="blk-reason" className="block text-xs text-[#C7B897]">Reason</label>
                <input
                  id="blk-reason"
                  type="text"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-sm bg-[#D4A857] px-4 py-2.5 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
              >
                BLOCK SLOT
              </button>
            </form>

            <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6 md:col-span-7">
              <h2 className="font-display text-lg font-semibold text-[#F6EFE0]">
                Currently Blocked Slots
              </h2>
              {blockedSlots.length === 0 ? (
                <p className="mt-4 text-xs text-[#C7B897]">
                  No slots are manually blocked right now.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-[#D4A857]/15">
                  {blockedSlots.map((slot) => (
                    <li key={slot.id} className="flex items-center justify-between gap-4 py-3 text-xs">
                      <div>
                        <p className="font-mono text-[#EED084]">
                          {slot.slotDate} · {slot.slotTime}
                        </p>
                        <p className="text-[#C7B897]">{slot.reason} ({slot.createdBy})</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleUnblock(slot.id)}
                        className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#F6EFE0] hover:border-[#F43F5E] hover:text-[#F43F5E]"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Unblock
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {/* AUDIT LOGS TAB */}
        {tab === 'audit' && (
          <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <h1 className="font-display text-lg font-semibold text-[#F6EFE0]">
              Immutable Audit Log
            </h1>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D4A857]/15 text-[11px] uppercase tracking-[0.08em] text-[#C7B897]">
                    <th className="py-2.5 pr-4">Timestamp</th>
                    <th className="py-2.5 pr-4">Actor</th>
                    <th className="py-2.5 pr-4">Reference</th>
                    <th className="py-2.5 pr-4">Action</th>
                    <th className="py-2.5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D4A857]/10">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#C7B897]">
                        No audit events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 pr-4 font-mono tabular-nums text-[#C7B897] whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 pr-4 text-[#F6EFE0] whitespace-nowrap">{log.actor}</td>
                        <td className="py-2.5 pr-4 font-mono text-[#EED084] whitespace-nowrap">
                          {log.bookingReference || '—'}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[#C7B897] whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="py-2.5 text-[#C7B897]">{log.details}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* GOOGLE PROFILE SYNC TAB */}
        {tab === 'google' && (
          <section className="max-w-2xl border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="font-display text-lg font-semibold text-[#F6EFE0]">
                  Google Business Profile Sync
                </h1>
                <p className="mt-1 text-xs text-[#C7B897]">
                  Proxied server-side via <code>/api/google-profile</code> with an 18-hour cache TTL.
                </p>
              </div>
              <button
                type="button"
                disabled={profileRefreshing}
                onClick={handleRefreshGoogle}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/40 px-3 py-1.5 text-xs text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${profileRefreshing ? 'animate-spin' : ''}`} />
                Refresh Cache
              </button>
            </div>

            {profile && (
              <dl className="mt-6 divide-y divide-[#D4A857]/15 text-xs">
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[#C7B897]">Active Source</dt>
                  <dd className="font-mono text-[#EED084]">{profile.source}</dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[#C7B897]">Live API Configured</dt>
                  <dd className="text-[#F6EFE0]">{profile.configured ? 'Yes' : 'Not yet (set GOOGLE_PLACES_API_KEY & GOOGLE_PLACE_ID)'}</dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[#C7B897]">Verified Rating</dt>
                  <dd className="font-mono tabular-nums text-[#F6EFE0]">
                    {profile.rating !== null ? `${profile.rating.toFixed(1)} (${profile.userRatingCount ?? 0} reviews)` : 'Awaiting API connection'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-2.5">
                  <dt className="text-[#C7B897]">Last Cached</dt>
                  <dd className="font-mono tabular-nums text-[#F6EFE0]">
                    {new Date(profile.cachedAt).toLocaleString()}
                  </dd>
                </div>
              </dl>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
