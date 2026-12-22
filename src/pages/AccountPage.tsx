import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  FileDown,
  FileSignature,
  FolderOpen,
  LogOut,
  MessageCircle,
  Printer,
  ShieldCheck,
  Upload,
  User,
} from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { useClientAuth } from '../context/ClientAuthContext.tsx';
import {
  acknowledgeDisclosureForm,
  confirmClientPasswordReset,
  fetchClientBookings,
  fetchClientHealedPhotos,
  requestClientPasswordReset,
  respondToQuote,
  submitClientHealedPhoto,
  uploadClientSignedDisclosure,
  uploadDepositProof,
  uploadFinalBalanceProof,
} from '../services/bookingApi.ts';
import type {
  ClientBookingStatusView,
  DisclosureFormRecord,
  DisclosureSignedFields,
  HealedPhotoSubmission,
} from '../types/studio.ts';
import { QuoteTemplate } from '../components/QuoteTemplate.tsx';
import { SignatureCanvas } from '../components/SignatureCanvas.tsx';
import { buildClientWhatsAppHref } from '../components/WhatsAppButton.tsx';
import { useToast } from '../components/StatusToast.tsx';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

const STATUS_BADGE: Record<string, { label: string; color: string }> = {
  awaiting_quotation: { label: 'Awaiting Quote', color: 'text-[#38BDF8]' },
  quoted: { label: 'Quote Ready — Accept / Decline', color: 'text-[#EED084]' },
  accepted: { label: 'Accepted — Pay 50% Deposit', color: 'text-[#A78BFA]' },
  declined: { label: 'Quote Declined', color: 'text-[#F43F5E]' },
  deposit_pending_verification: { label: 'Deposit Pending Verification', color: 'text-[#F59E0B]' },
  pending_verification: { label: 'Deposit Pending Verification', color: 'text-[#F59E0B]' },
  confirmed: { label: 'Confirmed — Final Balance Due at Session', color: 'text-[#10B981]' },
  completed: { label: 'Session Completed & Paid', color: 'text-[#34D399]' },
  rejected: { label: 'Deposit Rejected — Re-upload POP', color: 'text-[#F43F5E]' },
  cancelled: { label: 'Cancelled', color: 'text-[#F43F5E]' },
};

type AccountTab = 'bookings' | 'files' | 'healed' | 'profile';

interface AccountPageProps {
  onOpenBooking: () => void;
}

export function AccountPage({ onOpenBooking }: AccountPageProps) {
  const { cms } = useCms();
  const { client, loading: authLoading, refresh: refreshAuth, register, login, logout } = useClientAuth();

  // Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'forgot' | 'reset'>('register');
  const [resetToken, setResetToken] = useState<string>('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [password, setPassword] = useState('');
  const [popiaConsent, setPopiaConsent] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);

  // Detect ?resetToken=... from Resend email link and immediately strip it from the URL bar
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const token = params.get('resetToken')?.trim();
      if (token) {
        setResetToken(token);
        setAuthMode('reset');
        setResetMessage(null);
        setError(null);
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch {
      // ignore malformed query string
    }
  }, []);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<AccountTab>('bookings');
  const [bookings, setBookings] = useState<ClientBookingStatusView[]>([]);
  const [disclosures, setDisclosures] = useState<DisclosureFormRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [busyRef, setBusyRef] = useState<string | null>(null);
  const { showToast } = useToast();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [declineNotes, setDeclineNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (feedback) showToast(feedback, 'success');
  }, [feedback, showToast]);

  useEffect(() => {
    if (error) showToast(error, 'error');
  }, [error, showToast]);

  // Disclosure signing state (Path A: Digital canvas + structured fields + attestation)
  const [sigInputs, setSigInputs] = useState<Record<string, string>>({});
  const [sigCanvasMap, setSigCanvasMap] = useState<Record<string, string | null>>({});
  const [attestMap, setAttestMap] = useState<Record<string, boolean>>({});
  const [signModeMap, setSignModeMap] = useState<Record<string, 'digital' | 'upload'>>({});
  const [fieldsMap, setFieldsMap] = useState<Record<string, DisclosureSignedFields>>({});
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);

  // Healed tattoo photo submissions state
  const [healedPhotos, setHealedPhotos] = useState<HealedPhotoSubmission[]>([]);
  const [healedFile, setHealedFile] = useState<File | null>(null);
  const [healedTitle, setHealedTitle] = useState('');
  const [healedTimeframe, setHealedTimeframe] = useState('Healed 6 weeks');
  const [healedCaption, setHealedCaption] = useState('');
  const [healedRef, setHealedRef] = useState('');
  const [healedBusy, setHealedBusy] = useState(false);

  const loadAccountData = useCallback(async () => {
    if (!client) return;
    setDataLoading(true);
    try {
      const [data, healed] = await Promise.all([
        fetchClientBookings(),
        fetchClientHealedPhotos().catch(() => ({ items: [] })),
      ]);
      setBookings(data.bookings);
      setDisclosures(data.disclosures);
      setHealedPhotos(healed.items);
      if (!healedRef && data.bookings[0]?.reference) {
        setHealedRef(data.bookings[0].reference);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your account records.');
    } finally {
      setDataLoading(false);
    }
  }, [client, healedRef]);

  useEffect(() => {
    loadAccountData();
  }, [loadAccountData]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetMessage(null);
    if (authMode === 'register' && !popiaConsent) {
      setError('Please confirm POPIA consent so we can save your profile and booking records.');
      return;
    }
    if (authMode === 'reset') {
      if (password.length < 8 || password.length > 128) {
        setError('New password must be between 8 and 128 characters.');
        return;
      }
      if (password !== confirmNewPassword) {
        setError('Passwords do not match.');
        return;
      }
    }
    setAuthBusy(true);
    try {
      if (authMode === 'register') {
        await register({ firstName, lastName, phone, email, dateOfBirth, password });
        setPassword('');
      } else if (authMode === 'login') {
        await login(email, password);
        setPassword('');
      } else if (authMode === 'forgot') {
        const res = await requestClientPasswordReset(email);
        setResetMessage(
          res.message ||
            'If an account exists for that email, we have sent a password reset link via email.'
        );
        showToast('Password reset request received — check your inbox.', 'success');
      } else if (authMode === 'reset') {
        await confirmClientPasswordReset(resetToken, password);
        setResetToken('');
        setPassword('');
        setConfirmNewPassword('');
        setAuthMode('login');
        await refreshAuth();
        setFeedback('Your password has been updated and you are now signed in.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleQuoteResponse = async (ref: string, action: 'accept' | 'decline') => {
    setBusyRef(ref);
    setError(null);
    setFeedback(null);
    try {
      await respondToQuote(ref, action, declineNotes[ref] || '');
      setFeedback(
        action === 'accept'
          ? `Accepted quote for ${ref}. Banking details and deposit POP upload are now unlocked.`
          : `Declined quote for ${ref}.`
      );
      await loadAccountData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update quote response.');
    } finally {
      setBusyRef(null);
    }
  };

  const executeProofUpload = async (file: File, ref: string, kind: 'deposit' | 'final') => {
    setBusyRef(ref);
    setError(null);
    setFeedback(null);
    try {
      const base64Data = await fileToBase64(file);
      const payload = { name: file.name, mimeType: file.type, base64Data };
      if (kind === 'deposit') {
        await uploadDepositProof(ref, payload);
        setFeedback(`Deposit proof of payment uploaded for ${ref}. Pending studio verification.`);
      } else {
        await uploadFinalBalanceProof(ref, payload);
        setFeedback(
          `Final balance proof uploaded under ${ref}. The studio will verify it and mark your session completed.`
        );
      }
      await loadAccountData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusyRef(null);
    }
  };

  const handleProofUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    ref: string,
    kind: 'deposit' | 'final'
  ) => {
    const file = e.target.files?.[0];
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
    await executeProofUpload(file, ref, kind);
  };

  const updateDiscField = <K extends keyof DisclosureSignedFields>(
    discId: string,
    key: K,
    value: DisclosureSignedFields[K]
  ) => {
    setFieldsMap((prev) => ({
      ...prev,
      [discId]: {
        ...(prev[discId] || {}),
        [key]: value,
      },
    }));
  };

  const handleDigitalSign = async (e: FormEvent, disc: DisclosureFormRecord) => {
    e.preventDefault();
    if (!client) return;
    const sigName = (sigInputs[disc.id] ?? `${client.firstName} ${client.lastName}`).trim();
    const attested = Boolean(attestMap[disc.id]);
    const canvasDataUrl = sigCanvasMap[disc.id] || null;
    const fields = fieldsMap[disc.id] || {};
    if (!fields.idOrPassport?.trim() || fields.idOrPassport.trim().length < 5) {
      setError('Please enter your SA ID or Passport number (minimum 5 characters).');
      return;
    }
    if (!fields.emergencyContactName?.trim() || !fields.emergencyContactPhone?.trim()) {
      setError('Please provide an emergency contact name and phone number.');
      return;
    }
    if (!fields.fitAndSoberConfirmed || !fields.aftercareUnderstood) {
      setError('Please confirm the 18+/health readiness and aftercare checkboxes.');
      return;
    }
    if (sigName.length < 3) {
      setError('Please type your full legal name to sign the disclosure form.');
      return;
    }
    if (!canvasDataUrl) {
      setError('Please draw your signature inside the signature box before submitting.');
      return;
    }
    if (!attested) {
      setError('Please tick the attestation box confirming you read and agree to the disclosure.');
      return;
    }
    setBusyRef(disc.id);
    setError(null);
    setFeedback(null);
    try {
      await acknowledgeDisclosureForm(disc.id, {
        signatureName: sigName,
        attestedConsent: true,
        signatureDataUrl: canvasDataUrl,
        signedFields: {
          idOrPassport: fields.idOrPassport.trim(),
          emergencyContactName: fields.emergencyContactName.trim(),
          emergencyContactPhone: fields.emergencyContactPhone.trim(),
          allergiesOrConditions: (fields.allergiesOrConditions || 'None declared').trim(),
          fitAndSoberConfirmed: true,
          aftercareUnderstood: true,
        },
      });
      setSigCanvasMap((prev) => ({ ...prev, [disc.id]: null }));
      setFeedback(`Digitally signed "${disc.title}". Your signature record and branded consent PDF are stored privately.`);
      await loadAccountData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign disclosure form.');
    } finally {
      setBusyRef(null);
    }
  };

  const executeSignedFileUpload = async (file: File, disc: DisclosureFormRecord) => {
    setBusyRef(disc.id);
    setError(null);
    setFeedback(null);
    try {
      const base64Data = await fileToBase64(file);
      await uploadClientSignedDisclosure(disc.id, {
        name: file.name,
        mimeType: file.type,
        base64Data,
      });
      setFeedback(`Uploaded signed copy of "${disc.title}". Stored securely in your vault.`);
      await loadAccountData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusyRef(null);
    }
  };

  const handleSignedFileUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    disc: DisclosureFormRecord
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!(BUSINESS_CONFIG.bookingPolicy.allowedMimeTypes as readonly string[]).includes(file.type)) {
      setError('Only PDF, JPG, or PNG scans/photos are accepted.');
      return;
    }
    if (file.size > BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes) {
      setError(`File must be ${BUSINESS_CONFIG.bookingPolicy.maxFileSizeLabel} or smaller.`);
      return;
    }
    await executeSignedFileUpload(file, disc);
  };

  const buildPdfPayload = (disc?: DisclosureFormRecord) => {
    if (!client) return null;
    const matchingBooking = disc
      ? bookings.find((b) => b.reference.toLowerCase() === disc.bookingReference.toLowerCase())
      : bookings[0];
    return {
      disclosure: disc || undefined,
      reference: disc?.bookingReference || matchingBooking?.reference,
      clientName: `${client.firstName} ${client.lastName}`.trim(),
      clientEmail: client.email,
      clientPhone: client.phone,
      dateOfBirth: client.dateOfBirth,
      artistName: matchingBooking?.artistName || BUSINESS_CONFIG.artistName,
      slotDate: matchingBooking?.slotDate,
      slotTime: matchingBooking?.slotTime,
      placement: matchingBooking?.placement,
      businessRegNumber: cms.studioSettings.businessRegNumber,
      signatureImageDataUrl: disc?.signatureSignedUrl || null,
      signedFields: disc?.signedFields || null,
    };
  };

  const handleDownloadBrandedPdf = async (disc?: DisclosureFormRecord) => {
    const payload = buildPdfPayload(disc);
    if (!payload) return;
    const key = disc?.id || 'global-template';
    setPdfBusyId(key);
    try {
      const { downloadBrandedDisclosurePdf } = await import('../utils/disclosurePdf.ts');
      await downloadBrandedDisclosurePdf(payload);
    } catch {
      setError('Could not generate disclosure PDF right now.');
    } finally {
      setPdfBusyId(null);
    }
  };

  const handlePrintBrandedPdf = async (disc?: DisclosureFormRecord) => {
    const payload = buildPdfPayload(disc);
    if (!payload) return;
    const key = `print-${disc?.id || 'global-template'}`;
    setPdfBusyId(key);
    try {
      const { printBrandedDisclosurePdf } = await import('../utils/disclosurePdf.ts');
      await printBrandedDisclosurePdf(payload);
    } catch {
      setError('Could not open the disclosure form for printing. Try downloading the PDF instead.');
    } finally {
      setPdfBusyId(null);
    }
  };

  const handleHealedFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      setError('Please upload a JPG or PNG photo of your healed tattoo.');
      return;
    }
    if (file.size > BUSINESS_CONFIG.bookingPolicy.maxFileSizeBytes) {
      setError(`Photo must be ${BUSINESS_CONFIG.bookingPolicy.maxFileSizeLabel} or smaller.`);
      return;
    }
    setError(null);
    setHealedFile(file);
  };

  const handleHealedSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!healedFile) {
      setError('Please select a healed tattoo photo to send to the studio.');
      return;
    }
    setHealedBusy(true);
    setError(null);
    setFeedback(null);
    try {
      const base64Data = await fileToBase64(healedFile);
      const created = await submitClientHealedPhoto({
        photo: { name: healedFile.name, mimeType: healedFile.type, base64Data },
        title: healedTitle.trim() || 'Healed Custom Piece',
        timeframe: healedTimeframe.trim() || 'Healed 6 weeks',
        caption: healedCaption.trim(),
        bookingReference: healedRef.trim() || bookings[0]?.reference || 'Portfolio',
      });
      setHealedPhotos((prev) => [created, ...prev]);
      setHealedFile(null);
      setHealedTitle('');
      setHealedCaption('');
      setFeedback('Thank you! Your healed tattoo photo was sent to RainSmiles Ink for gallery review.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload healed tattoo photo.');
    } finally {
      setHealedBusy(false);
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-sm text-[#C7B897]">
        Loading your client account…
      </div>
    );
  }

  if (!client || authMode === 'reset') {
    return (
      <article className="mx-auto max-w-lg px-4 py-14 sm:px-6 lg:py-20">
        <header className="text-center">
          <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
            CLIENT PORTAL
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0]">
            {authMode === 'register'
              ? 'Create Your Client Account'
              : authMode === 'forgot'
                ? 'Reset Your Password'
                : authMode === 'reset'
                  ? 'Choose a New Password'
                  : 'Sign In to Your Account'}
          </h1>
          <p className="mt-2 text-sm text-[#C7B897]">
            {authMode === 'forgot'
              ? 'Enter your account email and we will send you a single-use password reset link via email (valid for 30 minutes).'
              : authMode === 'reset'
                ? 'Enter a new password for your RainSmiles Ink client account below.'
                : (
                  <>
                    Track every <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span> reference, review studio quotations, upload EFT payments, and sign disclosure forms in your Files Vault.
                  </>
                )}
          </p>
        </header>

        {authMode !== 'forgot' && authMode !== 'reset' && (
          <div className="mt-6 grid grid-cols-2 gap-1 border border-[#D4A857]/25 bg-[#0B1F3D] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setAuthMode('register');
                setError(null);
                setResetMessage(null);
              }}
              className={`min-h-[44px] rounded-sm py-2 ${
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
              className={`min-h-[44px] rounded-sm py-2 ${
                authMode === 'login'
                  ? 'bg-[#D4A857] text-[#06142B]'
                  : 'text-[#C7B897] hover:text-[#F6EFE0]'
              }`}
            >
              Sign In
            </button>
          </div>
        )}

        <form
          onSubmit={handleAuthSubmit}
          className="mt-5 space-y-4 border border-[#D4A857]/30 bg-[#0B1F3D]/85 p-6"
        >
          {resetMessage && (
            <div
              role="status"
              aria-live="polite"
              className="border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-2.5 text-xs text-[#F6EFE0]"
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
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="acc-fname" className="block text-xs text-[#C7B897]">
                    First Name *
                  </label>
                  <input
                    id="acc-fname"
                    type="text"
                    required
                    autoComplete="given-name"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
                  />
                </div>
                <div>
                  <label htmlFor="acc-lname" className="block text-xs text-[#C7B897]">
                    Last Name *
                  </label>
                  <input
                    id="acc-lname"
                    type="text"
                    required
                    autoComplete="family-name"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="acc-phone" className="block text-xs text-[#C7B897]">
                    Phone / WhatsApp *
                  </label>
                  <input
                    id="acc-phone"
                    type="tel"
                    required
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+27…"
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
                  />
                </div>
                <div>
                  <label htmlFor="acc-dob" className="block text-xs text-[#C7B897]">
                    Date of Birth (18+) *
                  </label>
                  <input
                    id="acc-dob"
                    type="date"
                    required
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-sm text-[#F6EFE0]"
                  />
                </div>
              </div>
            </>
          )}

          {authMode !== 'reset' && (
            <div>
              <label htmlFor="acc-email" className="block text-xs text-[#C7B897]">
                Email Address *
              </label>
              <input
                id="acc-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
              />
            </div>
          )}

          {authMode !== 'forgot' && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="acc-pw" className="block text-xs text-[#C7B897]">
                  {authMode === 'reset'
                    ? 'New Password (min 8 characters) *'
                    : `Password ${authMode === 'register' ? '(min 8 characters) *' : '*'}`}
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
                    className="text-xs font-medium text-[#EED084] underline-offset-4 hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="acc-pw"
                type="password"
                required
                minLength={authMode === 'register' || authMode === 'reset' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
              />
            </div>
          )}

          {authMode === 'reset' && (
            <div>
              <label htmlFor="acc-pw-confirm" className="block text-xs text-[#C7B897]">
                Confirm New Password *
              </label>
              <input
                id="acc-pw-confirm"
                type="password"
                required
                minLength={8}
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                autoComplete="new-password"
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
              />
            </div>
          )}

          {authMode === 'register' && (
            <label className="flex items-start gap-2 text-[11px] leading-relaxed text-[#C7B897]">
              <input
                type="checkbox"
                checked={popiaConsent}
                onChange={(e) => setPopiaConsent(e.target.checked)}
                className="mt-0.5 accent-[#D4A857]"
              />
              <span>
                I consent to {BUSINESS_CONFIG.legalName} storing my profile, booking history, and consent documents privately in line with POPIA and the studio Privacy Policy.
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={authBusy}
            className="min-h-[44px] w-full rounded-sm bg-[#D4A857] px-5 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-60"
          >
            {authBusy
              ? 'PLEASE WAIT…'
              : authMode === 'register'
                ? 'CREATE ACCOUNT'
                : authMode === 'forgot'
                  ? 'SEND RESET LINK'
                  : authMode === 'reset'
                    ? 'UPDATE PASSWORD'
                    : 'SIGN IN'}
          </button>

          {(authMode === 'forgot' || authMode === 'reset') && (
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setResetToken('');
                setPassword('');
                setConfirmNewPassword('');
                setError(null);
                setResetMessage(null);
              }}
              className="min-h-[44px] w-full rounded-sm border border-[#D4A857]/30 px-4 py-2 text-xs font-medium text-[#EED084] hover:border-[#EED084]"
            >
              Back to Sign In
            </button>
          )}
        </form>
      </article>
    );
  }

  const pendingDisclosureCount = disclosures.filter((d) => d.status !== 'acknowledged').length;

  return (
    <article className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
      {/* Header & Profile Bar */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D4A857]/25 pb-6">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-sm border border-[#D4A857]/40 bg-[#0B1F3D] text-[#EED084]">
            <User className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-medium tracking-[0.16em] text-[#D4A857]">CLIENT ACCOUNT</p>
            <h1 className="font-display text-2xl font-bold text-[#F6EFE0] sm:text-3xl">
              {client.firstName} {client.lastName}
            </h1>
            <p className="mt-1 text-xs text-[#C7B897]">
              {client.email} · {client.phone} · DOB: {client.dateOfBirth}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenBooking}
            className="rounded-sm bg-[#D4A857] px-4 py-2 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084]"
          >
            REQUEST NEW QUOTE
          </button>
          <button
            type="button"
            onClick={() => logout()}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 px-3 py-2 text-xs text-[#F6EFE0] hover:border-[#EED084]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </header>

      {/* Account Tabs */}
      <nav
        aria-label="Client Account Sections"
        className="mt-6 flex flex-wrap gap-1 border-b border-[#D4A857]/20"
      >
        {[
          { id: 'bookings' as const, label: `Bookings & Payments (${bookings.length})` },
          {
            id: 'files' as const,
            label: `Files / Documents (${disclosures.length})${pendingDisclosureCount > 0 ? ` · ${pendingDisclosureCount} Action` : ''}`,
          },
          { id: 'healed' as const, label: `Healed Photos (${healedPhotos.length})` },
          { id: 'profile' as const, label: 'Profile & POPIA' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === item.id
                ? 'border-[#D4A857] text-[#EED084]'
                : 'border-transparent text-[#C7B897] hover:text-[#F6EFE0]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="mt-6 flex items-center gap-2 border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-3 text-xs text-[#F6EFE0]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
          {feedback}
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

      {/* TAB 1: BOOKINGS & PAYMENTS */}
      {activeTab === 'bookings' && (
        <section className="mt-8 space-y-5">
          {pendingDisclosureCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-[#F59E0B]/45 bg-[#F59E0B]/10 p-4 text-xs">
              <p className="text-[#F6EFE0]">
                <strong className="text-[#EED084]">
                  {pendingDisclosureCount} disclosure form{pendingDisclosureCount > 1 ? 's' : ''} awaiting signature.
                </strong>{' '}
                Required before tattooing. Sign digitally or upload your printed copy in your Files Vault.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('files')}
                className="rounded-sm bg-[#D4A857] px-3.5 py-1.5 text-[11px] font-semibold text-[#06142B] hover:bg-[#EED084]"
              >
                Open Files Vault
              </button>
            </div>
          )}

          {dataLoading ? (
            <p className="py-10 text-sm text-[#C7B897]">Loading your bookings…</p>
          ) : bookings.length === 0 ? (
            <div className="border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-10 text-center">
              <p className="text-sm text-[#C7B897]">
                You haven&apos;t submitted a quote request yet.
              </p>
              <button
                type="button"
                onClick={onOpenBooking}
                className="mt-4 rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084]"
              >
                REQUEST YOUR FIRST QUOTE
              </button>
            </div>
          ) : (
            bookings.map((b) => {
              const meta = STATUS_BADGE[b.status] || { label: b.status, color: 'text-[#C7B897]' };
              const canPayDeposit =
                b.quotedTotalZar !== null && (b.status === 'accepted' || b.status === 'rejected');
              const linkedForms = disclosures.filter(
                (d) => d.bookingReference.toLowerCase() === b.reference.toLowerCase()
              );
              const pendingLinked = linkedForms.some((d) => d.status !== 'acknowledged');
              const waHref = buildClientWhatsAppHref(
                cms.studioSettings.whatsappNumber,
                `Hi RainSmiles Ink! Regarding reference ${b.reference} (${b.slotDate} at ${b.slotTime}).`
              );

              return (
                <div
                  key={b.reference}
                  className="space-y-5 border border-[#D4A857]/30 bg-[#0B1F3D]/80 p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#D4A857]/15 pb-4">
                    <div>
                      <p className="font-mono text-lg font-semibold text-[#EED084]">{b.reference}</p>
                      <p className="mt-1 text-xs text-[#C7B897]">
                        {b.slotDate} at {b.slotTime} · {b.artistName} · {b.placement}
                      </p>
                    </div>
                    <span className={`font-mono text-xs font-semibold uppercase ${meta.color}`}>
                      {meta.label}
                    </span>
                  </div>

                  {pendingLinked && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border border-[#D4A857]/35 bg-[#06142B] px-3.5 py-2 text-[11px] text-[#EED084]">
                      <span>Consent &amp; Disclosure form assigned to this booking (required before tattooing).</span>
                      <button
                        type="button"
                        onClick={() => setActiveTab('files')}
                        className="underline underline-offset-4 hover:text-[#F6EFE0]"
                      >
                        Sign / Upload in Files Vault
                      </button>
                    </div>
                  )}

                  {b.rejectionReason && (
                    <div className="border border-[#F43F5E]/40 bg-[#F43F5E]/10 p-3 text-xs text-[#F6EFE0]">
                      <strong className="text-[#F43F5E]">Note from studio:</strong> {b.rejectionReason}
                    </div>
                  )}

                  {b.quotedTotalZar !== null && (
                    <QuoteTemplate
                      compact
                      reference={b.reference}
                      clientName={b.clientName}
                      artistName={b.artistName}
                      slotDate={b.slotDate}
                      slotTime={b.slotTime}
                      placement={b.placement}
                      quotedTotalZar={b.quotedTotalZar}
                      depositPercent={b.depositPercent}
                      depositZar={b.depositZar}
                      finalBalanceZar={b.finalBalanceZar}
                      quoteNotes={b.quoteNotes}
                      quotedAt={b.quotedAt}
                      businessRegNumber={cms.studioSettings.businessRegNumber}
                    />
                  )}

                  {/* Accept / Decline Quote */}
                  {b.status === 'quoted' && (
                    <div className="space-y-3 border-t border-[#D4A857]/15 pt-4">
                      <div className="flex flex-wrap gap-3">
                        <button
                          type="button"
                          disabled={busyRef === b.reference}
                          onClick={() => handleQuoteResponse(b.reference, 'accept')}
                          className="rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-60"
                        >
                          ACCEPT QUOTE &amp; UNLOCK EFT DETAILS
                        </button>
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 rounded-sm border border-[#10B981]/50 bg-[#10B981]/10 px-4 py-2.5 text-xs font-semibold text-[#10B981]"
                          >
                            <MessageCircle className="h-4 w-4" aria-hidden="true" />
                            Discuss on WhatsApp
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={declineNotes[b.reference] || ''}
                          onChange={(e) =>
                            setDeclineNotes((prev) => ({ ...prev, [b.reference]: e.target.value }))
                          }
                          placeholder="Optional note if declining…"
                          className="flex-1 rounded-sm border border-[#D4A857]/25 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
                        />
                        <button
                          type="button"
                          disabled={busyRef === b.reference}
                          onClick={() => handleQuoteResponse(b.reference, 'decline')}
                          className="rounded-sm border border-[#F43F5E]/50 px-4 py-2 text-xs font-medium text-[#F43F5E]"
                        >
                          Decline Quote
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 50% Deposit Payment (strictly unlocked after quote acceptance) */}
                  {canPayDeposit && (
                    <div className="space-y-3 border-t border-[#D4A857]/15 pt-4 text-xs">
                      <p className="font-semibold text-[#EED084]">
                        Step 1: Pay {b.depositPercent}% Deposit (R{b.depositZar.toLocaleString('en-ZA')}.00) using reference{' '}
                        <span className="font-mono">{b.reference}</span>
                      </p>
                      <div className="grid gap-1.5 border border-[#D4A857]/25 bg-[#06142B] p-3 text-[#C7B897] sm:grid-cols-2">
                        <span>Bank: <strong className="text-[#F6EFE0]">{b.eftDetails?.bankName || 'Provided on acceptance'}</strong></span>
                        <span>Holder: <strong className="text-[#F6EFE0]">{b.eftDetails?.accountHolder || 'RainSmiles Ink (Pty) Ltd'}</strong></span>
                        <span>Account: <strong className="font-mono text-[#F6EFE0]">{b.eftDetails?.accountNumber || 'Contact studio'}</strong></span>
                        <span>Branch: <strong className="font-mono text-[#F6EFE0]">{b.eftDetails?.branchCode || '—'}</strong></span>
                      </div>
                      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/55 bg-[#06142B]/70 px-4 py-3 text-xs text-[#EED084] hover:border-[#EED084]">
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        {busyRef === b.reference
                          ? 'Uploading…'
                          : 'Upload 50% Deposit Proof of Payment (PDF / JPG / PNG)'}
                        <input
                          type="file"
                          accept="application/pdf,image/jpeg,image/png"
                          disabled={busyRef === b.reference}
                          onChange={(e) => handleProofUpload(e, b.reference, 'deposit')}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  )}

                  {/* Same-reference Final Balance Payment (after deposit verified) */}
                  {b.status === 'confirmed' && (
                    <div className="space-y-3 border-t border-[#10B981]/30 pt-4 text-xs">
                      <p className="font-semibold text-[#10B981]">
                        Deposit Confirmed — Remaining Balance Under Same Reference ({b.reference}): R
                        {b.finalBalanceZar.toLocaleString('en-ZA')}.00
                      </p>
                      <p className="text-[#C7B897]">
                        When you attend your session (or settle via EFT), continue paying under{' '}
                        <strong className="font-mono text-[#EED084]">{b.reference}</strong>. You may pay cash in person or upload your final EFT proof below.
                      </p>
                      <div className="grid gap-1.5 border border-[#D4A857]/25 bg-[#06142B] p-3 text-[#C7B897] sm:grid-cols-2">
                        <span>Bank: <strong className="text-[#F6EFE0]">{b.eftDetails?.bankName || 'Provided on acceptance'}</strong></span>
                        <span>Holder: <strong className="text-[#F6EFE0]">{b.eftDetails?.accountHolder || 'RainSmiles Ink (Pty) Ltd'}</strong></span>
                        <span>Account: <strong className="font-mono text-[#F6EFE0]">{b.eftDetails?.accountNumber || 'Contact studio'}</strong></span>
                        <span>Reference: <strong className="font-mono text-[#EED084]">{b.reference}</strong></span>
                      </div>
                      {b.hasFinalBalanceReceipt ? (
                        <p className="text-[#F59E0B]">
                          Final balance proof received ({b.finalReceiptOriginalName || 'file'}). Waiting for admin verification &amp; session completion.
                        </p>
                      ) : (
                        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#10B981]/55 bg-[#06142B]/70 px-4 py-3 text-xs text-[#10B981] hover:border-[#10B981]">
                          <Upload className="h-4 w-4" aria-hidden="true" />
                          {busyRef === b.reference
                            ? 'Uploading…'
                            : 'Optional: Upload Final Balance EFT Proof (Same Reference)'}
                          <input
                            type="file"
                            accept="application/pdf,image/jpeg,image/png"
                            disabled={busyRef === b.reference}
                            onChange={(e) => handleProofUpload(e, b.reference, 'final')}
                            className="sr-only"
                          />
                        </label>
                      )}
                    </div>
                  )}

                  {b.status === 'completed' && (
                    <div className="border border-[#10B981]/35 bg-[#10B981]/10 p-3 text-xs text-[#F6EFE0]">
                      <strong className="text-[#34D399]">Completed &amp; Paid in Full</strong> — Final balance settled via{' '}
                      <span className="uppercase">{b.finalBalanceMethod || 'EFT'}</span>
                      {b.finalBalancePaidAt
                        ? ` on ${new Date(b.finalBalancePaidAt).toLocaleDateString()}.`
                        : '.'}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* TAB 2: FILES / DOCUMENTS VAULT */}
      {activeTab === 'files' && (
        <section className="mt-8 space-y-5">
          {/* Branded RainSmiles Ink Consent Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 border border-[#D4A857]/35 bg-[#051024] p-5 text-xs text-[#C7B897]">
            <div className="flex items-start gap-3">
              <picture className="h-11 w-11 shrink-0">
                <source
                  srcSet="/assets/rainsmiles-flower-icon-272.webp 1x, /assets/rainsmiles-flower-icon-544.webp 2x"
                  type="image/webp"
                />
                <img
                  src="/assets/rainsmiles-flower-icon.png"
                  alt="RainSmiles Ink flower emblem"
                  width={44}
                  height={32}
                  className="h-11 w-11 object-contain"
                />
              </picture>
              <div>
                <p className="font-display text-sm font-semibold tracking-[0.06em] text-[#EED084]">
                  {BUSINESS_CONFIG.legalName} — Disclosure &amp; Consent Vault
                </p>
                <p className="mt-0.5 font-mono text-[10px] tracking-[0.12em] text-[#D4A857]">
                  {BUSINESS_CONFIG.primaryTagline} · &ldquo;{BUSINESS_CONFIG.closingMotif}&rdquo;
                </p>
                <p className="mt-1.5 leading-relaxed">
                  Complete assigned forms digitally on the website (fields + drawn signature + typed attestation), or download/print the branded PDF to sign by hand and upload a clear photo/scan. All documents use short-lived private signed storage links.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={pdfBusyId === 'global-template'}
                onClick={() => handleDownloadBrandedPdf()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-[#D4A857] px-3.5 py-2 font-semibold text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
              >
                <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                {pdfBusyId === 'global-template' ? 'Generating PDF…' : 'Download Blank PDF'}
              </button>
              <button
                type="button"
                disabled={pdfBusyId === 'print-global-template'}
                onClick={() => handlePrintBrandedPdf()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[#D4A857]/45 px-3 py-2 font-semibold text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                {pdfBusyId === 'print-global-template' ? 'Preparing…' : 'Print Blank Form'}
              </button>
              {cms.studioSettings.consentFormUrl && (
                cms.studioSettings.consentFormUrl.startsWith('data:') ? (
                  <a
                    href={cms.studioSettings.consentFormUrl}
                    download={cms.studioSettings.consentFormName || 'RainSmiles-Custom-Consent.pdf'}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[#D4A857]/45 px-3 py-2 font-semibold text-[#EED084] hover:border-[#EED084]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Studio Custom PDF
                  </a>
                ) : (
                  <a
                    href={cms.studioSettings.consentFormUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[#D4A857]/45 px-3 py-2 font-semibold text-[#EED084] hover:border-[#EED084]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Studio Custom PDF
                  </a>
                )
              )}
            </div>
          </div>

          {disclosures.length === 0 ? (
            <div className="border border-[#D4A857]/25 bg-[#0B1F3D]/60 p-10 text-center text-sm text-[#C7B897]">
              No disclosure or consent forms have been assigned to your account yet. You can still download the printable RainSmiles Ink template above.
            </div>
          ) : (
            <div className="space-y-5">
              {disclosures.map((disc) => {
                const mode = signModeMap[disc.id] || 'digital';
                const typedSig = sigInputs[disc.id] ?? `${client.firstName} ${client.lastName}`;
                const attested = Boolean(attestMap[disc.id]);
                const fields = fieldsMap[disc.id] || {};
                const isAck = disc.status === 'acknowledged';

                return (
                  <div
                    key={disc.id}
                    className="space-y-4 border border-[#D4A857]/30 bg-[#0B1F3D]/85 p-5 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#D4A857]/15 pb-3">
                      <div>
                        <p className="flex items-center gap-2 font-display text-base font-semibold text-[#F6EFE0]">
                          <FileSignature className="h-4 w-4 text-[#D4A857]" aria-hidden="true" />
                          {disc.title}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#C7B897]">
                          Ref: {disc.bookingReference} · Sent {new Date(disc.sentAt).toLocaleDateString()}
                          {disc.requiresBeforeSession !== false
                            ? ' · Required before tattooing'
                            : ''}
                        </p>
                      </div>
                      <span
                        className={`rounded-sm border px-2.5 py-1 font-mono text-[10px] font-semibold uppercase ${
                          isAck
                            ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#34D399]'
                            : 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#EED084]'
                        }`}
                      >
                        {isAck
                          ? disc.completionMethod === 'printed_upload'
                            ? 'Completed · Uploaded Copy'
                            : 'Signed Digitally'
                          : 'Action Required'}
                      </span>
                    </div>

                    <p className="whitespace-pre-line leading-relaxed text-[#C7B897]">
                      {disc.instructions}
                    </p>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={pdfBusyId === disc.id}
                        onClick={() => handleDownloadBrandedPdf(disc)}
                        className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/55 bg-[#06142B] px-3 py-1.5 font-medium text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
                      >
                        <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                        {pdfBusyId === disc.id
                          ? 'Building PDF…'
                          : isAck
                            ? 'Download Signed Branded PDF'
                            : 'Download Printable Branded PDF'}
                      </button>

                      {disc.fileUrl && (
                        disc.fileUrl.startsWith('data:') ? (
                          <a
                            href={disc.fileUrl}
                            download={disc.fileName || 'RainSmiles-Custom-Consent.pdf'}
                            className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 bg-[#06142B] px-3 py-1.5 text-[#EED084] hover:border-[#EED084]"
                          >
                            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                            Studio Attachment ({disc.fileName || 'PDF'})
                          </a>
                        ) : (
                          <a
                            href={disc.fileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 bg-[#06142B] px-3 py-1.5 text-[#EED084] hover:border-[#EED084]"
                          >
                            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                            Studio Attachment ({disc.fileName || 'PDF'})
                          </a>
                        )
                      )}

                      <button
                        type="button"
                        disabled={pdfBusyId === `print-${disc.id}`}
                        onClick={() => handlePrintBrandedPdf(disc)}
                        className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 px-3 py-1.5 text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        {pdfBusyId === `print-${disc.id}`
                          ? 'Preparing…'
                          : isAck
                            ? 'Print Signed Form'
                            : 'Print Blank Form'}
                      </button>
                    </div>

                    {isAck ? (
                      <div className="space-y-3 border-t border-[#10B981]/30 pt-3 text-[#C7B897]">
                        <p className="font-medium text-[#34D399]">
                          {disc.completionMethod === 'printed_upload'
                            ? 'Signed printed copy received and stored in your private vault.'
                            : `Digitally signed as "${disc.signatureName || 'Client'}".`}{' '}
                          {disc.acknowledgedAt
                            ? `(${new Date(disc.acknowledgedAt).toLocaleString()})`
                            : ''}
                        </p>
                        {disc.signedFields && (
                          <dl className="grid gap-2 border border-[#D4A857]/20 bg-[#06142B] p-3 text-[11px] sm:grid-cols-2">
                            {disc.signedFields.idOrPassport && (
                              <div>
                                <dt className="text-[#C7B897]/80">ID / Passport</dt>
                                <dd className="font-mono text-[#F6EFE0]">{disc.signedFields.idOrPassport}</dd>
                              </div>
                            )}
                            {disc.signedFields.emergencyContactName && (
                              <div>
                                <dt className="text-[#C7B897]/80">Emergency Contact</dt>
                                <dd className="text-[#F6EFE0]">
                                  {disc.signedFields.emergencyContactName} ({disc.signedFields.emergencyContactPhone})
                                </dd>
                              </div>
                            )}
                            {disc.signedFields.allergiesOrConditions && (
                              <div className="sm:col-span-2">
                                <dt className="text-[#C7B897]/80">Allergies / Medical Notes</dt>
                                <dd className="text-[#F6EFE0]">{disc.signedFields.allergiesOrConditions}</dd>
                              </div>
                            )}
                          </dl>
                        )}
                        {disc.signatureSignedUrl && (
                          <div className="max-w-xs overflow-hidden rounded-sm border border-[#D4A857]/30 bg-[#F6EFE0] p-2">
                            <img
                              src={disc.signatureSignedUrl}
                              alt={`Saved digital signature by ${disc.signatureName || 'Client'}`}
                              className="h-20 w-full object-contain"
                            />
                          </div>
                        )}
                        <div className="flex flex-wrap gap-3">
                          {disc.signatureSignedUrl && (
                            <a
                              href={disc.signatureSignedUrl}
                              download={`signature-${disc.bookingReference}.png`}
                              target={disc.signatureSignedUrl.startsWith('http') ? '_blank' : undefined}
                              rel={disc.signatureSignedUrl.startsWith('http') ? 'noopener noreferrer' : undefined}
                              className="inline-flex items-center gap-1 text-[#EED084] underline underline-offset-4"
                            >
                              {disc.signatureSignedUrl.startsWith('http')
                                ? 'Signature PNG (5-min signed link)'
                                : 'Download Signature PNG'}
                            </a>
                          )}
                          {disc.signedDocumentUrl && (
                            disc.signedDocumentUrl.startsWith('data:') ? (
                              <a
                                href={disc.signedDocumentUrl}
                                download={`signed-disclosure-${disc.bookingReference}`}
                                className="inline-flex items-center gap-1 text-[#EED084] underline underline-offset-4"
                              >
                                Download Uploaded Signed Copy
                              </a>
                            ) : (
                              <a
                                href={disc.signedDocumentUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#EED084] underline underline-offset-4"
                              >
                                View Uploaded Signed Copy (5-min signed link)
                              </a>
                            )
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4 border-t border-[#D4A857]/15 pt-4">
                        {/* Completion Method Selector */}
                        <div className="grid grid-cols-2 gap-1.5 bg-[#06142B] p-1">
                          <button
                            type="button"
                            onClick={() =>
                              setSignModeMap((prev) => ({ ...prev, [disc.id]: 'digital' }))
                            }
                            className={`rounded-sm py-2 text-[11px] font-semibold ${
                              mode === 'digital'
                                ? 'bg-[#D4A857] text-[#06142B]'
                                : 'text-[#C7B897] hover:text-[#F6EFE0]'
                            }`}
                          >
                            Path A: Sign Digitally Here
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSignModeMap((prev) => ({ ...prev, [disc.id]: 'upload' }))
                            }
                            className={`rounded-sm py-2 text-[11px] font-semibold ${
                              mode === 'upload'
                                ? 'bg-[#D4A857] text-[#06142B]'
                                : 'text-[#C7B897] hover:text-[#F6EFE0]'
                            }`}
                          >
                            Path B: Upload Signed Scan / Photo
                          </button>
                        </div>

                        {mode === 'digital' ? (
                          <form onSubmit={(e) => handleDigitalSign(e, disc)} className="space-y-3.5">
                            <div className="grid gap-3 border border-[#D4A857]/25 bg-[#06142B]/80 p-3.5 sm:grid-cols-2">
                              <div>
                                <label htmlFor={`id-doc-${disc.id}`} className="block text-[11px] text-[#C7B897]">
                                  SA ID / Passport Number *
                                </label>
                                <input
                                  id={`id-doc-${disc.id}`}
                                  type="text"
                                  required
                                  value={fields.idOrPassport || ''}
                                  onChange={(e) => updateDiscField(disc.id, 'idOrPassport', e.target.value)}
                                  placeholder="Required for 18+ studio verification"
                                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 font-mono text-xs text-[#F6EFE0]"
                                />
                              </div>
                              <div>
                                <label htmlFor={`emg-name-${disc.id}`} className="block text-[11px] text-[#C7B897]">
                                  Emergency Contact Name *
                                </label>
                                <input
                                  id={`emg-name-${disc.id}`}
                                  type="text"
                                  required
                                  value={fields.emergencyContactName || ''}
                                  onChange={(e) =>
                                    updateDiscField(disc.id, 'emergencyContactName', e.target.value)
                                  }
                                  placeholder="Full name of emergency contact"
                                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                                />
                              </div>
                              <div>
                                <label htmlFor={`emg-phone-${disc.id}`} className="block text-[11px] text-[#C7B897]">
                                  Emergency Contact Phone *
                                </label>
                                <input
                                  id={`emg-phone-${disc.id}`}
                                  type="tel"
                                  required
                                  value={fields.emergencyContactPhone || ''}
                                  onChange={(e) =>
                                    updateDiscField(disc.id, 'emergencyContactPhone', e.target.value)
                                  }
                                  placeholder="+27…"
                                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 font-mono text-xs text-[#F6EFE0]"
                                />
                              </div>
                              <div>
                                <label htmlFor={`med-notes-${disc.id}`} className="block text-[11px] text-[#C7B897]">
                                  Allergies / Skin Conditions / Medications
                                </label>
                                <input
                                  id={`med-notes-${disc.id}`}
                                  type="text"
                                  value={fields.allergiesOrConditions || ''}
                                  onChange={(e) =>
                                    updateDiscField(disc.id, 'allergiesOrConditions', e.target.value)
                                  }
                                  placeholder="None declared, or list sensitivities / conditions"
                                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                                />
                              </div>
                              <label className="flex items-start gap-2 text-[11px] text-[#C7B897] sm:col-span-2">
                                <input
                                  type="checkbox"
                                  checked={Boolean(fields.fitAndSoberConfirmed)}
                                  onChange={(e) =>
                                    updateDiscField(disc.id, 'fitAndSoberConfirmed', e.target.checked)
                                  }
                                  className="mt-0.5 accent-[#D4A857]"
                                />
                                <span>
                                  I confirm I am 18+, sober, well-nourished, and medically fit to undergo tattooing.
                                </span>
                              </label>
                              <label className="flex items-start gap-2 text-[11px] text-[#C7B897] sm:col-span-2">
                                <input
                                  type="checkbox"
                                  checked={Boolean(fields.aftercareUnderstood)}
                                  onChange={(e) =>
                                    updateDiscField(disc.id, 'aftercareUnderstood', e.target.checked)
                                  }
                                  className="mt-0.5 accent-[#D4A857]"
                                />
                                <span>
                                  I understand the studio&apos;s aftercare commitment, healing variability, and 72-hour deposit policy.
                                </span>
                              </label>
                            </div>

                            <SignatureCanvas
                              disabled={busyRef === disc.id}
                              onChange={(dataUrl) =>
                                setSigCanvasMap((prev) => ({ ...prev, [disc.id]: dataUrl }))
                              }
                            />
                            <div>
                              <label
                                htmlFor={`sig-name-${disc.id}`}
                                className="block text-[11px] text-[#C7B897]"
                              >
                                Typed Full Legal Name (Electronic Attestation) *
                              </label>
                              <input
                                id={`sig-name-${disc.id}`}
                                type="text"
                                required
                                value={typedSig}
                                onChange={(e) =>
                                  setSigInputs((prev) => ({ ...prev, [disc.id]: e.target.value }))
                                }
                                placeholder="Full legal name"
                                className="mt-1 w-full rounded-sm border border-[#D4A857]/35 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
                              />
                            </div>
                            <label className="flex items-start gap-2 text-[11px] text-[#C7B897]">
                              <input
                                type="checkbox"
                                checked={attested}
                                onChange={(e) =>
                                  setAttestMap((prev) => ({ ...prev, [disc.id]: e.target.checked }))
                                }
                                className="mt-0.5 accent-[#D4A857]"
                              />
                              <span>
                                I confirm I am 18+, have read the RainSmiles Ink disclosure carefully, and agree that this digital signature, typed name, timestamp, IP, and browser audit record represent my binding consent.
                              </span>
                            </label>
                            <button
                              type="submit"
                              disabled={busyRef === disc.id}
                              className="w-full rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold tracking-[0.06em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-60"
                            >
                              {busyRef === disc.id ? 'SAVING SIGNATURE…' : 'SUBMIT DIGITAL SIGNATURE'}
                            </button>
                          </form>
                        ) : (
                          <div className="space-y-2.5">
                            <p className="text-[11px] text-[#C7B897]">
                              Download and print the branded PDF above, sign it by hand, and upload a clear PDF scan or phone photo (JPG/PNG, max 5 MB). Photo scans can be cropped or kept unaltered in one click.
                            </p>
                            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/55 bg-[#06142B]/70 px-4 py-4 text-xs text-[#EED084] hover:border-[#EED084]">
                              <Upload className="h-4 w-4" aria-hidden="true" />
                              {busyRef === disc.id
                                ? 'Uploading signed copy…'
                                : 'Upload Signed Form Scan / Phone Photo (PDF / JPG / PNG)'}
                              <input
                                type="file"
                                accept="application/pdf,image/jpeg,image/png"
                                disabled={busyRef === disc.id}
                                onChange={(e) => handleSignedFileUpload(e, disc)}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: PROFILE & POPIA */}
      {activeTab === 'profile' && (
        <section className="mt-8 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
          <div className="flex items-center gap-2 text-[#EED084]">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold">Saved Client Profile</h2>
          </div>
          <dl className="mt-5 grid gap-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-[#C7B897]">First Name</dt>
              <dd className="mt-1 font-medium text-[#F6EFE0]">{client.firstName}</dd>
            </div>
            <div>
              <dt className="text-[#C7B897]">Last Name</dt>
              <dd className="mt-1 font-medium text-[#F6EFE0]">{client.lastName}</dd>
            </div>
            <div>
              <dt className="text-[#C7B897]">Email Address</dt>
              <dd className="mt-1 font-medium text-[#F6EFE0]">{client.email}</dd>
            </div>
            <div>
              <dt className="text-[#C7B897]">Phone / WhatsApp</dt>
              <dd className="mt-1 font-medium text-[#F6EFE0]">{client.phone}</dd>
            </div>
            <div>
              <dt className="text-[#C7B897]">Date of Birth (18+ verified)</dt>
              <dd className="mt-1 font-mono text-[#F6EFE0]">{client.dateOfBirth}</dd>
            </div>
            <div>
              <dt className="text-[#C7B897]">Account Created</dt>
              <dd className="mt-1 font-mono text-[#F6EFE0]">
                {new Date(client.createdAt).toLocaleDateString()}
              </dd>
            </div>
          </dl>
          <p className="mt-6 border-t border-[#D4A857]/15 pt-4 text-[11px] leading-relaxed text-[#C7B897]">
            Protected under POPIA: your personal profile, uploaded reference designs, proof-of-payment receipts, and signed disclosure forms are kept strictly private and accessed only through authenticated sessions with short-lived signed links. To request a correction or deletion, email{' '}
            <a
              href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`}
              className="text-[#EED084] underline underline-offset-4"
            >
              {BUSINESS_CONFIG.contact.privacyEmail}
            </a>
            .
          </p>
        </section>
      )}
      {/* TAB 3: SHARE HEALED TATTOO PHOTOS */}
      {activeTab === 'healed' && (
        <section className="mt-8 space-y-6">
          <form
            onSubmit={handleHealedSubmit}
            className="space-y-4 border border-[#D4A857]/30 bg-[#0B1F3D]/85 p-6 text-xs"
          >
            <div className="border-b border-[#D4A857]/15 pb-3">
              <p className="flex items-center gap-2 font-display text-base font-semibold text-[#EED084]">
                <Camera className="h-4 w-4 text-[#D4A857]" aria-hidden="true" />
                Share Your Healed Tattoo With RainSmiles Ink
              </p>
              <p className="mt-1 text-[#C7B897]">
                Once your tattoo has healed (typically 4–6 weeks), upload a clear daylight photo so our studio can feature it in the Aftercare &amp; Healed Gallery.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="healed-ref" className="block text-[#C7B897]">
                  Booking Reference (Optional)
                </label>
                <input
                  id="healed-ref"
                  type="text"
                  value={healedRef}
                  onChange={(e) => setHealedRef(e.target.value)}
                  placeholder="e.g. Tattoo-482910"
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-[#F6EFE0]"
                />
              </div>
              <div>
                <label htmlFor="healed-timeframe" className="block text-[#C7B897]">
                  Healing Timeframe
                </label>
                <input
                  id="healed-timeframe"
                  type="text"
                  value={healedTimeframe}
                  onChange={(e) => setHealedTimeframe(e.target.value)}
                  placeholder="e.g. Healed 6 weeks"
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-[#F6EFE0]"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="healed-title" className="block text-[#C7B897]">
                  Tattoo Title / Placement
                </label>
                <input
                  id="healed-title"
                  type="text"
                  value={healedTitle}
                  onChange={(e) => setHealedTitle(e.target.value)}
                  placeholder="e.g. Fine-line Lotus — Inner Forearm"
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-[#F6EFE0]"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="healed-caption" className="block text-[#C7B897]">
                  Notes or Healing Experience (Optional)
                </label>
                <textarea
                  id="healed-caption"
                  rows={2}
                  value={healedCaption}
                  onChange={(e) => setHealedCaption(e.target.value)}
                  placeholder="Share how it healed or a short testimonial…"
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-[#F6EFE0]"
                />
              </div>
            </div>

            <label
              htmlFor="healed-photo-input"
              className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/55 bg-[#06142B]/70 px-4 py-4 text-[#EED084] hover:border-[#EED084]"
            >
              <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {healedFile
                  ? `Selected: ${healedFile.name}`
                  : 'Choose Healed Tattoo Photo (JPG or PNG, max 5 MB)'}
              </span>
            </label>
            <input
              id="healed-photo-input"
              type="file"
              accept="image/jpeg,image/png"
              onChange={handleHealedFileSelect}
              className="sr-only"
            />

            <button
              type="submit"
              disabled={healedBusy || !healedFile}
              className="rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
            >
              {healedBusy ? 'SENDING PHOTO…' : 'SEND HEALED PHOTO TO STUDIO'}
            </button>
          </form>

          {healedPhotos.length === 0 ? (
            <div className="border border-[#D4A857]/20 bg-[#0B1F3D]/50 p-8 text-center text-xs text-[#C7B897]">
              No healed tattoo photos submitted yet.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {healedPhotos.map((item) => (
                <div
                  key={item.id}
                  className="overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D]/80 text-xs"
                >
                  {item.previewSignedUrl && (
                    <img
                      src={item.previewSignedUrl}
                      alt={item.title}
                      className="h-48 w-full object-cover"
                    />
                  )}
                  <div className="space-y-1.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-display text-sm font-semibold text-[#F6EFE0]">
                        {item.title}
                      </p>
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
                    <p className="font-mono text-[11px] text-[#D4A857]">
                      {item.timeframe} · Ref: {item.bookingReference}
                    </p>
                    {item.caption && <p className="text-[#C7B897]">{item.caption}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </article>
  );
}
