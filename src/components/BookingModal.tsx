import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Calendar, Check, Copy, Upload, X } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import {
  fetchAvailableSlots,
  submitManualEftBooking,
  type SubmitBookingResponse,
} from '../services/bookingApi.ts';
import type { AvailableSlotsResponse } from '../types/studio.ts';

interface BookingModalProps {
  open: boolean;
  onClose: () => void;
}

function generateLocalReference(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `RSI-${num}`;
}

function getDefaultDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1); // Skip Sunday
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
  const [step, setStep] = useState<1 | 2>(1);
  const [reference, setReference] = useState<string>(() => generateLocalReference());
  const [artistId, setArtistId] = useState<string>(BUSINESS_CONFIG.artists[0].id);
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

  const [popFile, setPopFile] = useState<File | null>(null);
  const [refFile, setRefFile] = useState<File | null>(null);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<SubmitBookingResponse | null>(null);

  const selectedStyle = useMemo(
    () => BUSINESS_CONFIG.tattooStyles.find((s) => s.id === styleId) ?? BUSINESS_CONFIG.tattooStyles[0],
    [styleId]
  );

  useEffect(() => {
    if (!open) return;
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
  }, [open, slotDate, artistId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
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

  const handlePopChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    const msg = validateFile(file);
    if (msg) {
      setError(msg);
      e.target.value = '';
      return;
    }
    setError(null);
    setPopFile(file);
  };

  const handleRefChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    const msg = validateFile(file);
    if (msg) {
      setError(msg);
      e.target.value = '';
      return;
    }
    setError(null);
    setRefFile(file);
  };

  const copyReference = async () => {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!slotTime) {
      setError('Please select an available time slot.');
      return;
    }
    if (!popFile) {
      setError('Please upload your EFT proof of payment (PDF, JPG, or PNG).');
      return;
    }
    setSubmitting(true);
    try {
      const popBase64 = await fileToBase64(popFile);
      const refBase64 = refFile ? await fileToBase64(refFile) : null;

      const result = await submitManualEftBooking({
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
        proofOfPayment: {
          name: popFile.name,
          mimeType: popFile.type,
          base64Data: popBase64,
        },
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit booking.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setConfirmation(null);
    setStep(1);
    setReference(generateLocalReference());
    setPopFile(null);
    setRefFile(null);
    setError(null);
  };

  // Bottom-right floating overlay on desktop; comfortable bottom sheet on mobile. Zero AdSense inside.
  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Manual EFT Booking Overlay"
      data-native-cursor="true"
      className="fixed bottom-4 right-4 z-50 flex max-h-[88vh] w-[calc(100vw-2rem)] max-w-[400px] flex-col overflow-hidden border border-[#D4A857]/45 bg-[#0B1F3D]/98 text-[#F6EFE0] shadow-[0_24px_60px_rgba(0,0,0,0.7)] backdrop-blur-md sm:bottom-6 sm:right-6"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#D4A857]/25 px-5 py-3.5">
        <div>
          <p className="font-display text-xs font-semibold tracking-[0.14em] text-[#EED084]">
            SECURE AN APPOINTMENT — MANUAL EFT
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close booking overlay"
          className="p-1 text-[#C7B897] transition-colors hover:text-[#F6EFE0]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable body */}
      <div className="overflow-y-auto px-5 py-4">
        {confirmation ? (
          <div className="space-y-4 py-3 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]">
              <Check className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-display text-lg font-semibold text-[#F6EFE0]">
                Submission Received
              </h3>
              <p className="mt-1 text-xs text-[#C7B897]">
                Status: <span className="font-medium text-[#F59E0B]">Pending Verification</span>
              </p>
            </div>
            <div className="border border-[#D4A857]/30 bg-[#06142B] p-3 text-left text-xs">
              <div className="flex justify-between py-1">
                <span className="text-[#C7B897]">EFT Reference</span>
                <span className="font-mono font-medium text-[#EED084]">{confirmation.reference}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[#C7B897]">Slot Reserved</span>
                <span className="font-mono text-[#F6EFE0]">
                  {confirmation.slotDate} · {confirmation.slotTime}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-[#C7B897]">Deposit Amount</span>
                <span className="font-mono tabular-nums text-[#F6EFE0]">R{confirmation.depositZar}.00</span>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[#C7B897]">
              {confirmation.verificationWindow}
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={resetForm}
                className="flex-1 rounded-sm border border-[#D4A857]/40 px-3 py-2 text-xs font-medium text-[#F6EFE0] hover:border-[#EED084]"
              >
                New Booking
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 rounded-sm bg-[#D4A857] px-3 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#C7B897]">
              Step {step} of 2: {step === 1 ? 'Reserve Slot & Style' : 'Client Details & Proof of Payment'}
            </p>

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
                  <select
                    id="bk-artist"
                    value={artistId}
                    onChange={(e) => setArtistId(e.target.value)}
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
                  >
                    {BUSINESS_CONFIG.artists.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.specialtyLabel}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="bk-style" className="block text-xs text-[#C7B897]">
                    Select Tattoo Style
                  </label>
                  <select
                    id="bk-style"
                    value={styleId}
                    onChange={(e) => setStyleId(e.target.value)}
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0]"
                  >
                    {BUSINESS_CONFIG.tattooStyles.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} (Deposit R{s.depositZar})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="bk-date" className="flex items-center gap-1.5 text-xs text-[#C7B897]">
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
                    <p className="mt-1.5 text-xs text-[#C7B897]">Checking server availability…</p>
                  ) : (
                    <div className="mt-1.5 grid grid-cols-2 gap-2">
                      {(slotsData?.slots || BUSINESS_CONFIG.slotSchedule.map((time) => ({ time, available: true, reason: 'available' as const }))).map((slot) => (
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

                {/* Generated EFT Reference & Bank Details */}
                <div className="border border-[#D4A857]/40 bg-[#06142B] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] text-[#C7B897]">EFT Reference Code</p>
                      <p className="font-mono text-base font-medium text-[#EED084]">{reference}</p>
                    </div>
                    <button
                      type="button"
                      onClick={copyReference}
                      className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2 py-1 text-[11px] text-[#EED084] hover:border-[#EED084]"
                    >
                      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] tabular-nums text-[#C7B897]">
                    Required Deposit: R{selectedStyle.depositZar}.00
                  </p>
                  <div className="mt-2.5 space-y-0.5 border-t border-[#D4A857]/15 pt-2 text-[11px] text-[#C7B897]">
                    <p>Bank: <span className="text-[#F6EFE0]">{BUSINESS_CONFIG.eftDetails.bankName}</span></p>
                    <p>Account Holder: <span className="text-[#F6EFE0]">{BUSINESS_CONFIG.eftDetails.accountHolder}</span></p>
                    <p className="font-mono tabular-nums">
                      Acc: <span className="text-[#F6EFE0]">{BUSINESS_CONFIG.eftDetails.accountNumber}</span> · Branch: <span className="text-[#F6EFE0]">{BUSINESS_CONFIG.eftDetails.branchCode}</span>
                    </p>
                  </div>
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
                  CONTINUE TO DETAILS &amp; PROOF
                </button>
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2.5">
                  <div>
                    <label htmlFor="bk-name" className="block text-xs text-[#C7B897]">Full Name *</label>
                    <input
                      id="bk-name"
                      type="text"
                      required
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="e.g. Kabelo Ndlovu"
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-sm text-[#F6EFE0] placeholder:text-[#C7B897]/40"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="bk-email" className="block text-xs text-[#C7B897]">Email *</label>
                      <input
                        id="bk-email"
                        type="email"
                        required
                        value={clientEmail}
                        onChange={(e) => setClientEmail(e.target.value)}
                        className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-2 text-xs text-[#F6EFE0]"
                      />
                    </div>
                    <div>
                      <label htmlFor="bk-phone" className="block text-xs text-[#C7B897]">Phone *</label>
                      <input
                        id="bk-phone"
                        type="tel"
                        required
                        value={clientPhone}
                        onChange={(e) => setClientPhone(e.target.value)}
                        placeholder="+27…"
                        className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-2 text-xs text-[#F6EFE0]"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="bk-placement" className="block text-xs text-[#C7B897]">Placement &amp; Size *</label>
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
                    <label htmlFor="bk-story" className="block text-xs text-[#C7B897]">Story / Concept Notes</label>
                    <textarea
                      id="bk-story"
                      rows={2}
                      value={storyNotes}
                      onChange={(e) => setStoryNotes(e.target.value)}
                      placeholder="Share the meaning or elements behind your piece…"
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0] placeholder:text-[#C7B897]/40"
                    />
                  </div>
                </div>

                {/* Required POP Upload */}
                <div>
                  <label
                    htmlFor="bk-pop"
                    className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/55 bg-[#06142B]/70 px-3 py-2.5 text-xs text-[#EED084] transition-colors hover:border-[#EED084]"
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {popFile ? `POP: ${popFile.name}` : 'Upload Proof of Payment (PDF / JPG / PNG) *'}
                    </span>
                  </label>
                  <input
                    id="bk-pop"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={handlePopChange}
                    className="sr-only"
                  />
                </div>

                {/* Optional Reference Photo Upload */}
                <div>
                  <label
                    htmlFor="bk-ref"
                    className="flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-dashed border-[#D4A857]/25 bg-[#06142B]/40 px-3 py-2 text-xs text-[#C7B897] transition-colors hover:border-[#D4A857]/60"
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {refFile ? `Ref: ${refFile.name}` : 'Optional Reference Photo (JPG / PNG / PDF)'}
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
                    {submitting ? 'SUBMITTING…' : 'SUBMIT FOR MANUAL VERIFICATION'}
                  </button>
                </div>

                <p className="text-[11px] leading-snug text-[#C7B897]/80">
                  Your slot is held pending manual EFT verification ({BUSINESS_CONFIG.bookingPolicy.verificationWindow}) Files are stored privately.
                </p>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
