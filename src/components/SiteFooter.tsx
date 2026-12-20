import { BUSINESS_CONFIG } from '../config/business.ts';
import { Link } from '../lib/router.tsx';
import { MonogramIcon } from './MonogramIcon.tsx';

export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-[#D4A857]/20 bg-[#051024] text-[#C7B897]">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-12">
          {/* Studio Identity */}
          <div className="md:col-span-5">
            <Link to="/" className="inline-flex items-center gap-2.5">
              <MonogramIcon className="h-7 w-7" />
              <span className="font-display text-base font-semibold tracking-[0.14em] text-[#EED084]">
                {BUSINESS_CONFIG.legalName}
              </span>
            </Link>
            <p className="mt-4 max-w-md font-editorial text-xl italic text-[#F6EFE0]/90">
              “{BUSINESS_CONFIG.closingMotif}”
            </p>
            <p className="mt-4 text-sm leading-relaxed text-[#C7B897]">
              {BUSINESS_CONFIG.address.full}
            </p>
            <p className="mt-2 text-xs text-[#C7B897]/80">
              By appointment only · Deposit: {BUSINESS_CONFIG.bookingPolicy.depositLabel} · Ages {BUSINESS_CONFIG.bookingPolicy.minimumAge}+
            </p>
          </div>

          {/* Editorial Guides */}
          <div className="md:col-span-3">
            <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#EED084]">
              Studio &amp; Guides
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li><Link to="/about" className="hover:text-[#F6EFE0]">About RainSmiles</Link></li>
              <li><Link to="/styles" className="hover:text-[#F6EFE0]">Styles &amp; Specialties</Link></li>
              <li><Link to="/aftercare" className="hover:text-[#F6EFE0]">Aftercare Guide</Link></li>
              <li><Link to="/healing-timeline" className="hover:text-[#F6EFE0]">Healing Timeline</Link></li>
              <li><Link to="/faq" className="hover:text-[#F6EFE0]">FAQ</Link></li>
            </ul>
          </div>

          {/* Legal & Social */}
          <div className="md:col-span-4">
            <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#EED084]">
              Connect &amp; Policies
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <span className="text-[#F6EFE0]">Platforms:</span>{' '}
                {BUSINESS_CONFIG.platforms.map((p, idx) => (
                  <span key={p.name}>
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#C7B897] underline-offset-4 hover:text-[#EED084] hover:underline"
                    >
                      {p.name}
                    </a>
                    {idx < BUSINESS_CONFIG.platforms.length - 1 ? ' · ' : ''}
                  </span>
                ))}
              </li>
              <li><Link to="/privacy-policy" className="hover:text-[#F6EFE0]">Privacy Policy (POPIA)</Link></li>
              <li><Link to="/terms" className="hover:text-[#F6EFE0]">Terms &amp; Conditions</Link></li>
              <li><Link to="/admin/login" className="hover:text-[#F6EFE0]">Admin Portal</Link></li>
            </ul>
          </div>
        </div>

        <div className="gold-rule mt-12 h-px w-full" />

        <div className="mt-6 flex flex-col items-start justify-between gap-3 text-xs text-[#C7B897]/80 sm:flex-row sm:items-center">
          <p>© {year} {BUSINESS_CONFIG.legalName}. All rights reserved.</p>
          <p>{BUSINESS_CONFIG.primaryTagline}</p>
        </div>
      </div>
    </footer>
  );
}
