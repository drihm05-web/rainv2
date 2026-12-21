import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';

export function PrivacyPolicyPage() {
  const { cms } = useCms();
  const extraNote = cms.legalNotes.privacyAdditionalNote.trim();
  return (
    <article className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          LEGAL &amp; DATA PROTECTION (POPIA / UK &amp; EEA AWARENESS)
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
            {BUSINESS_CONFIG.legalName} ({BUSINESS_CONFIG.domain}), situated at {BUSINESS_CONFIG.address.full}, is responsible for the lawful processing of personal information under South Africa’s Protection of Personal Information Act (POPIA) and respects comparable standards for visitors from the UK and EEA under the GDPR.
          </p>
          <p className="mt-2">
            Information Officer contact:{' '}
            <a href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`} className="text-[#EED084] underline underline-offset-4">
              {BUSINESS_CONFIG.contact.privacyEmail}
            </a>
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            2. Information We Collect
          </h2>
          <p className="mt-3">
            When you submit a manual EFT booking request, we collect your name, email address, phone number, tattoo placement notes, concept notes, optional reference photo, and EFT proof of payment document. We also process essential session cookies for studio security and non-sensitive UI preference cookies.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            3. Google &amp; Third-Party Advertising Cookies
          </h2>
          <p className="mt-3">
            Third-party vendors, including Google, use cookies to serve ads based on a user’s prior visits to {BUSINESS_CONFIG.domain} or other websites. Google’s use of advertising cookies enables it and its partners to serve ads to users based on their visit to this site and/or other sites on the Internet.
          </p>
          <p className="mt-2">
            You may opt out of personalized advertising by visiting{' '}
            <a
              href="https://adssettings.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#EED084] underline underline-offset-4"
            >
              Google Ads Settings
            </a>{' '}
            or by managing preferences across third-party vendors at{' '}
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
            4. Cookie Categories &amp; Consent
          </h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li><strong className="text-[#F6EFE0]">Essential cookies:</strong> HttpOnly, Secure, SameSite session cookies supporting admin authentication and booking security.</li>
            <li><strong className="text-[#F6EFE0]">Preference storage:</strong> Minimal non-sensitive local UI state remembering whether you dismissed the consent banner.</li>
            <li><strong className="text-[#F6EFE0]">Advertising &amp; measurement cookies:</strong> Loaded strictly where permitted by your consent choice and never inside booking overlays or private admin workspaces.</li>
          </ul>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            5. Third-Party Processors &amp; Cross-Border Storage
          </h2>
          <p className="mt-3">
            Depending on deployment configuration, studio infrastructure relies on reputable processors such as Cloudflare Pages (edge hosting and caching), Supabase (Postgres database and private object storage), Resend (transactional booking and status emails), and Google Places API (public studio ratings and hours). Data may be processed outside South Africa subject to contractual safeguards consistent with POPIA Section 72.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            6. Client Accounts, Private Uploads &amp; Breach Procedures
          </h2>
          <p className="mt-3">
            Client account profiles (first name, last name, email, phone number, and date of birth), uploaded design references, proof-of-payment receipts, digital signatures, signed disclosure scans, and associated timestamp/IP/browser audit records are stored inside private, non-public storage inaccessible to anonymous users, and opened strictly by authenticated studio staff or the owning client via short-lived signed URLs. Financial verification records are retained up to five years as required for tax and accounting compliance, while unconfirmed or cancelled reference photos are periodically purged.
          </p>
          <p className="mt-2">
            In the event of a confirmed security compromise involving personal information, {BUSINESS_CONFIG.legalName} will investigate promptly, contain access, and notify the Information Regulator of South Africa and affected individuals as required by law.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            7. Your Rights &amp; Marketing Consent
          </h2>
          <p className="mt-3">
            We do not send unsolicited marketing emails without explicit opt-in consent. You may request access to, correction of, or deletion of your personal records (where retention laws permit) by emailing{' '}
            <a href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`} className="text-[#EED084] underline underline-offset-4">
              {BUSINESS_CONFIG.contact.privacyEmail}
            </a>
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
