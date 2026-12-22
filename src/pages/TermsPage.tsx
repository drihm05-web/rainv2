import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';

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
          {BUSINESS_CONFIG.legalName} · {BUSINESS_CONFIG.address.full} · Last updated: December 2026
        </p>
      </header>

      <div className="mt-10 space-y-8 text-sm leading-[1.8] text-[#C7B897]">
        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            1. Studio-by-Appointment Model &amp; Custom Quotes
          </h2>
          <p className="mt-3">
            {BUSINESS_CONFIG.legalName} operates as a private custom tattoo studio strictly by
            appointment at {BUSINESS_CONFIG.address.full}. Walk-in sessions are not guaranteed.
            Submitting a booking request generates a private{' '}
            <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span> reference number and
            does not reserve a studio date until your quotation is accepted and your deposit is
            manually verified.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            2. Deposits, Payment &amp; Verification
          </h2>
          <p className="mt-3">
            {BUSINESS_CONFIG.bookingPolicy.depositRule} No payment is collected when submitting your
            initial booking request. After accepting your custom studio quote, deposit banking
            details unlock. Uploading proof of payment places your selected slot into a temporary{' '}
            <em>Pending Verification</em> hold; appointments are confirmed only after manual
            verification ({BUSINESS_CONFIG.bookingPolicy.verificationWindow}). The remaining 50%
            balance is payable upon session completion via EFT (under the same reference) or cash.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            3. Rescheduling, Cancellations, Refunds &amp; Forfeiture
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            <li>
              <strong className="text-[#F6EFE0]">Rescheduling:</strong> Clients may reschedule once
              without forfeiting their deposit provided written notice (email or WhatsApp) is sent
              at least {BUSINESS_CONFIG.bookingPolicy.rescheduleNoticeHours} hours before the
              confirmed appointment time.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Late cancellations &amp; no-shows:</strong>{' '}
              Cancellations made with less than {BUSINESS_CONFIG.bookingPolicy.rescheduleNoticeHours}{' '}
              hours notice, missed appointments (no-shows), or arrivals more than 30 minutes late
              without prior approval may result in forfeiture of the deposit to compensate for
              reserved studio time and custom design preparation.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Deposit refunds:</strong> Because custom deposits
              reserve dedicated artist time and cover original drawing preparation, deposits are
              generally non-refundable for client change of mind. If {BUSINESS_CONFIG.brandName}{' '}
              must cancel or postpone a session due to artist illness or studio circumstances, you
              will be offered priority rebooking or a refund of your verified deposit.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Design changes:</strong> Major concept, style, or
              size changes requested shortly before your session may require a revised quote or
              rescheduled date.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            4. 18+ Age Requirement &amp; Photo Identification
          </h2>
          <p className="mt-3">
            All clients must be at least {BUSINESS_CONFIG.bookingPolicy.minimumAge} years old. A
            valid South African ID card/book, passport, or driver’s license must be presented at the
            studio prior to tattooing. We strictly do not tattoo minors under any circumstances,
            even with parental or guardian consent. Failure to provide valid proof of age on
            session day may result in cancellation and deposit forfeiture.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            5. Client Photo &amp; Portfolio Consent
          </h2>
          <p className="mt-3">
            We respect your privacy. {BUSINESS_CONFIG.brandName} may ask permission to photograph
            your finished or healed tattoo for our portfolio ({' '}
            <Link to="/styles" className="text-[#EED084] underline underline-offset-4">
              /styles
            </Link>
            ), healed gallery, or social media channels. Publication of photos is optional and
            based on your consent — you may decline photography or request removal of a published
            tattoo photo at any time by contacting{' '}
            <a
              href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`}
              className="text-[#EED084] underline underline-offset-4"
            >
              {BUSINESS_CONFIG.contact.privacyEmail}
            </a>
            .
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            6. Health Disclosures &amp; Studio Safety Readiness
          </h2>
          <p className="mt-3">
            Before every tattoo session, clients must complete and sign the RainSmiles Ink Health
            &amp; Consent Disclosure Form — either digitally inside the Client Account Files Vault
            or printed, signed, and brought in person. You agree to honestly disclose any relevant
            medical conditions, allergies (including latex, pigments, adhesives, or soaps), skin
            conditions, blood-thinning medications, or pregnancy/breastfeeding status.
          </p>
          <p className="mt-2">
            Please arrive well-rested, hydrated, eaten, and sober. The studio reserves the right to
            decline or postpone any session if a client is intoxicated, under the influence of
            substances, or presents a skin condition or health risk preventing safe tattooing.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            7. Liability Limitations &amp; Healing Variation
          </h2>
          <p className="mt-3">
            Tattooing is a voluntary cosmetic procedure performed on living skin. While{' '}
            {BUSINESS_CONFIG.legalName} maintains Bloodborne Pathogens training, single-use needle
            cartridges, and strict studio hygiene protocols, individual skin chemistry, sun
            exposure, and aftercare compliance directly affect final appearance and healing.
            Aftercare guidance provided by the studio is general educational information only — not
            medical advice — and does not guarantee healing outcomes or prevent infection. To the
            fullest extent permitted by South African law, {BUSINESS_CONFIG.legalName} is not liable
            for complications resulting from undisclosed health conditions, failure to follow
            aftercare guidance, or normal skin variation during healing.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            8. Custom Artwork &amp; Intellectual Property
          </h2>
          <p className="mt-3">
            All original tattoo designs, concepts, and previews created by{' '}
            {BUSINESS_CONFIG.artistName} remain the intellectual property of{' '}
            {BUSINESS_CONFIG.legalName}. Design previews are shared strictly for session preparation
            and may not be copied, shared publicly as finished designs, or tattooed by another
            artist without written consent.
          </p>
        </section>

        {extraNote && (
          <section className="border-t border-[#D4A857]/20 pt-6">
            <h2 className="font-display text-xl font-semibold text-[#EED084]">
              9. Additional Studio Terms
            </h2>
            <p className="mt-3 whitespace-pre-line">{extraNote}</p>
          </section>
        )}
      </div>
    </article>
  );
}
