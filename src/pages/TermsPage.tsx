import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';

export function TermsPage() {
  const { cms } = useCms();
  const extraNote = cms.legalNotes.termsAdditionalNote.trim();
  return (
    <article className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          STUDIO POLICIES
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl">
          Terms &amp; Conditions
        </h1>
        <p className="mt-3 text-xs text-[#C7B897]">
          {BUSINESS_CONFIG.legalName} · {BUSINESS_CONFIG.address.full}
        </p>
      </header>

      <div className="mt-10 space-y-8 text-sm leading-[1.8] text-[#C7B897]">
        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            1. Quote-First Booking &amp; Manual EFT Deposit Rule
          </h2>
          <p className="mt-3">
            {BUSINESS_CONFIG.bookingPolicy.depositRule} No payment is collected when submitting your initial <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span> request. After accepting your custom studio quote, deposit banking details unlock. Submitting proof of payment places your selected slot into a temporary <em>Pending Verification</em> hold; appointments are confirmed only after manual verification ({BUSINESS_CONFIG.bookingPolicy.verificationWindow}). The remaining balance is settled under the same reference once your session is completed.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            2. Rescheduling &amp; Cancellations
          </h2>
          <p className="mt-3">
            Clients may reschedule once without losing their deposit with at least {BUSINESS_CONFIG.bookingPolicy.rescheduleNoticeHours} hours notice before their confirmed session. Cancellations inside {BUSINESS_CONFIG.bookingPolicy.rescheduleNoticeHours} hours, missed appointments, or late arrivals exceeding 30 minutes may forfeit the deposit.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            3. Age Verification, Disclosure Forms &amp; Health Readiness
          </h2>
          <p className="mt-3">
            All clients must be at least {BUSINESS_CONFIG.bookingPolicy.minimumAge} years old and present valid photo identification upon arrival. Any assigned Disclosure &amp; Consent Form must be completed before tattooing — either signed digitally in your client account Files Vault or printed, signed, and uploaded or brought in person. Please arrive well-rested, hydrated, and sober. The studio reserves the right to decline or postpone any session if a client is intoxicated or presents a skin condition preventing safe tattooing.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            4. Custom Artwork &amp; Intellectual Property
          </h2>
          <p className="mt-3">
            All original tattoo designs drawn by {BUSINESS_CONFIG.artistName} remain the creative work of {BUSINESS_CONFIG.legalName}. Design previews are shared strictly for session preparation and may not be reproduced by another artist without written consent.
          </p>
        </section>

        {extraNote && (
          <section className="border-t border-[#D4A857]/20 pt-6">
            <h2 className="font-display text-xl font-semibold text-[#EED084]">
              5. Additional Studio Terms
            </h2>
            <p className="mt-3 whitespace-pre-line">{extraNote}</p>
          </section>
        )}
      </div>
    </article>
  );
}
