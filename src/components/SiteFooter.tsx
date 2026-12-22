import { useEffect, useRef, useState } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';
import { MonogramIcon } from './MonogramIcon.tsx';

export function SiteFooter({ mapsUrl }: { mapsUrl?: string }) {
  const { cms } = useCms();
  const year = new Date().getFullYear();
  const targetMapUrl = mapsUrl || BUSINESS_CONFIG.address.googleMapsSearchUrl;
  const embedMapUrl =
    'https://maps.google.com/maps?q=22+Century+Boulevard,+Riversands,+Midrand,+2191,+South+Africa&t=&z=14&ie=UTF8&iwloc=&output=embed';
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const [mountMap, setMountMap] = useState(false);

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mountMap) return;
    if (typeof IntersectionObserver === 'undefined') {
      setMountMap(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setMountMap(true);
          observer.disconnect();
        }
      },
      { rootMargin: '450px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [mountMap]);

  return (
    <footer className="border-t border-[#D4A857]/20 bg-[#051024] text-[#C7B897]">
      <div className="mx-auto max-w-7xl px-4 pt-14 pb-[calc(3.5rem+env(safe-area-inset-bottom,0px))] sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-12">
          {/* Studio Identity */}
          <div className="md:col-span-5">
            <Link to="/" className="inline-flex items-center gap-2.5">
              <MonogramIcon className="h-8 w-8" />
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
              By appointment only · Deposit: {cms.studioSettings.depositPercent}% of quoted amount · Ages {BUSINESS_CONFIG.bookingPolicy.minimumAge}+
            </p>
            {cms.studioSettings.businessRegNumber && (
              <p className="mt-1 font-mono text-[11px] text-[#C7B897]/75">
                Reg No: {cms.studioSettings.businessRegNumber}
              </p>
            )}
          </div>

          {/* Editorial Guides */}
          <div className="md:col-span-3">
            <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#EED084]">
              Studio &amp; Guides
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li><Link to="/styles" className="hover:text-[#F6EFE0]">Styles &amp; Portfolio</Link></li>
              <li><Link to="/about" className="hover:text-[#F6EFE0]">About RainSmiles</Link></li>
              <li><Link to="/contact" className="hover:text-[#F6EFE0]">Contact &amp; Location</Link></li>
              <li><Link to="/track" className="hover:text-[#F6EFE0]">Track Quote / Booking</Link></li>
              <li><Link to="/account" className="hover:text-[#F6EFE0]">Client Account</Link></li>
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

        {/* Clickable Google Map Location Block (mounts embed iframe lazily near viewport) */}
        <div ref={mapContainerRef} className="mt-10 overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D]/60">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D4A857]/15 px-4 py-2.5 text-xs">
            <span className="inline-flex items-center gap-2 text-[#F6EFE0]">
              <MapPin className="h-3.5 w-3.5 text-[#D4A857]" aria-hidden="true" />
              {BUSINESS_CONFIG.address.full}
            </span>
            <a
              href={targetMapUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[#EED084] hover:text-[#F6EFE0] whitespace-nowrap"
            >
              Open RainSmiles Ink on Google Maps
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
          <a
            href={targetMapUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open RainSmiles Ink (Pty) Ltd location on Google Maps"
            className="group relative block h-48 w-full overflow-hidden bg-[#06142B]"
          >
            {mountMap ? (
              <iframe
                title="RainSmiles Ink Studio Location Map"
                src={embedMapUrl}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                className="pointer-events-none h-full w-full border-0 opacity-85 grayscale-[25%] contrast-[1.05] transition-opacity group-hover:opacity-100"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-[#C7B897]/80">
                22 Century Boulevard, Riversands, Midrand · Click to open map
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#06142B]/50 via-transparent to-transparent" />
          </a>
        </div>

        <div className="gold-rule mt-10 h-px w-full" />

        <div className="mt-6 flex flex-col items-start justify-between gap-3 text-xs text-[#C7B897]/80 sm:flex-row sm:items-center">
          <p>© {year} {BUSINESS_CONFIG.legalName}. All rights reserved.</p>
          <p>{BUSINESS_CONFIG.primaryTagline}</p>
        </div>
      </div>
    </footer>
  );
}
