import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  Copy,
  FileDown,
  MessageCircle,
  Search,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { useClientAuth } from '../context/ClientAuthContext.tsx';
import { Link } from '../lib/router.tsx';
import {
  fetchAvailableSlots,
  requestClientPasswordReset,
  submitBookingRequest,
  type SubmitBookingRequestResponse,
} from '../services/bookingApi.ts';
import type { AvailableSlotsResponse } from '../types/studio.ts';
import { broadcastActiveReference, buildClientWhatsAppHref } from './WhatsAppButton.tsx';
import { useToast } from './StatusToast.tsx';

interface BookingModalProps {
  open: boolean;
  onClose: () => void;
}

function generateLocalReference(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `Tattoo-${num}`;
}

function getDefaultDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return d.toISOString().split('T')[0] || '';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

const ALLOWED_TYPES = BUSINESS_CONFIG.bookingPolicy.allowedMimeTypes as readonly string[];

export function BookingModal({ open, onClose }: BookingModalProps) {
  const { cms } = useCms();
  const { client, loading: authLoading, register, login } = useClientAuth();
  const { showToast } = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<'request' | 'track'>('request');
  const [authMode, setAuthMode] = useState<'register' | 'login' | 'forgot'>('register');
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [reference, setReference] = useState<string>(() => generateLocalReference());

  // Inline client account form state (shown when not signed in)
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const activeArtists =
    cms.scheduling.artists.filter((a) => a.active).length > 0
      ? cms.scheduling.artists.filter((a) => a.active)
      : BUSINESS_CONFIG.artists;

  const [artistId, setArtistId] = useState<string>(
    activeArtists[0]?.id || BUSINESS_CONFIG.artists[0].id
  );
  const [styleId, setStyleId] = useState<string>(BUSINESS_CONFIG.tattooStyles[0].id);
  const [slotDate, setSlotDate] = useState<string>(() => getDefaultDate());
  const [slotTime, setSlotTime] = useState<string>('');
  const [slotsData, setSlotsData] = useState<AvailableSlotsResponse | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);

  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [placement, setPlacement] = useState('');
  const [storyNotes, setStoryNotes] = useState('');
  const [refFile, setRefFile] = useState<File | null>(null);

  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<SubmitBookingRequestResponse | null>(null);
  const [trackRefInput, setTrackRefInput] = useState('');

  // Keep selected artist aligned when CMS loads or artists change
  useEffect(() => {
    if (activeArtists.length > 0 && !activeArtists.some((a) => a.id === artistId)) {
      setArtistId(activeArtists[0].id);
    }
  }, [activeArtists, artistId]);

  // Auto-fill booking contact details from signed-in client account
  useEffect(() => {
    if (client) {
      setClientName(`${client.firstName} ${client.lastName}`.trim());
      setClientEmail(client.email);
      setClientPhone(client.phone);
    }
  }, [client]);

  useEffect(() => {
    if (!open || mode !== 'request' || !client) return;
    let active = true;
    setSlotsLoading(true);
    fetchAvailableSlots(slotDate, artistId)
      .then((data) => {
        if (!active) return;
        setSlotsData(data);
        const firstAvailable = data.slots.find((s) => s.available)?.time || '';
        setSlotTime((curr) => {
          const stillOpen = data.slots.some((s) => s.time === curr && s.available);
          return stillOpen ? curr : firstAvailable;
        });
      })
      .catch(() => {
        if (active) setSlotsData(null);
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, mode, slotDate, artistId, client]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      const container = dialogRef.current;
      if (!container) return;
      const firstInput = container.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'
      );
      (firstInput || container).focus({ preventScroll: true });
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const validateFile = (file: File): string | null => {
    if (!ALLOWED_TYPES.includes(file.type)) {
      return 'Only PDF, JPG, or PNG files are accepted.';
    }
    if (file.size > BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes) {
      return `File must be ${BUSINESS_CONFIG.bookingPolicy.maxFileSizeLabel} or smaller.`;
    }
    return null;
  };

  const handleRefChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    const msg = validateFile(file);
    if (msg) {
      setError(msg);
      return;
    }
    setError(null);
    if (file.type === 'application/pdf') {
      setRefFile(file);
      return;
    }
    setRefFile(file);
  };

  const copyReference = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleClientAuth = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetMessage(null);
    setAuthBusy(true);
    try {
      if (authMode === 'register') {
        await register({
          firstName,
          lastName,
          phone,
          email: authEmail,
          dateOfBirth,
          password,
        });
        setPassword('');
      } else if (authMode === 'login') {
        await login(authEmail, password);
        setPassword('');
      } else {
        const res = await requestClientPasswordReset(authEmail);
        setResetMessage(
          res.message ||
            'If an account exists for that email, we have sent a password reset link via email.'
        );
        showToast('Password reset link requested — check your inbox.', 'success');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!slotTime) {
      setError('Please select an available preferred time slot.');
      return;
    }
    setSubmitting(true);
    try {
      const refBase64 = refFile ? await fileToBase64(refFile) : null;
      const result = await submitBookingRequest({
        reference,
        artistId,
        styleId,
        slotDate,
        slotTime,
        clientName,
        clientEmail,
        clientPhone,
        placement,
        storyNotes,
        referencePhoto:
          refFile && refBase64
            ? {
                name: refFile.name,
                mimeType: refFile.type,
                base64Data: refBase64,
              }
            : null,
      });
      setConfirmation(result);
      broadcastActiveReference(result.reference);
      showToast(`Booking request ${result.reference} submitted.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to submit booking request.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setConfirmation(null);
    setStep(1);
    setReference(generateLocalReference());
    setRefFile(null);
    setPlacement('');
    setStoryNotes('');
    setError(null);
  };

  const waHref = confirmation
    ? buildClientWhatsAppHref(
        cms.studioSettings.whatsappNumber,
        `Hi RainSmiles Ink! I just submitted booking request ${confirmation.reference} for ${confirmation.slotDate} at ${confirmation.slotTime} (${placement}). Looking forward to your quote!`
      )
    : null;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-label="Request Tattoo Quote & Booking"
      data-native-cursor="true"
      className="animate-sheet-up fixed inset-x-0 bottom-0 z-50 flex max-h-[88svh] w-full flex-col overflow-hidden rounded-t-lg border border-[#D4A857]/45 bg-[#0B1F3D] pb-[env(safe-area-inset-bottom,0px)] text-[#F6EFE0] shadow-[0_24px_60px_rgba(0,0,0,0.75)] outline-none sm:inset-x-auto sm:bottom-6 sm:right-6 sm:max-h-[86svh] sm:w-[calc(100vw-2rem)] sm:max-w-[420px] sm:rounded-sm sm:bg-[#0B1F3D]/98 sm:pb-0 md:backdrop-blur-md"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#D4A857]/25 px-5 py-2.5">
        <p className="font-display text-xs font-semibold tracking-[0.14em] text-[#EED084]">
          REQUEST QUOTE &amp; BOOK SESSION
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close booking overlay"
          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-sm text-[#C7B897] transition-colors hover:text-[#F6EFE0]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 border-b border-[#D4A857]/20 bg-[#06142B]/60 text-[11px] font-semibold">
        <button
          type="button"
          onClick={() => {
            setMode('request');
            setError(null);
          }}
          className={`min-h-[44px] py-2 transition-colors ${
            mode === 'request'
              ? 'border-b-2 border-[#D4A857] text-[#EED084]'
              : 'text-[#C7B897] hover:text-[#F6EFE0]'
          }`}
        >
          New Request
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('track');
            setError(null);
          }}
          className={`min-h-[44px] py-2 transition-colors ${
            mode === 'track'
              ? 'border-b-2 border-[#D4A857] text-[#EED084]'
              : 'text-[#C7B897] hover:text-[#F6EFE0]'
          }`}
        >
          Track Quote / Account
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        {mode === 'track' ? (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-[#C7B897]">
              Sign in to your account to view every <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span> reference, disclosure forms, and payment history — or look up a single reference directly.
            </p>
            <Link
              to="/account"
              onClick={onClose}
              className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-[#D4A857] px-4 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084]"
            >
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {client ? 'OPEN MY ACCOUNT' : 'SIGN IN TO MY ACCOUNT'}
            </Link>
            <div className="border-t border-[#D4A857]/15 pt-3">
              <label htmlFor="bk-track-ref" className="block text-xs text-[#C7B897]">
                Or Lookup by Reference
              </label>
              <input
                id="bk-track-ref"
                type="text"
                value={trackRefInput}
                onChange={(e) => setTrackRefInput(e.target.value)}
                placeholder="e.g. Tattoo-482910"
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-sm text-[#F6EFE0]"
              />
              <Link
                to={
                  trackRefInput.trim()
                    ? `/track?ref=${encodeURIComponent(trackRefInput.trim())}`
                    : '/track'
                }
                onClick={onClose}
                className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-sm border border-[#D4A857]/40 px-4 py-2 text-xs font-semibold tracking-[0.08em] text-[#EED084] hover:border-[#EED084]"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                OPEN STATUS PAGE
              </Link>
            </div>
          </div>
        ) : authLoading ? (
          <p className="py-10 text-center text-xs text-[#C7B897]">Checking your account…</p>
        ) : !client ? (
          /* Prompt account creation / sign in BEFORE booking so every reference stays tracked */
          <form onSubmit={handleClientAuth} className="space-y-3">
            <div className="border border-[#D4A857]/30 bg-[#06142B] p-3 text-xs leading-relaxed text-[#C7B897]">
              <p className="font-semibold text-[#EED084]">
                {authMode === 'register'
                  ? 'Create a Client Account First'
                  : 'Sign In to Your Client Account'}
              </p>
              <p className="mt-1">
                Every <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span> reference, quotation, disclosure form, and EFT payment is saved safely inside your account so you never lose track of your session.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1 border border-[#D4A857]/25 bg-[#06142B] p-1 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setError(null);
                }}
                className={`rounded-sm py-1.5 font-medium ${
                  authMode === 'register'
                    ? 'bg-[#D4A857] text-[#06142B]'
                    : 'text-[#C7B897] hover:text-[#F6EFE0]'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setError(null);
                  setResetMessage(null);
                }}
                className={`rounded-sm py-1.5 font-medium ${
                  authMode === 'login' || authMode === 'forgot'
                    ? 'bg-[#D4A857] text-[#06142B]'
                    : 'text-[#C7B897] hover:text-[#F6EFE0]'
                }`}
              >
                Existing Client
              </button>
            </div>

            {resetMessage && (
              <div
                role="status"
                aria-live="polite"
                className="border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-2 text-xs text-[#F6EFE0]"
              >
                {resetMessage}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#F6EFE0]"
              >
                {error}
              </div>
            )}

            {authMode === 'register' && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="bk-fname" className="block text-[11px] text-[#C7B897]">
                      First Name *
                    </label>
                    <input
                      id="bk-fname"
                      type="text"
                      required
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div>
                    <label htmlFor="bk-lname" className="block text-[11px] text-[#C7B897]">
                      Last Name *
                    </label>
                    <input
                      id="bk-lname"
                      type="text"
                      required
                      autoComplete="family-name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="bk-auth-phone" className="block text-[11px] text-[#C7B897]">
                      Phone / WhatsApp *
                    </label>
                    <input
                      id="bk-auth-phone"
                      type="tel"
                      required
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+27…"
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div>
                    <label htmlFor="bk-dob" className="block text-[11px] text-[#C7B897]">
                      Date of Birth (18+) *
                    </label>
                    <input
                      id="bk-dob"
                      type="date"
                      required
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 font-mono text-xs text-[#F6EFE0]"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="bk-auth-email" className="block text-[11px] text-[#C7B897]">
                Email Address *
              </label>
              <input
                id="bk-auth-email"
                type="email"
                required
                autoComplete="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
              />
            </div>

            {authMode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="bk-auth-pw" className="block text-[11px] text-[#C7B897]">
                    Password {authMode === 'register' ? '(min 8 characters) *' : '*'}
                  </label>
                  {authMode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('forgot');
                        setError(null);
                        setResetMessage(null);
                        setPassword('');
                      }}
                      className="text-[11px] font-medium text-[#EED084] underline-offset-2 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="bk-auth-pw"
                  type="password"
                  required
                  minLength={authMode === 'register' ? 8 : 1}
                  autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="min-h-[44px] w-full rounded-sm bg-[#D4A857] px-4 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-60"
            >
              {authBusy
                ? 'PLEASE WAIT…'
                : authMode === 'register'
                  ? 'CREATE ACCOUNT & CONTINUE'
                  : authMode === 'forgot'
                    ? 'SEND RESET LINK'
                    : 'SIGN IN & CONTINUE'}
            </button>

            {authMode === 'forgot' && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setError(null);
                  setResetMessage(null);
                }}
                className="w-full py-1.5 text-[11px] font-medium text-[#EED084] hover:underline"
              >
                Back to Sign In
              </button>
            )}
          </form>
        ) : confirmation ? (
          <div className="space-y-4 py-2 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]">
              <Check className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-display text-lg font-semibold text-[#F6EFE0]">
                Saved to Your Account
              </h3>
              <p className="mt-1 text-xs text-[#C7B897]">
                Status: <span className="font-medium text-[#F59E0B]">Awaiting Quotation</span>
              </p>
            </div>
            <div className="border border-[#D4A857]/30 bg-[#06142B] p-3 text-left text-xs">
              <div className="flex items-center justify-between py-1">
                <span className="text-[#C7B897]">Tracking Ref</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-[#EED084]">
                    {confirmation.reference}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyReference(confirmation.reference)}
                    aria-label="Copy reference"
                    className="text-[#C7B897] hover:text-[#EED084]"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[#C7B897]">Preferred Slot</span>
                <span className="font-mono text-[#F6EFE0]">
                  {confirmation.slotDate} · {confirmation.slotTime}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[#C7B897]">Deposit Rule</span>
                <span className="text-[#F6EFE0]">
                  {confirmation.depositPercent}% after quote accepted
                </span>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[#C7B897]">
              No payment is due yet. You will review your quote, accept or decline, view disclosure forms, and pay both deposit &amp; final balance under this same reference inside your account.
            </p>
            <div className="space-y-2">
              <Link
                to="/account"
                onClick={onClose}
                className="block w-full rounded-sm bg-[#D4A857] px-3 py-2.5 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
              >
                GO TO MY ACCOUNT
              </Link>
              {waHref && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-[#10B981]/50 bg-[#10B981]/10 px-3 py-2 text-xs font-semibold text-[#10B981] hover:bg-[#10B981]/20"
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Continue on WhatsApp
                </a>
              )}
              <button
                type="button"
                onClick={resetForm}
                className="w-full rounded-sm border border-[#D4A857]/30 px-3 py-2 text-xs text-[#C7B897] hover:text-[#F6EFE0]"
              >
                Submit Another Request
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="flex items-center justify-between text-[11px]">
              <p className="font-mono uppercase tracking-[0.12em] text-[#C7B897]">
                Step {step} of 2: {step === 1 ? 'Preferred Slot' : 'Concept & Reference'}
              </p>
              <span className="inline-flex items-center gap-1 text-[#10B981]">
                <UserCheck className="h-3 w-3" aria-hidden="true" />
                {client.firstName}
              </span>
            </div>

            {error && (
              <div
                role="alert"
                className="border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#F6EFE0]"
              >
                {error}
              </div>
            )}

            {step === 1 ? (
              <>
                <div>
                  <label htmlFor="bk-artist" className="block text-xs text-[#C7B897]">
                    Select Artist
                  </label>
                  <div className="relative mt-1">
                    <select
                      id="bk-artist"
                      value={artistId}
                      onChange={(e) => setArtistId(e.target.value)}
                      className="w-full appearance-none rounded-sm border border-[#D4A857]/30 bg-[#06142B] py-2 pl-3 pr-9 text-sm text-[#F6EFE0]"
                    >
                      {activeArtists.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} — {a.specialtyLabel}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#D4A857]"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="bk-style" className="block text-xs text-[#C7B897]">
                    Design Direction (Custom Quoted)
                  </label>
                  <div className="relative mt-1">
                    <select
                      id="bk-style"
                      value={styleId}
                      onChange={(e) => setStyleId(e.target.value)}
                      className="w-full appearance-none rounded-sm border border-[#D4A857]/30 bg-[#06142B] py-2 pl-3 pr-9 text-sm text-[#F6EFE0]"
                    >
                      {BUSINESS_CONFIG.tattooStyles.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#D4A857]"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="bk-date"
                    className="flex items-center gap-1.5 text-xs text-[#C7B897]"
                  >
                    <Calendar className="h-3.5 w-3.5 text-[#D4A857]" aria-hidden="true" />
                    Preferred Date
                  </label>
                  <input
                    id="bk-date"
                    type="date"
                    required
                    min={new Date().toISOString().split('T')[0]}
                    value={slotDate}
                    onChange={(e) => setSlotDate(e.target.value)}
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-sm text-[#F6EFE0]"
                  />
                </div>

                <div>
                  <span className="block text-xs text-[#C7B897]">Available Slots (SAST)</span>
                  {slotsLoading ? (
                    <p className="mt-1.5 text-xs text-[#C7B897]">Checking studio calendar…</p>
                  ) : slotsData?.isClosedDay ? (
                    <p className="mt-1.5 border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#F59E0B]">
                      Studio is closed on this date. Please select another day.
                    </p>
                  ) : (slotsData?.slots?.length ?? cms.scheduling.slotTimes.length) === 0 ? (
                    <p className="mt-1.5 border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#F59E0B]">
                      No booking time slots are currently open.
                    </p>
                  ) : (
                    <div className="mt-1.5 grid grid-cols-2 gap-2">
                      {(
                        slotsData?.slots ||
                        cms.scheduling.slotTimes.map((time) => ({
                          time,
                          available: true,
                          reason: 'available' as const,
                        }))
                      ).map((slot) => (
                        <button
                          key={slot.time}
                          type="button"
                          disabled={!slot.available}
                          onClick={() => setSlotTime(slot.time)}
                          className={`rounded-sm border px-2.5 py-2 font-mono text-xs transition-colors ${
                            !slot.available
                              ? 'cursor-not-allowed border-[#D4A857]/10 bg-[#06142B]/50 text-[#C7B897]/40 line-through'
                              : slotTime === slot.time
                                ? 'border-[#EED084] bg-[#D4A857]/20 font-medium text-[#EED084]'
                                : 'border-[#D4A857]/25 bg-[#06142B] text-[#F6EFE0] hover:border-[#D4A857]'
                          }`}
                        >
                          {slot.time}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border border-[#D4A857]/30 bg-[#06142B] p-3 text-[11px] leading-relaxed text-[#C7B897]">
                  <p className="font-mono text-[#EED084]">
                    Tracking Ref: <span className="font-semibold">{reference}</span>
                  </p>
                  <p className="mt-1">
                    Linked to <strong className="text-[#F6EFE0]">{client.email}</strong>. No payment is required until you accept your quote.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (!slotTime) {
                      setError('Please pick an available slot to continue.');
                      return;
                    }
                    setError(null);
                    setStep(2);
                  }}
                  className="w-full rounded-sm bg-[#D4A857] px-4 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] transition-colors hover:bg-[#EED084]"
                >
                  CONTINUE TO DETAILS &amp; REFERENCE
                </button>
              </>
            ) : (
              <>
                <div className="border border-[#D4A857]/20 bg-[#06142B] p-2.5 text-[11px] text-[#C7B897]">
                  <strong className="text-[#F6EFE0]">{clientName}</strong> · {clientEmail} · {clientPhone}
                </div>

                <div>
                  <label htmlFor="bk-placement" className="block text-xs text-[#C7B897]">
                    Placement &amp; Approx. Size *
                  </label>
                  <input
                    id="bk-placement"
                    type="text"
                    required
                    value={placement}
                    onChange={(e) => setPlacement(e.target.value)}
                    placeholder="e.g. Outer left forearm, approx. 15cm"
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0] placeholder:text-[#C7B897]/40"
                  />
                </div>

                <div>
                  <label htmlFor="bk-story" className="block text-xs text-[#C7B897]">
                    Story / Design Notes
                  </label>
                  <textarea
                    id="bk-story"
                    rows={3}
                    value={storyNotes}
                    onChange={(e) => setStoryNotes(e.target.value)}
                    placeholder="Share the meaning, sizing, or elements behind your piece…"
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0] placeholder:text-[#C7B897]/40"
                  />
                </div>

                <div>
                  <label
                    htmlFor="bk-ref"
                    className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/45 bg-[#06142B]/60 px-3 py-2.5 text-xs text-[#EED084] transition-colors hover:border-[#EED084]"
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {refFile
                        ? `Ref: ${refFile.name}`
                        : 'Optional Design Reference (JPG / PNG / PDF)'}
                    </span>
                  </label>
                  <input
                    id="bk-ref"
                    type="file"
                    accept="image/jpeg,image/png,application/pdf"
                    onChange={handleRefChange}
                    className="sr-only"
                  />
                </div>

                {cms.studioSettings.consentFormUrl ? (
                  cms.studioSettings.consentFormUrl.startsWith('data:') ? (
                    <a
                      href={cms.studioSettings.consentFormUrl}
                      download={cms.studioSettings.consentFormName || 'studio-consent-form.pdf'}
                      className="inline-flex items-center gap-1.5 text-[11px] text-[#EED084] underline underline-offset-4 hover:text-[#F6EFE0]"
                    >
                      <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                      Download Studio Consent Form ({cms.studioSettings.consentFormName || 'PDF'})
                    </a>
                  ) : (
                    <a
                      href={cms.studioSettings.consentFormUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[11px] text-[#EED084] underline underline-offset-4 hover:text-[#F6EFE0]"
                    >
                      <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                      Download Studio Consent Form ({cms.studioSettings.consentFormName || 'PDF'})
                    </a>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      void import('../utils/disclosurePdf.ts').then(({ downloadBrandedDisclosurePdf }) =>
                        downloadBrandedDisclosurePdf({
                          reference,
                          clientName: clientName || undefined,
                          clientEmail: clientEmail || undefined,
                          clientPhone: clientPhone || undefined,
                          artistName: activeArtists.find((a) => a.id === artistId)?.name,
                          slotDate,
                          slotTime,
                          placement: placement || undefined,
                          businessRegNumber: cms.studioSettings.businessRegNumber,
                        })
                      );
                    }}
                    className="inline-flex items-center gap-1.5 text-[11px] text-[#EED084] underline underline-offset-4 hover:text-[#F6EFE0]"
                  >
                    <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                    Download Branded Studio Consent Form (PDF)
                  </button>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="rounded-sm border border-[#D4A857]/35 px-3 py-2.5 text-xs font-medium text-[#C7B897] hover:text-[#F6EFE0]"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 rounded-sm bg-[#D4A857] px-4 py-2.5 text-xs font-semibold tracking-[0.06em] text-[#06142B] transition-colors hover:bg-[#EED084] disabled:opacity-60"
                  >
                    {submitting ? 'SUBMITTING…' : 'SUBMIT FOR QUOTATION'}
                  </button>
                </div>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
