import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileDown,
  FileSignature,
  MessageCircle,
  Search,
  Upload,
} from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useClientAuth } from '../context/ClientAuthContext.tsx';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';
import {
  fetchBookingByReference,
  respondToQuote,
  uploadDepositProof,
  uploadFinalBalanceProof,
} from '../services/bookingApi.ts';
import type { ClientBookingStatusView } from '../types/studio.ts';
import { QuoteTemplate } from '../components/QuoteTemplate.tsx';
import { broadcastActiveReference, buildClientWhatsAppHref } from '../components/WhatsAppButton.tsx';
import { useToast } from '../components/StatusToast.tsx';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  awaiting_quotation: { label: 'Awaiting Quotation', color: 'text-[#F59E0B]' },
  quoted: { label: 'Quote Ready — Awaiting Acceptance', color: 'text-[#EED084]' },
  accepted: { label: 'Quote Accepted — Upload 50% Deposit POP', color: 'text-[#EED084]' },
  declined: { label: 'Quote Declined', color: 'text-[#F43F5E]' },
  deposit_pending_verification: { label: 'Deposit Pending Verification', color: 'text-[#F59E0B]' },
  pending_verification: { label: 'Deposit Pending Verification', color: 'text-[#F59E0B]' },
  confirmed: { label: 'Confirmed — Deposit Verified', color: 'text-[#10B981]' },
  completed: { label: 'Session Completed & Paid', color: 'text-[#10B981]' },
  rejected: { label: 'Deposit Rejected — Please Re-upload POP', color: 'text-[#F43F5E]' },
  cancelled: { label: 'Cancelled', color: 'text-[#F43F5E]' },
};

export function TrackBookingPage() {
  const { cms } = useCms();
  const { client } = useClientAuth();
  const [refInput, setRefInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [booking, setBooking] = useState<ClientBookingStatusView | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState('');
  const [popFile, setPopFile] = useState<File | null>(null);
  const [copied, setCopied] = useState(false);

  const { showToast } = useToast();

  useEffect(() => {
    broadcastActiveReference(booking?.reference || null);
  }, [booking?.reference]);

  useEffect(() => {
    return () => {
      broadcastActiveReference(null);
    };
  }, []);

  const loadRef = async (rawRef: string, rawEmail?: string) => {
    const clean = rawRef.trim();
    const cleanEmail = (rawEmail ?? emailInput).trim().toLowerCase();
    if (!clean) return;
    if (!client && !cleanEmail) {
      setBooking(null);
      setError('Please enter both your Tattoo-XXXXXX reference and the email address used on your booking (or sign in to your Client Account).');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const data = await fetchBookingByReference(clean, cleanEmail || undefined);
      setBooking(data);
      setVerifiedEmail(cleanEmail);
    } catch (err) {
      setBooking(null);
      const msg = err instanceof Error ? err.message : 'No matching booking was found.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initial = params.get('ref');
    if (initial) {
      setRefInput(initial);
      if (client?.email) {
        setEmailInput(client.email);
        void loadRef(initial, client.email);
      }
    }
  }, [client?.email]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    void loadRef(refInput, emailInput);
  };

  const handleRespond = async (action: 'accept' | 'decline') => {
    if (!booking) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await respondToQuote(
        booking.reference,
        action,
        declineNote,
        verifiedEmail || emailInput || undefined
      );
      setBooking(updated);
      const nextMsg =
        action === 'accept'
          ? 'Quote accepted! Studio banking details and the 50% deposit proof upload are now unlocked below.'
          : 'You declined this quotation. Feel free to reach out on WhatsApp if you would like adjustments.';
      setMessage(nextMsg);
      showToast(action === 'accept' ? 'Quote accepted — banking details unlocked.' : 'Quotation declined.', action === 'accept' ? 'success' : 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update response.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePopSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    if (!(BUSINESS_CONFIG.bookingPolicy.allowedMimeTypes as readonly string[]).includes(file.type)) {
      setError('Only PDF, JPG, or PNG files are accepted.');
      return;
    }
    if (file.size > BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes) {
      setError(`File must be ${BUSINESS_CONFIG.bookingPolicy.maxFileSizeLabel} or smaller.`);
      return;
    }
    setError(null);
    setPopFile(file);
  };

  const handleUploadPop = async (e: FormEvent) => {
    e.preventDefault();
    if (!booking || !popFile) {
      setError('Please select your EFT proof of payment file first.');
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const base64Data = await fileToBase64(popFile);
      const updated = await uploadDepositProof(
        booking.reference,
        {
          name: popFile.name,
          mimeType: popFile.type,
          base64Data,
        },
        verifiedEmail || emailInput || undefined
      );
      setBooking(updated);
      setPopFile(null);
      const nextMsg =
        'Proof of payment uploaded! Next step: open your Client Account Files Vault to sign your Disclosure & Consent Form before your appointment.';
      setMessage(nextMsg);
      showToast('Deposit POP uploaded. Next: sign your Disclosure Form.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upload proof of payment.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const uploadFinalProofFile = async (file: File) => {
    if (!booking) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const base64Data = await fileToBase64(file);
      const updated = await uploadFinalBalanceProof(
        booking.reference,
        {
          name: file.name,
          mimeType: file.type,
          base64Data,
        },
        verifiedEmail || emailInput || undefined
      );
      setBooking(updated);
      setMessage(
        `Final balance proof uploaded under ${booking.reference}. The studio will verify it and mark your session completed.`
      );
      showToast(`Final balance proof uploaded for ${booking.reference}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upload final balance proof.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalPopSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!booking || !file) return;
    if (!(BUSINESS_CONFIG.bookingPolicy.allowedMimeTypes as readonly string[]).includes(file.type)) {
      setError('Only PDF, JPG, or PNG files are accepted.');
      return;
    }
    if (file.size > BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes) {
      setError(`File must be ${BUSINESS_CONFIG.bookingPolicy.maxFileSizeLabel} or smaller.`);
      return;
    }
    await uploadFinalProofFile(file);
  };

  const copyText = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const waMessage = booking
    ? booking.quotedTotalZar
      ? `Hi RainSmiles Ink! Regarding reference ${booking.reference} (Quote: R${booking.quotedTotalZar}, ${booking.depositPercent}% deposit: R${booking.depositZar}).`
      : `Hi RainSmiles Ink! Following up on my booking request ${booking.reference} for ${booking.slotDate} at ${booking.slotTime}.`
    : 'Hi RainSmiles Ink!';
  const waHref = buildClientWhatsAppHref(cms.studioSettings.whatsappNumber, waMessage);
  const statusMeta = booking
    ? STATUS_LABELS[booking.status] || { label: booking.status, color: 'text-[#C7B897]' }
    : null;

  const canPayDeposit =
    booking &&
    booking.quotedTotalZar !== null &&
    (booking.status === 'accepted' || booking.status === 'rejected');

  return (
    <article className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-6">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          CLIENT BOOKING &amp; QUOTATION PORTAL
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl">
          Track Your Booking &amp; Quote
        </h1>
        <p className="mt-2 text-sm text-[#C7B897]">
          Enter your <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span> reference number to view your quotation, accept it, or upload payments. Want all your references and disclosure forms saved automatically?{' '}
          <Link to="/account" className="text-[#EED084] underline underline-offset-4 hover:text-[#F6EFE0]">
            Open your Client Account
          </Link>
          .
        </p>
      </header>

      <form onSubmit={handleSearch} className="mt-8 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            value={refInput}
            onChange={(e) => setRefInput(e.target.value)}
            placeholder="Reference (e.g. Tattoo-482910)"
            aria-label="Booking reference number"
            autoComplete="off"
            required
            className="w-full rounded-sm border border-[#D4A857]/35 bg-[#0B1F3D] px-4 py-3 font-mono text-sm text-[#F6EFE0] placeholder:text-[#C7B897]/50"
          />
          <input
            type="email"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder={
              client?.email
                ? `Signed in as ${client.email}`
                : 'Email used on booking'
            }
            aria-label="Email address used on booking"
            autoComplete="email"
            required={!client}
            className="w-full rounded-sm border border-[#D4A857]/35 bg-[#0B1F3D] px-4 py-3 text-sm text-[#F6EFE0] placeholder:text-[#C7B897]/50"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#C7B897]/85">
            Private lookup — requires both your reference and matching booking email (or your signed-in account) to protect client quotes and payment uploads.
          </p>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-sm bg-[#D4A857] px-6 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-60"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            {loading ? 'CHECKING…' : 'CHECK STATUS'}
          </button>
        </div>
      </form>

      {message && (
        <div
          role="status"
          aria-live="polite"
          className="mt-6 flex items-center gap-2 border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-3 text-xs text-[#F6EFE0]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
          {message}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-6 border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3 text-xs text-[#F6EFE0]"
        >
          {error}
        </div>
      )}

      {booking && statusMeta && (
        <div className="mt-8 space-y-6 border border-[#D4A857]/30 bg-[#0B1F3D]/80 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#D4A857]/15 pb-4">
            <div>
              <p className="font-mono text-lg font-semibold text-[#EED084]">{booking.reference}</p>
              <p className="mt-1 text-xs text-[#C7B897]">
                {booking.clientName} · {booking.slotDate} at {booking.slotTime} · {booking.placement}
              </p>
            </div>
            <span className={`font-mono text-xs font-semibold uppercase ${statusMeta.color}`}>
              {statusMeta.label}
            </span>
          </div>

          {booking.rejectionReason && (
            <div className="border border-[#F43F5E]/40 bg-[#F43F5E]/10 p-3 text-xs text-[#F6EFE0]">
              <strong className="text-[#F43F5E]">Note from studio:</strong> {booking.rejectionReason}
            </div>
          )}

          {/* Quotation Preview (when quoted) */}
          {booking.quotedTotalZar !== null && (
            <QuoteTemplate
              reference={booking.reference}
              clientName={booking.clientName}
              artistName={booking.artistName}
              slotDate={booking.slotDate}
              slotTime={booking.slotTime}
              placement={booking.placement}
              quotedTotalZar={booking.quotedTotalZar}
              depositPercent={booking.depositPercent}
              depositZar={booking.depositZar}
              finalBalanceZar={booking.finalBalanceZar}
              quoteNotes={booking.quoteNotes}
              quotedAt={booking.quotedAt}
              businessRegNumber={cms.studioSettings.businessRegNumber}
            />
          )}

          {/* Step 3: Client Accept / Decline Quote */}
          {booking.status === 'quoted' && (
            <div className="space-y-3 border-t border-[#D4A857]/20 pt-5">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Respond to Quotation
              </h2>
              <p className="text-xs text-[#C7B897]">
                Accepting reveals our studio banking details so you can pay the {booking.depositPercent}% manual EFT deposit (R{booking.depositZar}.00) and upload proof of payment.
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRespond('accept')}
                  className="rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-60"
                >
                  ACCEPT QUOTE &amp; UNLOCK EFT DETAILS
                </button>
                {waHref && (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-sm border border-[#10B981]/50 bg-[#10B981]/10 px-4 py-2.5 text-xs font-semibold text-[#10B981] hover:bg-[#10B981]/20"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    Discuss on WhatsApp
                  </a>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <input
                  type="text"
                  value={declineNote}
                  onChange={(e) => setDeclineNote(e.target.value)}
                  placeholder="Optional note if declining…"
                  className="flex-1 rounded-sm border border-[#D4A857]/25 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRespond('decline')}
                  className="rounded-sm border border-[#F43F5E]/50 px-4 py-2 text-xs font-medium text-[#F43F5E] hover:bg-[#F43F5E]/10 disabled:opacity-60"
                >
                  Decline Quote
                </button>
              </div>
            </div>
          )}

          {/* Step 4: Banking Details + 50% Deposit POP Upload (unlocked ONLY after acceptance) */}
          {canPayDeposit && (
            <form onSubmit={handleUploadPop} className="space-y-4 border-t border-[#D4A857]/20 pt-5">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Pay {booking.depositPercent}% Deposit via Manual EFT &amp; Upload Proof
              </h2>
              <div className="border border-[#D4A857]/35 bg-[#06142B] p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                  <span className="text-[#C7B897]">Deposit Amount Due</span>
                  <span className="font-mono text-base font-bold text-[#EED084]">
                    R{booking.depositZar.toLocaleString('en-ZA')}.00
                  </span>
                </div>
                <dl className="space-y-1.5 border-t border-[#D4A857]/15 pt-2.5 text-[#C7B897]">
                  <div className="flex justify-between gap-4">
                    <dt>Bank</dt>
                    <dd className="text-[#F6EFE0]">{booking.eftDetails?.bankName || 'Provided on acceptance'}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt>Account Holder</dt>
                    <dd className="text-[#F6EFE0]">{booking.eftDetails?.accountHolder || 'RainSmiles Ink (Pty) Ltd'}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt>Account Number</dt>
                    <dd className="font-mono text-[#F6EFE0]">{booking.eftDetails?.accountNumber || 'Contact studio'}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt>Branch Code</dt>
                    <dd className="font-mono text-[#F6EFE0]">{booking.eftDetails?.branchCode || '—'}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 pt-1">
                    <dt className="text-[#EED084]">Mandatory EFT Reference</dt>
                    <dd className="flex items-center gap-2 font-mono font-semibold text-[#EED084]">
                      {booking.reference}
                      <button
                        type="button"
                        onClick={() => copyText(booking.reference)}
                        className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2 py-0.5 text-[10px]"
                      >
                        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </dd>
                  </div>
                </dl>
              </div>

              <label
                htmlFor="track-pop-input"
                className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/55 bg-[#06142B]/70 px-4 py-3 text-xs text-[#EED084] hover:border-[#EED084]"
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {popFile ? `Selected: ${popFile.name}` : 'Upload Proof of Payment (PDF / JPG / PNG, max 5 MB)'}
                </span>
              </label>
              <input
                id="track-pop-input"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                onChange={handlePopSelect}
                className="sr-only"
              />

              <button
                type="submit"
                disabled={busy || !popFile}
                className="w-full rounded-sm bg-[#D4A857] px-5 py-3 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
              >
                {busy ? 'UPLOADING…' : 'SUBMIT DEPOSIT PROOF OF PAYMENT'}
              </button>
            </form>
          )}

          {(booking.status === 'deposit_pending_verification' ||
            booking.status === 'pending_verification' ||
            booking.status === 'confirmed') && (
            <div className="space-y-3 border border-[#D4A857]/45 bg-[#D4A857]/10 p-4 text-xs">
              <div className="flex items-start gap-2.5">
                <FileSignature className="mt-0.5 h-5 w-5 shrink-0 text-[#EED084]" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-display text-sm font-semibold text-[#EED084]">
                    Next Required Step: Complete Your Disclosure &amp; Consent Form
                  </p>
                  <p className="leading-relaxed text-[#F6EFE0]/90">
                    Before your tattoo session on <strong>{booking.slotDate}</strong> at{' '}
                    <strong>{booking.slotTime}</strong>, every client must sign the RainSmiles Ink
                    Health &amp; Consent Disclosure Form. You can sign digitally online or download,
                    print, sign, and upload a copy inside your Client Account Files Vault.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 pl-7">
                <Link
                  to="/account"
                  className="inline-flex items-center gap-1.5 rounded-sm bg-[#D4A857] px-4 py-2 text-xs font-semibold tracking-[0.06em] text-[#06142B] hover:bg-[#EED084]"
                >
                  Open Files Vault &amp; Sign Form
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <span className="text-[11px] text-[#C7B897]">
                  Bring valid government photo ID (18+) on session day.
                </span>
              </div>
            </div>
          )}

          {booking.status === 'confirmed' && (
            <div className="space-y-3 border-t border-[#10B981]/30 pt-5 text-xs">
              <h2 className="font-display text-base font-semibold text-[#10B981]">
                Deposit Verified — Final Balance Under Same Reference ({booking.reference})
              </h2>
              <p className="text-[#C7B897]">
                Remaining balance due at your session: <strong className="font-mono text-[#F6EFE0]">R{booking.finalBalanceZar.toLocaleString('en-ZA')}.00</strong>. You may pay cash in person or EFT using the same reference <strong className="font-mono text-[#EED084]">{booking.reference}</strong>.
              </p>
              <div className="grid gap-1.5 border border-[#D4A857]/25 bg-[#06142B] p-3 text-[#C7B897] sm:grid-cols-2">
                <span>Bank: <strong className="text-[#F6EFE0]">{booking.eftDetails?.bankName || 'Provided via quote'}</strong></span>
                <span>Account: <strong className="font-mono text-[#F6EFE0]">{booking.eftDetails?.accountNumber || 'Contact studio'}</strong></span>
              </div>
              {booking.hasFinalBalanceReceipt ? (
                <p className="text-[#F59E0B]">
                  Final balance proof uploaded ({booking.finalReceiptOriginalName || 'file'}). Awaiting studio verification &amp; completion.
                </p>
              ) : (
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#10B981]/55 bg-[#06142B]/70 px-4 py-3 text-xs text-[#10B981] hover:border-[#10B981]">
                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {busy ? 'Uploading…' : 'Optional: Upload Final Balance EFT Proof (Same Reference)'}
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    disabled={busy}
                    onChange={handleFinalPopSelect}
                    className="sr-only"
                  />
                </label>
              )}
            </div>
          )}

          {booking.status === 'completed' && (
            <div className="border border-[#10B981]/35 bg-[#10B981]/10 p-4 text-xs text-[#F6EFE0]">
              <p className="font-semibold text-[#10B981]">Session Completed &amp; Settled</p>
              <p className="mt-1 text-[#C7B897]">
                Final balance paid via{' '}
                <strong className="text-[#F6EFE0]">
                  {(booking.finalBalanceMethod || 'eft').toUpperCase()}
                </strong>
                {booking.finalBalancePaidAt
                  ? ` on ${new Date(booking.finalBalancePaidAt).toLocaleDateString()}.`
                  : '.'}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D4A857]/15 pt-4 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => {
                  void import('../utils/disclosurePdf.ts').then(({ downloadBrandedDisclosurePdf }) =>
                    downloadBrandedDisclosurePdf({
                      reference: booking.reference,
                      clientName: booking.clientName,
                      artistName: booking.artistName,
                      slotDate: booking.slotDate,
                      slotTime: booking.slotTime,
                      placement: booking.placement,
                      businessRegNumber: cms.studioSettings.businessRegNumber,
                    })
                  );
                }}
                className="inline-flex items-center gap-1.5 text-[#EED084] hover:underline"
              >
                <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                Download Branded Disclosure PDF
              </button>
              {cms.studioSettings.consentFormUrl && (
                <a
                  href={cms.studioSettings.consentFormUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[#C7B897] hover:text-[#EED084] hover:underline"
                >
                  <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  Studio Template ({cms.studioSettings.consentFormName || 'PDF'})
                </a>
              )}
            </div>
            {waHref && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#10B981] hover:underline"
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Message Studio on WhatsApp
              </a>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
