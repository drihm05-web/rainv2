import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';

export function PrivacyPolicyPage() {
  const { cms } = useCms();
  const extraNote = cms.legalNotes.privacyAdditionalNote.trim();
  return (
    <article className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          LEGAL &amp; DATA PROTECTION (POPIA)
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl">
          Privacy Policy
        </h1>
        <p className="mt-3 text-xs text-[#C7B897]">
          Responsible Entity: {BUSINESS_CONFIG.legalName} · Last updated: December 2026
        </p>
      </header>

      <div className="mt-10 space-y-8 text-sm leading-[1.8] text-[#C7B897]">
        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            1. Responsible Party &amp; Information Officer
          </h2>
          <p className="mt-3">
            {BUSINESS_CONFIG.legalName} ({BUSINESS_CONFIG.domain}), situated at{' '}
            {BUSINESS_CONFIG.address.full}, is responsible for the lawful processing of personal
            information under South Africa’s Protection of Personal Information Act (POPIA) and
            respects comparable privacy standards for international visitors (including UK and EEA
            visitors).
          </p>
          <p className="mt-2">
            Information Officer ({BUSINESS_CONFIG.legalName}):{' '}
            <a
              href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`}
              className="text-[#EED084] underline underline-offset-4"
            >
              {BUSINESS_CONFIG.contact.privacyEmail}
            </a>{' '}
            · General bookings:{' '}
            <a
              href={`mailto:${BUSINESS_CONFIG.contact.email}`}
              className="text-[#EED084] underline underline-offset-4"
            >
              {BUSINESS_CONFIG.contact.email}
            </a>
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            2. Personal Data We Collect
          </h2>
          <p className="mt-3">
            When you enquire, book, or create a client account on {BUSINESS_CONFIG.domain}, we may
            collect:
          </p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <strong className="text-[#F6EFE0]">Identity &amp; contact details:</strong> First and
              last name, email address, phone or WhatsApp number, and date of birth (to confirm
              18+ eligibility for tattooing).
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Booking forms &amp; project notes:</strong>{' '}
              Preferred artist, appointment slot, tattoo placement, style preferences, story notes,
              and related health or consent disclosure information signed before a session.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Reference images:</strong> Photos, sketches, or
              inspiration files you voluntarily upload with your quote request.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Technical &amp; security metadata:</strong>{' '}
              Minimal request details (such as IP address, browser type, and timestamps) used to
              prevent abuse, keep bookings private, and record consent-form audit trails.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            3. Proof-of-Payment Uploads &amp; Communications
          </h2>
          <p className="mt-3">
            When you accept a quotation and pay via manual EFT, we process the proof-of-payment
            document (PDF, JPG, or PNG) you upload solely to verify your deposit or final balance
            and reconcile studio accounting. Proof-of-payment uploads, design references, and
            signed disclosure forms are stored in private, non-public storage inaccessible to
            anonymous users and opened only by authorized studio staff via short-lived signed
            links.
          </p>
          <p className="mt-2">
            If you communicate with {BUSINESS_CONFIG.brandName} via email or WhatsApp regarding a
            quote, design revision, rescheduling request, or aftercare question, those messages
            and any attachments you send are used solely to coordinate your appointment and
            provide studio support. WhatsApp communications are also subject to WhatsApp’s own
            privacy policy and terms.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            4. Cookies, Analytics &amp; Third-Party Services
          </h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <strong className="text-[#F6EFE0]">Essential cookies:</strong> HttpOnly, Secure,
              SameSite cookies used for client account sign-in, admin authentication, and booking
              security.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Preference storage:</strong> Minimal non-sensitive
              browser state remembering your cookie/consent banner selection.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Infrastructure &amp; third-party processors:</strong>{' '}
              Depending on deployment configuration, we use Cloudflare Pages/Workers (edge hosting,
              security, and performance caching), Supabase (database and private object storage),
              Resend (transactional booking and quote emails), and Google Maps / Places (studio
              location display and public listing details). Where data is processed outside South
              Africa, safeguards consistent with POPIA Section 72 apply.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Analytics:</strong> Any privacy-respecting site
              analytics or measurement tools are limited strictly to aggregate site performance and
              are not used to sell personal data.
            </li>
          </ul>
        </section>

        <section className="border border-[#D4A857]/30 bg-[#0B1F3D]/70 p-5">
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            5. Future Google AdSense Disclosure (Not Currently Active)
          </h2>
          <p className="mt-3 text-[#F6EFE0]/90">
            <strong>Google AdSense is NOT active on {BUSINESS_CONFIG.domain} yet.</strong> No live
            Google AdSense ad scripts, personalized ads, or advertising cookies are currently
            enabled on this website.
          </p>
          <p className="mt-2">
            If {BUSINESS_CONFIG.legalName} activates Google AdSense in the future after formal
            approval, third-party vendors (including Google) may then use cookies to serve ads
            based on prior visits to this site or other websites, subject to your consent choices.
            Google’s use of advertising cookies enables it and its partners to serve ads to users
            based on their visit to this site and/or other sites on the Internet. To understand how
            Google collects and uses information from partner sites, read{' '}
            <a
              href="https://www.google.com/policies/privacy/partners/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#EED084] underline underline-offset-4"
            >
              How Google uses data when you use our partners’ sites or apps
            </a>
            . Ads and advertising cookies will never be placed inside private booking tracking,
            client account, or admin pages. Once activated, you will be able to opt out of
            personalized ads via{' '}
            <a
              href="https://adssettings.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#EED084] underline underline-offset-4"
            >
              Google Ads Settings
            </a>{' '}
            or{' '}
            <a
              href="https://www.aboutads.info/choices/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#EED084] underline underline-offset-4"
            >
              www.aboutads.info/choices
            </a>
            .
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            6. Data Retention, Security &amp; Deletion Requests
          </h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <strong className="text-[#F6EFE0]">Booking &amp; financial records:</strong> Invoices,
              quotations, and proof-of-payment records are retained for up to five (5) years where
              required for South African tax and accounting compliance.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Reference photos &amp; enquiries:</strong>{' '}
              Unconfirmed, declined, or cancelled reference uploads are periodically reviewed and
              deleted once no longer needed for studio coordination.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Consent &amp; disclosure forms:</strong> Signed
              health and consent records are retained securely as required for studio liability and
              legal record-keeping.
            </li>
            <li>
              <strong className="text-[#F6EFE0]">Deletion requests:</strong> You may ask us to
              delete your personal information or close your client account at any time by emailing{' '}
              <a
                href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`}
                className="text-[#EED084] underline underline-offset-4"
              >
                {BUSINESS_CONFIG.contact.privacyEmail}
              </a>
              . We will remove data that we are not legally required to retain and confirm once
              completed.
            </li>
          </ul>
          <p className="mt-3">
            In the event of a confirmed security compromise involving personal information,{' '}
            {BUSINESS_CONFIG.legalName} will investigate promptly, contain access, and notify the
            Information Regulator of South Africa and affected individuals as required by POPIA.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            7. Your Rights Under POPIA &amp; Contacting the Information Officer
          </h2>
          <p className="mt-3">
            Under South Africa’s Protection of Personal Information Act (POPIA), you have the right
            to:
          </p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>Confirm whether we hold personal information about you and request access to it.</li>
            <li>Request correction, updating, or deletion of inaccurate or outdated records.</li>
            <li>Object to the processing of your personal information on reasonable grounds.</li>
            <li>
              Withdraw consent for optional processing (such as portfolio photo publication or
              future marketing communications). We do not send unsolicited marketing emails without
              explicit opt-in consent.
            </li>
            <li>Lodge a complaint with the Information Regulator of South Africa.</li>
          </ul>
          <p className="mt-3">
            To exercise any of these rights, please contact the Information Officer of{' '}
            {BUSINESS_CONFIG.legalName} at{' '}
            <a
              href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`}
              className="text-[#EED084] underline underline-offset-4"
            >
              {BUSINESS_CONFIG.contact.privacyEmail}
            </a>{' '}
            or visit our{' '}
            <Link to="/contact" className="text-[#EED084] underline underline-offset-4">
              Contact page
            </Link>
            .
          </p>
        </section>

        {extraNote && (
          <section className="border-t border-[#D4A857]/20 pt-6">
            <h2 className="font-display text-xl font-semibold text-[#EED084]">
              8. Additional Studio Privacy Notice
            </h2>
            <p className="mt-3 whitespace-pre-line">{extraNote}</p>
          </section>
        )}
      </div>
    </article>
  );
}
