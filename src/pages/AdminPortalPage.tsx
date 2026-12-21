import { Suspense, lazy, useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Bell,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  LogOut,
  Mail,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { useRouter } from '../lib/router.tsx';
import {
  blockStudioSlot,
  completeBookingSession,
  deleteAdminBooking,
  deleteAdminDisclosureForm,
  deleteAdminHealedPhoto,
  fetchAdminBookingDetail,
  fetchAdminBookings,
  fetchAdminHealedPhotos,
  fetchAdminNotificationSettings,
  fetchAuditLogs,
  fetchAuthStatus,
  fetchBlockedSlots,
  issueAdminQuote,
  logoutAdmin,
  publishAdminHealedPhoto,
  resendAdminDisclosure,
  resendAdminQuote,
  saveAdminNotificationEmail,
  sendAdminDisclosureForm,
  sendAdminTestEmail,
  unblockStudioSlot,
  uploadAdminSignedDisclosure,
  verifyBookingDecision,
  type AdminBookingsResponse,
} from '../services/bookingApi.ts';
import { fetchBusinessData } from '../services/businessData.ts';
import type {
  AdminBookingDetail,
  AdminBookingView,
  AuditLogEntry,
  BlockedSlot,
  BookingStatus,
  DisclosureFormRecord,
  GoogleBusinessProfileData,
  HealedPhotoSubmission,
} from '../types/studio.ts';
import { MonogramIcon } from '../components/MonogramIcon.tsx';
import { AdminCmsPanel } from '../components/AdminCmsPanel.tsx';
import { AdminGoogleCalendarTab } from '../components/AdminGoogleCalendarTab.tsx';
import type {
  MediaEditorContextHint,
  MediaMiniEditorResult,
} from '../components/MediaMiniEditorModal.tsx';
import { QuoteTemplate } from '../components/QuoteTemplate.tsx';
import { buildClientWhatsAppHref } from '../components/WhatsAppButton.tsx';

const MediaMiniEditorModal = lazy(() =>
  import('../components/MediaMiniEditorModal.tsx').then((m) => ({ default: m.MediaMiniEditorModal }))
);

type AdminTab = 'queue' | 'healed' | 'cms' | 'schedules' | 'calendar' | 'clients' | 'audit' | 'google';

const QUICK_REASONS = [
  'Invalid or mismatched EFT reference',
  'Incorrect 50% deposit amount',
  'Unreadable proof of payment document',
  'Funds not reflected in bank statement',
];

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const ALLOWED_RECEIPT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read receipt file.'));
    reader.readAsDataURL(file);
  });
}

function StatusText({ status }: { status: BookingStatus }) {
  switch (status) {
    case 'awaiting_quotation':
      return <span className="font-mono text-[11px] font-medium text-[#38BDF8]">AWAITING QUOTE</span>;
    case 'quoted':
      return <span className="font-mono text-[11px] font-medium text-[#EED084]">QUOTED</span>;
    case 'accepted':
      return <span className="font-mono text-[11px] font-medium text-[#A78BFA]">ACCEPTED (AWAITING POP)</span>;
    case 'declined':
      return <span className="font-mono text-[11px] font-medium text-[#F43F5E]/80">DECLINED</span>;
    case 'deposit_pending_verification':
    case 'pending_verification':
      return <span className="font-mono text-[11px] font-medium text-[#F59E0B]">DEPOSIT PENDING</span>;
    case 'confirmed':
      return <span className="font-mono text-[11px] font-medium text-[#10B981]">CONFIRMED</span>;
    case 'completed':
      return <span className="font-mono text-[11px] font-medium text-[#34D399]">COMPLETED</span>;
    case 'rejected':
      return <span className="font-mono text-[11px] font-medium text-[#F43F5E]">REJECTED</span>;
    default:
      return <span className="font-mono text-[11px] font-medium text-[#F43F5E]/80">CANCELLED</span>;
  }
}

export function AdminPortalPage() {
  const { navigate } = useRouter();
  const { cms, refreshCms } = useCms();
  const [authReady, setAuthReady] = useState(false);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('queue');

  // Queue state
  const [statusFilter, setStatusFilter] = useState<string>('all');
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
  const [confirmDeleteBooking, setConfirmDeleteBooking] = useState<AdminBookingView | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Step 2: Quotation form state
  const [quoteTotalInput, setQuoteTotalInput] = useState('');
  const [quoteNotesInput, setQuoteNotesInput] = useState('');

  // Step 6: Completion & final balance form state
  const [finalMethod, setFinalMethod] = useState<'eft' | 'cash'>('eft');
  const [finalNotes, setFinalNotes] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);

  // Blocked slots state
  const [blockedSlots, setBlockedSlots] = useState<BlockedSlot[]>([]);
  const [blockDate, setBlockDate] = useState(() => new Date().toISOString().split('T')[0] || '');
  const [blockArtistId, setBlockArtistId] = useState<string>(
    () => cms.scheduling.artists[0]?.id || BUSINESS_CONFIG.artists[0].id
  );
  const [blockTime, setBlockTime] = useState<string>(
    () => cms.scheduling.slotTimes[0] || BUSINESS_CONFIG.slotSchedule[0]
  );
  const [blockReason, setBlockReason] = useState('Studio unavailable');

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Google profile sync state
  const [profile, setProfile] = useState<GoogleBusinessProfileData | null>(null);
  const [profileRefreshing, setProfileRefreshing] = useState(false);

  // Confirmed bookings for Google Calendar sync tab
  const [confirmedBookings, setConfirmedBookings] = useState<AdminBookingView[]>([]);

  // Admin notification email quick setting
  const [notifEmailInput, setNotifEmailInput] = useState('');
  const [notifRelayConfigured, setNotifRelayConfigured] = useState(false);
  const [notifRelayProvider, setNotifRelayProvider] = useState<'webhook' | 'resend' | 'in_app_only'>('in_app_only');
  const [notifSaving, setNotifSaving] = useState(false);
  const [notifTesting, setNotifTesting] = useState(false);

  // Disclosure form composer & quote dispatch state
  const [disclosureTitle, setDisclosureTitle] = useState('RainSmiles Ink Studio Consent & Disclosure Form');
  const [disclosureInstructions, setDisclosureInstructions] = useState(
    'Please review the RainSmiles Ink consent document carefully, complete your ID/emergency & health fields, and sign with your full legal name before your tattoo session.'
  );
  const [disclosureAttachConsent, setDisclosureAttachConsent] = useState(true);
  const [sendDisclosureWithQuote, setSendDisclosureWithQuote] = useState(true);
  const [disclosureBusy, setDisclosureBusy] = useState(false);
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
  const [resendBusyId, setResendBusyId] = useState<string | null>(null);

  // Client-submitted healed tattoo photos review state
  const [healedItems, setHealedItems] = useState<HealedPhotoSubmission[]>([]);
  const [healedLoading, setHealedLoading] = useState(false);
  const [healedBusyId, setHealedBusyId] = useState<string | null>(null);
  const [healedEdits, setHealedEdits] = useState<
    Record<string, { title: string; timeframe: string; caption: string }>
  >({});

  // Mini-editor pending upload state (admin only)
  const [pendingAdminMedia, setPendingAdminMedia] = useState<{
    file: File;
    title: string;
    contextHint: MediaEditorContextHint;
    applyFile: (finalFile: File) => Promise<void> | void;
  } | null>(null);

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

  // Keep schedule defaults aligned with CMS
  useEffect(() => {
    const firstArtist = cms.scheduling.artists[0]?.id;
    if (firstArtist && !cms.scheduling.artists.some((a) => a.id === blockArtistId)) {
      setBlockArtistId(firstArtist);
    }
    const firstSlot = cms.scheduling.slotTimes[0];
    if (firstSlot && !cms.scheduling.slotTimes.includes(blockTime)) {
      setBlockTime(firstSlot);
    }
  }, [cms.scheduling.artists, cms.scheduling.slotTimes, blockArtistId, blockTime]);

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
    } catch (err) {
      if (err instanceof Error && err.message === 'Authentication required.') {
        navigate('/admin/login', { replace: true });
        return;
      }
      setActionError(err instanceof Error ? err.message : 'Unable to load bookings queue.');
    } finally {
      setQueueLoading(false);
    }
  }, [authReady, statusFilter, debouncedSearch, page, tab, navigate]);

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
      .then((d) => {
        setDetail(d);
        setQuoteTotalInput(d.quotedTotalZar !== null ? String(d.quotedTotalZar) : '');
        setQuoteNotesInput(d.quoteNotes || '');
        setFinalMethod(d.finalBalanceMethod || 'eft');
        setFinalNotes(d.finalBalanceNotes || '');
        setReceiptFile(null);
      })
      .catch(() => setDetail(null))
      .finally(() => setDetailLoading(false));
  }, [authReady, selectedId]);

  const loadConfirmedBookings = useCallback(async () => {
    if (!authReady) return;
    try {
      const res = await fetchAdminBookings({ status: 'confirmed', page: 1, pageSize: 50 });
      setConfirmedBookings(res.items);
    } catch {
      // leave current list intact
    }
  }, [authReady]);

  const loadAuxiliary = useCallback(async () => {
    if (!authReady) return;
    if (tab === 'schedules') {
      const data = await fetchBlockedSlots().catch(() => ({ items: [] }));
      setBlockedSlots(data.items);
    } else if (tab === 'calendar') {
      await loadConfirmedBookings();
    } else if (tab === 'audit') {
      const data = await fetchAuditLogs(1).catch(() => ({ items: [], total: 0, page: 1, pageSize: 40 }));
      setAuditLogs(data.items);
    } else if (tab === 'google') {
      const data = await fetchBusinessData(false);
      setProfile(data);
    }
  }, [authReady, tab, loadConfirmedBookings]);

  useEffect(() => {
    if (!authReady) return;
    fetchAdminNotificationSettings()
      .then((res) => {
        setNotifEmailInput(res.adminNotificationEmail || '');
        setNotifRelayConfigured(res.emailRelayConfigured);
        setNotifRelayProvider(res.relayProvider);
      })
      .catch((err) => {
        if (err instanceof Error && err.message === 'Authentication required.') {
          navigate('/admin/login', { replace: true });
          return;
        }
        setActionError((prev) => prev || (err instanceof Error ? err.message : 'Unable to load notification settings.'));
      });
  }, [authReady, navigate]);

  useEffect(() => {
    if (cms.studioSettings.adminNotificationEmail) {
      setNotifEmailInput(cms.studioSettings.adminNotificationEmail);
    }
  }, [cms.studioSettings.adminNotificationEmail]);

  useEffect(() => {
    loadAuxiliary();
  }, [loadAuxiliary]);

  const loadHealedPhotos = useCallback(async () => {
    if (!authReady) return;
    setHealedLoading(true);
    try {
      const res = await fetchAdminHealedPhotos();
      setHealedItems(res.items);
      setHealedEdits((prev) => {
        const next = { ...prev };
        for (const item of res.items) {
          if (!next[item.id]) {
            next[item.id] = {
              title: item.title,
              timeframe: item.timeframe,
              caption: item.caption,
            };
          }
        }
        return next;
      });
    } catch {
      // ignore initial empty load errors
    } finally {
      setHealedLoading(false);
    }
  }, [authReady]);

  useEffect(() => {
    if (authReady) {
      loadHealedPhotos();
    }
  }, [authReady, loadHealedPhotos]);

  const refreshSelected = async (id: string) => {
    await loadBookings();
    const updatedDetail = await fetchAdminBookingDetail(id);
    setDetail(updatedDetail);
  };

  const handleIssueQuote = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActionError(null);
    setFeedback(null);
    const total = Number(quoteTotalInput);
    if (!Number.isFinite(total) || total < 100) {
      setActionError('Enter a valid total quotation amount (at least R100).');
      return;
    }
    setActionBusy(true);
    try {
      const updated = await issueAdminQuote(detail.id, Math.round(total), quoteNotesInput.trim());
      let discNote = '';
      if (sendDisclosureWithQuote && (!detail.disclosures || detail.disclosures.length === 0)) {
        try {
          await sendAdminDisclosureForm(detail.id, {
            title: disclosureTitle.trim() || 'RainSmiles Ink Studio Consent & Disclosure Form',
            instructions: disclosureInstructions.trim(),
            useStudioConsentPdf: true,
          });
          discNote = ' Branded disclosure form also dispatched to client account.';
        } catch {
          // quote succeeded even if disclosure fails
        }
      }
      setFeedback(
        `Issued quote R${updated.quotedTotalZar} for ${detail.reference} (${updated.depositPercent}% deposit: R${updated.depositZar}).${discNote}`
      );
      await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not issue quote.');
    } finally {
      setActionBusy(false);
    }
  };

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
        decision === 'confirmed' ? `Verified ${detail.depositPercent}% EFT deposit` : rejectReason.trim()
      );
      setRejectReason('');
      setFeedback(
        decision === 'confirmed'
          ? `Approved deposit for ${detail.reference} and locked slot.`
          : `Rejected ${detail.reference} and recorded audit reason.`
      );
      await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReceiptChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_RECEIPT_TYPES.includes(file.type)) {
      setActionError('Final balance receipt must be a PDF, JPG, PNG, or WebP file.');
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setActionError('Receipt file exceeds the 5 MB limit.');
      return;
    }
    setActionError(null);
    if (file.type === 'application/pdf') {
      setReceiptFile(file);
      return;
    }
    setPendingAdminMedia({
      file,
      title: `Final Balance Receipt (${detail?.reference || ''})`,
      contextHint: 'receipt',
      applyFile: (finalFile) => setReceiptFile(finalFile),
    });
  };

  const handleCompleteSession = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActionError(null);
    setFeedback(null);
    setActionBusy(true);
    try {
      let receiptPayload: { name: string; mimeType: string; base64Data: string } | null = null;
      if (receiptFile) {
        const base64Data = await fileToBase64(receiptFile);
        receiptPayload = {
          name: receiptFile.name,
          mimeType: receiptFile.type,
          base64Data,
        };
      }
      await completeBookingSession(detail.id, {
        method: finalMethod,
        notes: finalNotes.trim(),
        receipt: receiptPayload,
      });
      setReceiptFile(null);
      setFeedback(`Marked ${detail.reference} completed and recorded final balance (${finalMethod.toUpperCase()}).`);
      await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not complete session.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBlockSlot = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await blockStudioSlot({
        artistId: blockArtistId,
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

  const handleSaveNotifEmail = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setFeedback(null);
    const trimmed = notifEmailInput.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setActionError('Enter a valid admin notification email address.');
      return;
    }
    setNotifSaving(true);
    try {
      const res = await saveAdminNotificationEmail(trimmed);
      setNotifEmailInput(res.adminNotificationEmail);
      setNotifRelayConfigured(res.emailRelayConfigured);
      await refreshCms();
      setFeedback(`Saved admin notification email: ${res.adminNotificationEmail}`);
    } catch (err) {
      if (err instanceof Error && err.message === 'Authentication required.') {
        navigate('/admin/login', { replace: true });
        return;
      }
      setActionError(err instanceof Error ? err.message : 'Could not save notification email.');
    } finally {
      setNotifSaving(false);
    }
  };

  const handleSendTestEmail = async () => {
    setActionError(null);
    setFeedback(null);
    setNotifTesting(true);
    try {
      const target = notifEmailInput.trim();
      const res = await sendAdminTestEmail(target || undefined);
      if (res.recipient) {
        setNotifEmailInput(res.recipient);
      }
      await refreshCms();
      setFeedback(`Test email dispatched via ${res.channel} to ${res.recipient}. Check your inbox/spam.`);
    } catch (err) {
      if (err instanceof Error && err.message === 'Authentication required.') {
        navigate('/admin/login', { replace: true });
        return;
      }
      setActionError(err instanceof Error ? err.message : 'Test email failed.');
    } finally {
      setNotifTesting(false);
    }
  };

  const handleConfirmDeleteBooking = async () => {
    if (!confirmDeleteBooking) return;
    setActionError(null);
    setFeedback(null);
    setActionBusy(true);
    try {
      const res = await deleteAdminBooking(confirmDeleteBooking.id);
      if (selectedId === confirmDeleteBooking.id) {
        setSelectedId(null);
        setDetail(null);
      }
      setConfirmDeleteBooking(null);
      await Promise.all([loadBookings(), loadConfirmedBookings()]);
      setFeedback(`Deleted booking ${res.reference} and freed its time slot.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete booking.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendDisclosure = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActionError(null);
    setFeedback(null);
    if (disclosureTitle.trim().length < 3) {
      setActionError('Enter a clear title for the disclosure form.');
      return;
    }
    setDisclosureBusy(true);
    try {
      await sendAdminDisclosureForm(detail.id, {
        title: disclosureTitle.trim(),
        instructions: disclosureInstructions.trim(),
        useStudioConsentPdf: disclosureAttachConsent,
      });
      setFeedback(`Sent branded disclosure form to ${detail.clientEmail} for ${detail.reference}.`);
      await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not send disclosure form.');
    } finally {
      setDisclosureBusy(false);
    }
  };

  const executeAdminSignedUpload = async (file: File, disclosureId: string) => {
    if (!detail) return;
    setDisclosureBusy(true);
    setActionError(null);
    setFeedback(null);
    try {
      const base64Data = await fileToBase64(file);
      await uploadAdminSignedDisclosure(disclosureId, {
        name: file.name,
        mimeType: file.type,
        base64Data,
      });
      setFeedback(`Uploaded signed in-person copy for ${detail.reference}.`);
      await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not upload signed copy.');
    } finally {
      setDisclosureBusy(false);
    }
  };

  const handleAdminSignedDisclosureUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    disclosureId: string
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
      setActionError('Signed disclosure scan must be a PDF, JPG, or PNG file.');
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setActionError('Signed disclosure file exceeds the 5 MB limit.');
      return;
    }
    if (file.type === 'application/pdf') {
      await executeAdminSignedUpload(file, disclosureId);
      return;
    }
    setPendingAdminMedia({
      file,
      title: `Signed In-Person Consent Scan (${detail.reference})`,
      contextHint: 'disclosure',
      applyFile: (finalFile) => executeAdminSignedUpload(finalFile, disclosureId),
    });
  };

  const handleDownloadAdminBrandedPdf = async (form?: DisclosureFormRecord) => {
    if (!detail) return;
    const key = form?.id || 'admin-blank-preview';
    setPdfBusyId(key);
    try {
      const { downloadBrandedDisclosurePdf } = await import('../utils/disclosurePdf.ts');
      await downloadBrandedDisclosurePdf({
        disclosure: form || undefined,
        reference: detail.reference,
        clientName: detail.clientName,
        clientEmail: detail.clientEmail,
        clientPhone: detail.clientPhone,
        artistName: detail.artistName,
        slotDate: detail.slotDate,
        slotTime: detail.slotTime,
        placement: detail.placement,
        businessRegNumber: cms.studioSettings.businessRegNumber,
        signatureImageDataUrl: form?.signatureSignedUrl || null,
        signedFields: form?.signedFields || null,
      });
    } catch {
      setActionError('Could not generate branded disclosure PDF.');
    } finally {
      setPdfBusyId(null);
    }
  };

  const handleResendQuote = async () => {
    if (!detail) return;
    setResendBusyId(`quote-${detail.id}`);
    setActionError(null);
    setFeedback(null);
    try {
      const res = await resendAdminQuote(detail.id);
      if (res.ok) {
        setFeedback(`Quote reminder email resent to ${detail.clientEmail} via ${res.channel}.`);
      } else {
        setActionError(res.error || `Quote reminder logged (${res.channel}), email relay not configured.`);
      }
      await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not resend quote email.');
    } finally {
      setResendBusyId(null);
    }
  };

  const handleResendDisclosure = async (form: DisclosureFormRecord) => {
    setResendBusyId(`disc-${form.id}`);
    setActionError(null);
    setFeedback(null);
    try {
      const res = await resendAdminDisclosure(form.id);
      if (res.ok) {
        setFeedback(`Disclosure reminder email resent to ${form.clientEmail} via ${res.channel}.`);
      } else {
        setActionError(res.error || `Reminder logged (${res.channel}), email relay not configured.`);
      }
      if (detail) await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not resend disclosure reminder.');
    } finally {
      setResendBusyId(null);
    }
  };

  const handlePublishHealed = async (item: HealedPhotoSubmission) => {
    const edits = healedEdits[item.id] || {
      title: item.title,
      timeframe: item.timeframe,
      caption: item.caption,
    };
    setHealedBusyId(item.id);
    setActionError(null);
    setFeedback(null);
    try {
      const updated = await publishAdminHealedPhoto(item.id, edits);
      setHealedItems((prev) => prev.map((x) => (x.id === item.id ? updated : x)));
      await refreshCms();
      setFeedback(`Published "${updated.title}" to the Aftercare & Healed Gallery!`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not publish healed photo.');
    } finally {
      setHealedBusyId(null);
    }
  };

  const handleDeleteHealed = async (id: string) => {
    setHealedBusyId(id);
    setActionError(null);
    try {
      await deleteAdminHealedPhoto(id);
      setHealedItems((prev) => prev.filter((x) => x.id !== id));
      setFeedback('Removed healed photo submission.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not remove healed photo.');
    } finally {
      setHealedBusyId(null);
    }
  };

  const handleDeleteDisclosure = async (disclosureId: string) => {
    if (!detail) return;
    setActionError(null);
    try {
      await deleteAdminDisclosureForm(disclosureId);
      setFeedback('Removed disclosure form.');
      await refreshSelected(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not remove disclosure form.');
    }
  };

  const handleAdminMiniEditorConfirm = async (result: MediaMiniEditorResult) => {
    const task = pendingAdminMedia;
    setPendingAdminMedia(null);
    if (!task) return;
    await task.applyFile(result.file);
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

  const counts = queueData?.counts;
  const awaitingQuoteCount = counts?.awaiting_quotation ?? 0;
  const depositPendingCount = counts?.deposit_pending_verification ?? 0;
  const actionableCount = awaitingQuoteCount + depositPendingCount;

  const activeDepositPct = detail?.depositPercent ?? cms.studioSettings.depositPercent ?? 50;
  const parsedQuotePreview = Number(quoteTotalInput);
  const hasValidPreview = Number.isFinite(parsedQuotePreview) && parsedQuotePreview >= 100;
  const previewDeposit = hasValidPreview ? Math.round((Math.round(parsedQuotePreview) * activeDepositPct) / 100) : 0;
  const previewBalance = hasValidPreview ? Math.max(0, Math.round(parsedQuotePreview) - previewDeposit) : 0;

  const detailTrackUrl =
    typeof window !== 'undefined' && detail
      ? `${window.location.origin}/track?ref=${encodeURIComponent(detail.reference)}`
      : detail
        ? `/track?ref=${encodeURIComponent(detail.reference)}`
        : '';

  const clientWhatsAppHref = detail
    ? buildClientWhatsAppHref(
        detail.clientPhone,
        detail.quotedTotalZar !== null
          ? `Hi ${detail.clientName}! Your RainSmiles Ink quote for ${detail.reference} is ready: Total R${detail.quotedTotalZar}.00 (${detail.depositPercent}% deposit: R${detail.depositZar}.00, balance: R${detail.finalBalanceZar}.00). Review and accept here: ${detailTrackUrl}`
          : `Hi ${detail.clientName}! We received your RainSmiles Ink tattoo request (${detail.reference}) for ${detail.slotDate} at ${detail.slotTime}. We are reviewing your details and will share your quote shortly.`
      )
    : null;

  const availableSlotTimes = cms.scheduling.slotTimes;
  const availableArtists =
    cms.scheduling.artists.length > 0 ? cms.scheduling.artists : BUSINESS_CONFIG.artists;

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

          <div className="flex flex-wrap items-center gap-3">
            {actionableCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setTab('queue');
                  setStatusFilter(
                    awaitingQuoteCount > 0 ? 'awaiting_quotation' : 'deposit_pending_verification'
                  );
                }}
                className="inline-flex items-center gap-2 rounded-sm border border-[#F59E0B]/55 bg-[#F59E0B]/15 px-3 py-1.5 text-xs font-medium text-[#EED084] hover:bg-[#F59E0B]/25"
              >
                <Bell className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                {actionableCount} Action Required
                <span className="font-mono text-[10px] text-[#F6EFE0]/80">
                  ({awaitingQuoteCount} quote · {depositPendingCount} POP)
                </span>
              </button>
            )}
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
              { id: 'queue' as const, label: `Quotes & Deposits (${actionableCount})` },
              {
                id: 'healed' as const,
                label: `Healed Photos (${healedItems.filter((h) => h.status === 'pending').length})`,
              },
              { id: 'calendar' as const, label: 'Google Calendar' },
              { id: 'cms' as const, label: 'Site CMS & Settings' },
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

        {/* PROMINENT ADMIN NOTIFICATION EMAIL BAR */}
        {tab === 'queue' && (
          <form
            onSubmit={handleSaveNotifEmail}
            className="mb-5 flex flex-wrap items-center justify-between gap-3 border border-[#D4A857]/25 bg-[#0B1F3D]/80 px-4 py-3"
          >
            <div className="flex items-start gap-2.5">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#D4A857]" aria-hidden="true" />
              <div>
                <p className="text-xs font-medium text-[#F6EFE0]">
                  Admin Booking Notification Email
                </p>
                <p className="text-[11px] text-[#C7B897]">
                  Notified on new requests, quote acceptances, deposit POPs, final balance proofs, and signed disclosures.{' '}
                  {notifRelayConfigured ? (
                    <span className="text-[#34D399]">
                      Live email relay active ({notifRelayProvider}).
                    </span>
                  ) : (
                    <span className="text-[#EED084]">
                      In-app only — configure RESEND_API_KEY or NOTIFICATION_WEBHOOK_URL for outbound email.
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="email"
                aria-label="Admin notification email"
                value={notifEmailInput}
                onChange={(e) => setNotifEmailInput(e.target.value)}
                placeholder="bookings@rainsmilesink.co.za"
                className="w-64 rounded-sm border border-[#D4A857]/35 bg-[#06142B] px-3 py-1.5 text-xs text-[#F6EFE0] placeholder:text-[#C7B897]/50"
              />
              <button
                type="submit"
                disabled={notifSaving}
                className="rounded-sm border border-[#D4A857] bg-[#D4A857]/15 px-3.5 py-1.5 text-xs font-semibold text-[#EED084] hover:bg-[#D4A857]/25 disabled:opacity-50"
              >
                {notifSaving ? 'Saving…' : 'Save Email'}
              </button>
              <button
                type="button"
                disabled={notifTesting}
                onClick={handleSendTestEmail}
                className="rounded-sm border border-[#D4A857]/40 px-3 py-1.5 text-xs text-[#F6EFE0] hover:border-[#EED084] disabled:opacity-50"
              >
                {notifTesting ? 'Sending…' : 'Send Test Email'}
              </button>
            </div>
          </form>
        )}

        {/* QUEUE & CLIENT RECORDS VIEW */}
        {(tab === 'queue' || tab === 'clients') && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left Ledger */}
            <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 lg:col-span-7">
              <div className="border-b border-[#D4A857]/15 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h1 className="font-display text-lg font-semibold text-[#F6EFE0]">
                    {tab === 'clients' ? 'Client Booking Records' : 'Quotations & Deposit Queue'}
                  </h1>
                  <button
                    type="button"
                    onClick={() => loadBookings()}
                    className="inline-flex items-center gap-1 rounded-sm border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#EED084] hover:border-[#EED084]"
                  >
                    <RefreshCw className={`h-3 w-3 ${queueLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                <div className="mt-4 space-y-3">
                  <div className="relative max-w-xs">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#C7B897]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search Tattoo-XXXXXX / Client…"
                      className="w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] py-2 pl-9 pr-3 text-xs text-[#F6EFE0] placeholder:text-[#C7B897]/50"
                    />
                  </div>

                  {tab === 'queue' && (
                    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Status Filter">
                      {[
                        { key: 'all', label: `All (${counts?.all ?? 0})` },
                        { key: 'awaiting_quotation', label: `Awaiting Quote (${awaitingQuoteCount})` },
                        { key: 'quoted', label: `Quoted (${counts?.quoted ?? 0})` },
                        { key: 'accepted', label: `Accepted (${counts?.accepted ?? 0})` },
                        { key: 'deposit_pending_verification', label: `Deposit Pending (${depositPendingCount})` },
                        { key: 'confirmed', label: `Confirmed (${counts?.confirmed ?? 0})` },
                        { key: 'completed', label: `Completed (${counts?.completed ?? 0})` },
                        { key: 'rejected', label: `Rejected (${counts?.rejected ?? 0})` },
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
                      <th className="px-4 py-3 text-right font-medium">Quote</th>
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
                          No booking submissions match this filter yet. New quote requests appear here immediately.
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
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#C7B897] whitespace-nowrap">
                            {row.quotedTotalZar !== null ? `R${row.quotedTotalZar}.00` : 'Pending'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F6EFE0] whitespace-nowrap">
                            {row.depositZar > 0 ? `R${row.depositZar}.00` : '—'}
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

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D4A857]/15 bg-[#06142B]/50 px-5 py-3 text-xs text-[#C7B897]">
                <span className="font-mono tabular-nums">
                  Pending POP: {depositPendingCount} (R{counts?.pendingTotalZar ?? 0}.00) · Awaiting quote: {awaitingQuoteCount}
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

            {/* Right Lifecycle Workspace */}
            <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5 lg:col-span-5">
              {detailLoading ? (
                <p className="py-12 text-center text-xs text-[#C7B897]">
                  Loading booking workspace &amp; signed links…
                </p>
              ) : !detail ? (
                <div className="py-14 text-center">
                  <p className="font-display text-base text-[#EED084]">Booking Workspace</p>
                  <p className="mt-2 text-xs text-[#C7B897]">
                    Select a booking row to issue a quote, verify a 50% deposit POP, record final balance payment, or follow up on WhatsApp.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Header + Quick Links */}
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
                    <p className="mt-0.5 text-xs text-[#C7B897]">
                      {detail.clientEmail} · {detail.clientPhone}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {clientWhatsAppHref && (
                        <a
                          href={clientWhatsAppHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-sm border border-[#10B981]/55 bg-[#10B981]/15 px-3 py-1.5 text-[11px] font-medium text-[#F6EFE0] hover:bg-[#10B981]/25"
                        >
                          <MessageCircle className="h-3.5 w-3.5 text-[#10B981]" />
                          WhatsApp Client
                        </a>
                      )}
                      <a
                        href={`/track?ref=${encodeURIComponent(detail.reference)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 px-3 py-1.5 text-[11px] text-[#EED084] hover:border-[#EED084]"
                      >
                        Client Track Page
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => setConfirmDeleteBooking(detail)}
                        className="ml-auto inline-flex items-center gap-1.5 rounded-sm border border-[#F43F5E]/45 bg-[#F43F5E]/10 px-3 py-1.5 text-[11px] font-medium text-[#F43F5E] hover:bg-[#F43F5E]/20 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Delete Booking
                      </button>
                    </div>
                  </div>

                  {/* Placement, Story & Client Design Reference */}
                  <div className="border border-[#D4A857]/20 bg-[#06142B] p-3.5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#D4A857]">
                      Design Request &amp; Placement
                    </p>
                    <p className="mt-1.5 text-xs text-[#F6EFE0]">
                      <strong className="text-[#C7B897]">Placement:</strong> {detail.placement}
                    </p>
                    <p className="mt-0.5 text-xs text-[#F6EFE0]">
                      <strong className="text-[#C7B897]">Style:</strong> {detail.styleName}
                    </p>
                    {detail.storyNotes && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#C7B897]">
                        {detail.storyNotes}
                      </p>
                    )}
                    {detail.referenceSignedUrl && (
                      <div className="mt-3">
                        <div className="flex items-center justify-between text-[10px] text-[#C7B897]">
                          <span>Client Reference ({detail.referenceOriginalName || 'file'})</span>
                          <a
                            href={detail.referenceSignedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#EED084] hover:underline"
                          >
                            Open <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                        {detail.referenceMimeType?.startsWith('image/') && (
                          <img
                            src={detail.referenceSignedUrl}
                            alt={`Client design reference for ${detail.reference}`}
                            className="mt-1.5 max-h-40 w-full object-contain bg-[#051024]"
                          />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Step 2: Accept & Quote Form */}
                  {(detail.status === 'awaiting_quotation' ||
                    detail.status === 'quoted' ||
                    detail.status === 'declined') && (
                    <form
                      onSubmit={handleIssueQuote}
                      className="space-y-3 border border-[#D4A857]/40 bg-[#06142B] p-4"
                    >
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#EED084]">
                        {detail.status === 'awaiting_quotation'
                          ? 'Step 2: Accept & Issue Quotation'
                          : 'Revise Quotation'}
                      </p>
                      <div>
                        <label htmlFor="adm-quote-total" className="block text-[11px] text-[#C7B897]">
                          Total Tattoo Quotation (ZAR)
                        </label>
                        <input
                          id="adm-quote-total"
                          type="number"
                          min={100}
                          step={50}
                          required
                          value={quoteTotalInput}
                          onChange={(e) => setQuoteTotalInput(e.target.value)}
                          placeholder="e.g. 2400"
                          className="mt-1 w-full rounded-sm border border-[#D4A857]/35 bg-[#0B1F3D] px-3 py-2 font-mono text-sm text-[#F6EFE0]"
                        />
                      </div>
                      {hasValidPreview && (
                        <div className="grid grid-cols-2 gap-2 border border-[#D4A857]/20 bg-[#0B1F3D]/70 p-2.5 text-[11px]">
                          <div>
                            <p className="text-[#C7B897]">{activeDepositPct}% Deposit Due</p>
                            <p className="font-mono text-sm font-semibold text-[#EED084]">
                              R{previewDeposit.toLocaleString('en-ZA')}.00
                            </p>
                          </div>
                          <div>
                            <p className="text-[#C7B897]">Remaining Balance</p>
                            <p className="font-mono text-sm font-semibold text-[#F6EFE0]">
                              R{previewBalance.toLocaleString('en-ZA')}.00
                            </p>
                          </div>
                        </div>
                      )}
                      <div>
                        <label htmlFor="adm-quote-notes" className="block text-[11px] text-[#C7B897]">
                          Quote Notes (sessions, sizing, prep)
                        </label>
                        <textarea
                          id="adm-quote-notes"
                          rows={2}
                          value={quoteNotesInput}
                          onChange={(e) => setQuoteNotesInput(e.target.value)}
                          placeholder="Optional notes shown on the client quote…"
                          className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                        />
                      </div>
                      {detail.status === 'awaiting_quotation' && (!detail.disclosures || detail.disclosures.length === 0) && (
                        <label className="flex items-start gap-2 text-[11px] text-[#C7B897]">
                          <input
                            type="checkbox"
                            checked={sendDisclosureWithQuote}
                            onChange={(e) => setSendDisclosureWithQuote(e.target.checked)}
                            className="mt-0.5 accent-[#D4A857]"
                          />
                          <span>
                            Also send Branded RainSmiles Ink Disclosure &amp; Consent Form to client&apos;s account when issuing quote
                          </span>
                        </label>
                      )}
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="w-full rounded-sm bg-[#D4A857] px-3 py-2.5 text-xs font-semibold tracking-[0.06em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
                      >
                        {actionBusy
                          ? 'ISSUING QUOTE…'
                          : detail.status === 'awaiting_quotation'
                            ? 'ACCEPT & SEND QUOTE'
                            : 'UPDATE & RE-SEND QUOTE'}
                      </button>
                    </form>
                  )}

                  {/* Modular Quote Preview once quoted */}
                  {detail.quotedTotalZar !== null && (
                    <div className="space-y-2">
                      <QuoteTemplate
                        compact
                        reference={detail.reference}
                        clientName={detail.clientName}
                        artistName={detail.artistName}
                        slotDate={detail.slotDate}
                        slotTime={detail.slotTime}
                        placement={detail.placement}
                        quotedTotalZar={detail.quotedTotalZar}
                        depositPercent={detail.depositPercent}
                        depositZar={detail.depositZar}
                        finalBalanceZar={detail.finalBalanceZar}
                        quoteNotes={detail.quoteNotes}
                        quotedAt={detail.quotedAt}
                        businessRegNumber={cms.studioSettings.businessRegNumber}
                      />
                      <button
                        type="button"
                        disabled={resendBusyId === `quote-${detail.id}`}
                        onClick={handleResendQuote}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-[#D4A857]/45 bg-[#06142B] px-3 py-2 text-[11px] font-semibold text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        {resendBusyId === `quote-${detail.id}`
                          ? 'Resending Quote Email…'
                          : 'Resend Quote & Next Steps Email'}
                      </button>
                    </div>
                  )}

                  {/* Signed Proof of Payment Preview */}
                  {(detail.proofSignedUrl ||
                    detail.status === 'deposit_pending_verification' ||
                    detail.status === 'pending_verification' ||
                    detail.status === 'confirmed' ||
                    detail.status === 'completed' ||
                    detail.status === 'rejected') && (
                    <div>
                      <div className="flex items-center justify-between">
                        <h3 className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#D4A857]">
                          {detail.depositPercent}% Deposit Proof of Payment (5m Link)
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
                          <p className="text-xs text-[#C7B897]">No proof of payment uploaded yet.</p>
                        ) : detail.proofMimeType?.startsWith('image/') ? (
                          <img
                            src={detail.proofSignedUrl}
                            alt={`Proof of payment for ${detail.reference}`}
                            className="max-h-56 w-full object-contain"
                          />
                        ) : (
                          <div className="space-y-2 py-4 text-center">
                            <p className="font-mono text-xs text-[#F6EFE0]">
                              {detail.proofOriginalName}
                            </p>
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
                  )}

                  {/* Step 5: Deposit Verification Actions */}
                  {(detail.status === 'deposit_pending_verification' ||
                    detail.status === 'pending_verification') && (
                    <div className="space-y-2.5 border border-[#F59E0B]/45 bg-[#06142B] p-4">
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#EED084]">
                        Step 5: Verify {detail.depositPercent}% Deposit
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleDecision('confirmed')}
                          className="rounded-sm bg-[#D4A857] px-3 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
                        >
                          Approve Deposit
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleDecision('rejected')}
                          className="rounded-sm border border-[#F43F5E]/60 bg-[#F43F5E]/15 px-3 py-2 text-xs font-semibold text-[#F6EFE0] hover:bg-[#F43F5E]/25 disabled:opacity-50"
                        >
                          Reject (Requires Reason)
                        </button>
                      </div>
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
                        className="w-full rounded-sm border border-[#D4A857]/25 bg-[#0B1F3D] px-2.5 py-1.5 text-[11px] text-[#F6EFE0]"
                      />
                    </div>
                  )}

                  {/* Step 6: Mark Completed & Record Final Balance */}
                  {detail.status === 'confirmed' && (
                    <form
                      onSubmit={handleCompleteSession}
                      className="space-y-3 border border-[#10B981]/45 bg-[#06142B] p-4"
                    >
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#10B981]">
                        Step 6: Complete Session &amp; Final Balance (R{detail.finalBalanceZar}.00)
                      </p>
                      {(detail.finalBalanceStatus === 'pending_verification' ||
                        detail.finalReceiptSignedUrl) && (
                        <div className="border border-[#F59E0B]/45 bg-[#F59E0B]/10 p-2.5 text-[11px]">
                          <p className="font-medium text-[#EED084]">
                            {detail.finalBalanceStatus === 'pending_verification'
                              ? 'Client uploaded final balance EFT proof under this same reference.'
                              : 'Final balance proof attached:'}
                          </p>
                          {detail.finalReceiptSignedUrl && (
                            <div className="mt-1.5 space-y-1.5">
                              <a
                                href={detail.finalReceiptSignedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#EED084] hover:underline"
                              >
                                View Client Balance Proof ({detail.finalReceiptOriginalName || 'file'})
                                <ExternalLink className="h-3 w-3" />
                              </a>
                              {detail.finalReceiptMimeType?.startsWith('image/') && (
                                <img
                                  src={detail.finalReceiptSignedUrl}
                                  alt={`Final balance proof for ${detail.reference}`}
                                  className="max-h-40 w-full bg-[#051024] object-contain"
                                />
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        {(['eft', 'cash'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setFinalMethod(m)}
                            className={`rounded-sm border py-1.5 text-xs font-medium uppercase ${
                              finalMethod === m
                                ? 'border-[#10B981] bg-[#10B981]/20 text-[#F6EFE0]'
                                : 'border-[#D4A857]/25 text-[#C7B897]'
                            }`}
                          >
                            Paid via {m}
                          </button>
                        ))}
                      </div>
                      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/40 bg-[#0B1F3D]/50 px-3 py-2 text-[11px] text-[#EED084] hover:border-[#EED084]">
                        <Upload className="h-3.5 w-3.5" />
                        {receiptFile ? receiptFile.name : 'Optional: Upload Final Balance Receipt'}
                        <input
                          type="file"
                          accept=".pdf,image/jpeg,image/png,image/webp"
                          onChange={handleReceiptChange}
                          className="sr-only"
                        />
                      </label>
                      <input
                        type="text"
                        value={finalNotes}
                        onChange={(e) => setFinalNotes(e.target.value)}
                        placeholder="Optional completion notes…"
                        className="w-full rounded-sm border border-[#D4A857]/25 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                      />
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="w-full rounded-sm bg-[#10B981] px-3 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#34D399] disabled:opacity-50"
                      >
                        {actionBusy ? 'SAVING…' : 'MARK COMPLETED & BALANCE PAID'}
                      </button>
                    </form>
                  )}

                  {/* Completed Receipt Summary */}
                  {detail.status === 'completed' && (
                    <div className="border border-[#10B981]/35 bg-[#10B981]/10 p-3.5 text-xs">
                      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#34D399]">
                        Session Completed &amp; Paid in Full
                      </p>
                      <p className="mt-1 text-[#F6EFE0]">
                        Final balance R{detail.finalBalanceZar}.00 received via{' '}
                        <strong className="uppercase">{detail.finalBalanceMethod || '—'}</strong>
                        {detail.finalBalancePaidAt
                          ? ` on ${new Date(detail.finalBalancePaidAt).toLocaleString()}`
                          : ''}
                        .
                      </p>
                      {detail.finalBalanceNotes && (
                        <p className="mt-1 text-[11px] text-[#C7B897]">{detail.finalBalanceNotes}</p>
                      )}
                      {detail.finalReceiptSignedUrl && (
                        <a
                          href={detail.finalReceiptSignedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#EED084] hover:underline"
                        >
                          View Private Balance Receipt ({detail.finalReceiptOriginalName || 'file'})
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  )}

                  {/* Disclosure & Consent Forms (Available on ALL statuses including Awaiting Quote) */}
                  <div className="space-y-3 border border-[#D4A857]/30 bg-[#06142B] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <FileText className="h-3.5 w-3.5 text-[#D4A857]" aria-hidden="true" />
                        <h3 className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#EED084]">
                          Disclosure &amp; Consent Forms
                        </h3>
                      </div>
                      <button
                        type="button"
                        disabled={pdfBusyId === 'admin-blank-preview'}
                        onClick={() => handleDownloadAdminBrandedPdf()}
                        className="inline-flex items-center gap-1 rounded-sm border border-[#D4A857]/40 px-2.5 py-1 text-[10px] text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        {pdfBusyId === 'admin-blank-preview' ? 'Generating…' : 'Preview Branded PDF'}
                      </button>
                    </div>

                    {detail.disclosures && detail.disclosures.length > 0 ? (
                      <ul className="space-y-2">
                        {detail.disclosures.map((form) => {
                          const isAck = form.status === 'acknowledged';
                          return (
                            <li
                              key={form.id}
                              className="space-y-2 border border-[#D4A857]/20 bg-[#0B1F3D]/70 p-2.5 text-[11px]"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="font-medium text-[#F6EFE0]">{form.title}</p>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`rounded-sm border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                                        isAck
                                          ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#34D399]'
                                          : 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#EED084]'
                                      }`}
                                    >
                                      {isAck
                                        ? form.completionMethod === 'printed_upload'
                                          ? 'SIGNED · UPLOADED COPY'
                                          : `SIGNED DIGITALLY · ${form.signatureName}`
                                        : 'SENT · AWAITING SIGNATURE'}
                                    </span>
                                    {form.acknowledgedAt && (
                                      <span className="font-mono text-[9px] text-[#C7B897]">
                                        {new Date(form.acknowledgedAt).toLocaleString()}
                                      </span>
                                    )}
                                  </div>
                                  {form.signedIp && (
                                    <p className="mt-0.5 font-mono text-[9px] text-[#C7B897]/80">
                                      Audit IP: {form.signedIp}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDisclosure(form.id)}
                                  aria-label="Remove disclosure form"
                                  className="text-[#C7B897] hover:text-[#F43F5E]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>

                              {form.signedFields && (
                                <div className="grid gap-1 border border-[#D4A857]/15 bg-[#06142B] p-2 text-[10px] text-[#C7B897]">
                                  {form.signedFields.idOrPassport && (
                                    <span>
                                      ID/Passport: <strong className="font-mono text-[#F6EFE0]">{form.signedFields.idOrPassport}</strong>
                                    </span>
                                  )}
                                  {form.signedFields.emergencyContactName && (
                                    <span>
                                      Emergency: <strong className="text-[#F6EFE0]">{form.signedFields.emergencyContactName} ({form.signedFields.emergencyContactPhone})</strong>
                                    </span>
                                  )}
                                  {form.signedFields.allergiesOrConditions && (
                                    <span>
                                      Medical/Allergies: <strong className="text-[#F6EFE0]">{form.signedFields.allergiesOrConditions}</strong>
                                    </span>
                                  )}
                                </div>
                              )}

                              {form.signatureSignedUrl && (
                                <div className="max-w-[220px] overflow-hidden rounded-sm border border-[#D4A857]/25 bg-[#F6EFE0] p-1.5">
                                  <img
                                    src={form.signatureSignedUrl}
                                    alt={`Signature for ${form.bookingReference}`}
                                    className="h-14 w-full object-contain"
                                  />
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-3">
                                <button
                                  type="button"
                                  disabled={pdfBusyId === form.id}
                                  onClick={() => handleDownloadAdminBrandedPdf(form)}
                                  className="inline-flex items-center gap-1 text-[10px] text-[#EED084] hover:underline disabled:opacity-50"
                                >
                                  <Download className="h-3 w-3" aria-hidden="true" />
                                  {pdfBusyId === form.id
                                    ? 'Building PDF…'
                                    : isAck
                                      ? 'Download Signed Branded PDF'
                                      : 'Download Branded PDF'}
                                </button>
                                {!isAck && (
                                  <button
                                    type="button"
                                    disabled={resendBusyId === `disc-${form.id}`}
                                    onClick={() => handleResendDisclosure(form)}
                                    className="inline-flex items-center gap-1 text-[10px] font-medium text-[#38BDF8] hover:underline disabled:opacity-50"
                                  >
                                    <Send className="h-3 w-3" aria-hidden="true" />
                                    {resendBusyId === `disc-${form.id}`
                                      ? 'Sending…'
                                      : 'Resend Reminder'}
                                  </button>
                                )}
                                {form.fileUrl && (
                                  form.fileUrl.startsWith('data:') ? (
                                    <a
                                      href={form.fileUrl}
                                      download={form.fileName || 'Consent-Form.pdf'}
                                      className="inline-flex items-center gap-1 text-[10px] text-[#C7B897] hover:underline"
                                    >
                                      Custom Attachment ({form.fileName || 'PDF'})
                                    </a>
                                  ) : (
                                    <a
                                      href={form.fileUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[10px] text-[#C7B897] hover:underline"
                                    >
                                      Custom Attachment ({form.fileName || 'PDF'})
                                      <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  )
                                )}
                                {form.signatureSignedUrl && (
                                  form.signatureSignedUrl.startsWith('data:') ? (
                                    <a
                                      href={form.signatureSignedUrl}
                                      download={`signature-${form.bookingReference}.png`}
                                      className="inline-flex items-center gap-1 text-[10px] text-[#34D399] hover:underline"
                                    >
                                      Download Signature PNG
                                    </a>
                                  ) : (
                                    <a
                                      href={form.signatureSignedUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[10px] text-[#34D399] hover:underline"
                                    >
                                      Signature PNG (5m signed link)
                                      <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  )
                                )}
                                {form.signedDocumentUrl && (
                                  form.signedDocumentUrl.startsWith('data:') ? (
                                    <a
                                      href={form.signedDocumentUrl}
                                      download={`signed-copy-${form.bookingReference}`}
                                      className="inline-flex items-center gap-1 text-[10px] text-[#34D399] hover:underline"
                                    >
                                      Download Signed Copy
                                    </a>
                                  ) : (
                                    <a
                                      href={form.signedDocumentUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[10px] text-[#34D399] hover:underline"
                                    >
                                      Signed Copy (5m signed link)
                                      <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  )
                                )}
                              </div>

                              <label className="mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#D4A857]/30 px-2 py-1 text-[10px] text-[#EED084] hover:border-[#EED084]">
                                <Upload className="h-3 w-3" aria-hidden="true" />
                                {isAck
                                  ? 'Replace with in-person scan/photo'
                                  : 'Upload signed in-person scan/photo'}
                                <input
                                  type="file"
                                  accept="application/pdf,image/jpeg,image/png"
                                  disabled={disclosureBusy}
                                  onChange={(e) => handleAdminSignedDisclosureUpload(e, form.id)}
                                  className="sr-only"
                                />
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-[11px] text-[#C7B897]">
                        No disclosure forms sent for this booking yet. You can dispatch the branded RainSmiles Ink Consent Form now or auto-send it with your quote.
                      </p>
                    )}

                    <form onSubmit={handleSendDisclosure} className="space-y-2 border-t border-[#D4A857]/15 pt-2.5">
                      <input
                        type="text"
                        aria-label="Disclosure form title"
                        value={disclosureTitle}
                        onChange={(e) => setDisclosureTitle(e.target.value)}
                        placeholder="Disclosure form title"
                        className="w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                      />
                      <textarea
                        rows={2}
                        aria-label="Disclosure instructions"
                        value={disclosureInstructions}
                        onChange={(e) => setDisclosureInstructions(e.target.value)}
                        placeholder="Instructions for client…"
                        className="w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                      />
                      <label className="flex items-center gap-2 text-[11px] text-[#C7B897]">
                        <input
                          type="checkbox"
                          checked={disclosureAttachConsent}
                          onChange={(e) => setDisclosureAttachConsent(e.target.checked)}
                          className="accent-[#D4A857]"
                        />
                        {cms.studioSettings.consentFormUrl
                          ? `Attach studio template (${cms.studioSettings.consentFormName || 'Custom Consent PDF'})`
                          : 'Attach Branded RainSmiles Ink Disclosure & Consent PDF (logo & taglines preserved)'}
                      </label>
                      <button
                        type="submit"
                        disabled={disclosureBusy}
                        className="w-full rounded-sm border border-[#D4A857]/55 bg-[#D4A857]/15 px-3 py-1.5 text-[11px] font-semibold tracking-[0.06em] text-[#EED084] hover:bg-[#D4A857]/25 disabled:opacity-50"
                      >
                        {disclosureBusy ? 'SENDING…' : 'SEND TO CLIENT'}
                      </button>
                    </form>
                  </div>

                  {/* Immutable Audit Log */}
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
                Prevent client requests during private sessions, travel, or maintenance. Edit recurring days, hours, and artists in Site CMS &rarr; Schedule &amp; Artists.
              </p>
              <div>
                <label htmlFor="blk-artist" className="block text-xs text-[#C7B897]">Artist</label>
                <select
                  id="blk-artist"
                  value={blockArtistId}
                  onChange={(e) => setBlockArtistId(e.target.value)}
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
                >
                  {availableArtists.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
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
                  {availableSlotTimes.map((t) => (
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

        {/* GOOGLE CALENDAR SYNC TAB */}
        {tab === 'calendar' && (
          <AdminGoogleCalendarTab
            confirmedBookings={confirmedBookings}
            onBookingLinked={() => {
              loadConfirmedBookings();
              loadBookings();
            }}
          />
        )}

        {/* HEALED PHOTOS REVIEW & PUBLISH TAB */}
        {tab === 'healed' && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5">
              <div>
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-[#EED084]">
                  <Camera className="h-5 w-5 text-[#D4A857]" aria-hidden="true" />
                  Client Healed Tattoo Photo Submissions
                </h2>
                <p className="mt-1 text-xs text-[#C7B897]">
                  Review healed tattoo photos sent from Client Accounts and publish directly to the public Aftercare &amp; Healed Gallery.
                </p>
              </div>
              <button
                type="button"
                onClick={loadHealedPhotos}
                disabled={healedLoading}
                className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/40 px-3.5 py-2 text-xs text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {healedLoading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>

            {healedItems.length === 0 ? (
              <div className="border border-[#D4A857]/20 bg-[#0B1F3D]/50 p-12 text-center text-sm text-[#C7B897]">
                No client healed tattoo photos submitted yet. Clients are invited to upload healed photos automatically in their session completion receipt email.
              </div>
            ) : (
              <div className="grid gap-5 md:grid-cols-2">
                {healedItems.map((item) => {
                  const edits = healedEdits[item.id] || {
                    title: item.title,
                    timeframe: item.timeframe,
                    caption: item.caption,
                  };
                  const isBusy = healedBusyId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="overflow-hidden border border-[#D4A857]/30 bg-[#0B1F3D]/85 text-xs"
                    >
                      {item.previewSignedUrl && (
                        <img
                          src={item.previewSignedUrl}
                          alt={item.title}
                          className="h-60 w-full bg-[#06142B] object-contain"
                        />
                      )}
                      <div className="space-y-3 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-[#F6EFE0]">
                              {item.clientName}{' '}
                              <span className="font-mono text-[11px] font-normal text-[#C7B897]">
                                ({item.clientEmail})
                              </span>
                            </p>
                            <p className="font-mono text-[11px] text-[#D4A857]">
                              Ref: {item.bookingReference} · Sent{' '}
                              {new Date(item.submittedAt).toLocaleDateString()}
                            </p>
                          </div>
                          <span
                            className={`rounded-sm border px-2 py-0.5 font-mono text-[10px] uppercase ${
                              item.status === 'published'
                                ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#34D399]'
                                : 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#EED084]'
                            }`}
                          >
                            {item.status === 'published' ? 'Published' : 'Pending Review'}
                          </span>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            value={edits.title}
                            onChange={(e) =>
                              setHealedEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edits, title: e.target.value },
                              }))
                            }
                            placeholder="Gallery Title"
                            className="rounded-sm border border-[#D4A857]/25 bg-[#06142B] px-2.5 py-1.5 text-[#F6EFE0]"
                          />
                          <input
                            type="text"
                            value={edits.timeframe}
                            onChange={(e) =>
                              setHealedEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edits, timeframe: e.target.value },
                              }))
                            }
                            placeholder="Healed Timeframe"
                            className="rounded-sm border border-[#D4A857]/25 bg-[#06142B] px-2.5 py-1.5 text-[#F6EFE0]"
                          />
                          <textarea
                            rows={2}
                            value={edits.caption}
                            onChange={(e) =>
                              setHealedEdits((prev) => ({
                                ...prev,
                                [item.id]: { ...edits, caption: e.target.value },
                              }))
                            }
                            placeholder="Caption for Aftercare Gallery…"
                            className="rounded-sm border border-[#D4A857]/25 bg-[#06142B] px-2.5 py-1.5 text-[#F6EFE0] sm:col-span-2"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handlePublishHealed(item)}
                            className="flex-1 rounded-sm bg-[#D4A857] px-3 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
                          >
                            {isBusy
                              ? 'Working…'
                              : item.status === 'published'
                                ? 'Republish to Aftercare Gallery'
                                : 'Publish to Aftercare Gallery'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteHealed(item.id)}
                            aria-label="Delete healed photo submission"
                            className="inline-flex items-center gap-1 rounded-sm border border-[#F43F5E]/40 px-3 py-2 text-xs text-[#F43F5E] hover:bg-[#F43F5E]/10 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* SITE CMS & SETTINGS TAB */}
        {tab === 'cms' && <AdminCmsPanel />}
      </div>

      {/* Delete Booking Confirmation Modal (never uses window.confirm) */}
      {confirmDeleteBooking && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Booking Deletion"
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-black/75 p-0 sm:items-center sm:p-4 md:backdrop-blur-sm"
          onClick={() => !actionBusy && setConfirmDeleteBooking(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-sheet-up max-h-[88svh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-lg border border-[#F43F5E]/45 bg-[#0B1F3D] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] text-xs text-[#F6EFE0] shadow-2xl sm:rounded-none sm:pb-6"
          >
            <h3 className="font-display text-lg font-semibold text-[#F43F5E]">
              Delete Booking {confirmDeleteBooking.reference}?
            </h3>
            <p className="mt-2 leading-relaxed text-[#C7B897]">
              This will permanently remove <strong className="text-[#F6EFE0]">{confirmDeleteBooking.clientName}</strong>’s booking for{' '}
              <span className="font-mono text-[#EED084]">
                {confirmDeleteBooking.slotDate} at {confirmDeleteBooking.slotTime}
              </span>
              , free that calendar slot for new clients, and remove attached private uploads and disclosure forms.
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmDeleteBooking(null)}
                className="rounded-sm border border-[#D4A857]/35 px-4 py-2 text-xs text-[#C7B897] hover:text-[#F6EFE0]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleConfirmDeleteBooking}
                className="rounded-sm bg-[#F43F5E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F43F5E]/90 disabled:opacity-60"
              >
                {actionBusy ? 'Deleting…' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingAdminMedia?.file && (
        <Suspense fallback={null}>
          <MediaMiniEditorModal
            file={pendingAdminMedia.file}
            title={pendingAdminMedia.title}
            contextHint={pendingAdminMedia.contextHint}
            onCancel={() => setPendingAdminMedia(null)}
            onConfirm={handleAdminMiniEditorConfirm}
          />
        </Suspense>
      )}
    </div>
  );
}
