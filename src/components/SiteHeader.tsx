import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { MonogramIcon } from './MonogramIcon.tsx';

interface SiteHeaderProps {
  onOpenBooking: () => void;
}

const NAV_LINKS = [
  { to: '/about', label: 'About' },
  { to: '/styles', label: 'Styles' },
  { to: '/aftercare', label: 'Aftercare' },
  { to: '/faq', label: 'FAQ' },
  { to: '/admin', label: 'Admin' },
] as const;

export function SiteHeader({ onOpenBooking }: SiteHeaderProps) {
  const { pathname } = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 border-b border-[#D4A857]/20 bg-[#06142B]/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Brand Mark */}
        <Link
          to="/"
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-[#EED084]"
        >
          <MonogramIcon className="h-7 w-7 shrink-0" />
          <span className="font-display text-base font-semibold tracking-[0.14em] text-[#EED084] sm:text-lg">
            {BUSINESS_CONFIG.brandName.toUpperCase()}
          </span>
        </Link>

        {/* Zone 2: 5 concise single-line nav links */}
        <nav aria-label="Primary Navigation" className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((link) => {
            const active =
              pathname === link.to || pathname.startsWith(`${link.to}/`);
            return (
              <Link
                key={link.to}
                to={link.to}
                className={`text-sm font-medium whitespace-nowrap shrink-0 transition-colors underline-offset-8 ${
                  active
                    ? 'text-[#EED084] underline decoration-[#D4A857]'
                    : 'text-[#C7B897] hover:text-[#F6EFE0] hover:underline hover:decoration-[#D4A857]/50'
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenBooking}
            className="hidden rounded-sm border border-[#D4A857] bg-[#0B1F3D]/80 px-4 py-2 text-xs font-semibold tracking-[0.1em] text-[#EED084] transition-colors hover:bg-[#D4A857] hover:text-[#06142B] sm:inline-flex whitespace-nowrap shrink-0"
          >
            BOOK SESSION
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            className="inline-flex h-10 w-10 items-center justify-center border border-[#D4A857]/30 text-[#EED084] md:hidden"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {menuOpen && (
        <div className="border-t border-[#D4A857]/20 bg-[#0B1F3D] px-4 py-4 md:hidden">
          <nav aria-label="Mobile Navigation" className="flex flex-col space-y-1">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                onClick={() => setMenuOpen(false)}
                className="block py-2.5 text-sm font-medium text-[#F6EFE0] hover:text-[#EED084]"
              >
                {link.label}
              </Link>
            ))}
            <Link
              to="/healing-timeline"
              onClick={() => setMenuOpen(false)}
              className="block py-2.5 text-sm font-medium text-[#F6EFE0] hover:text-[#EED084]"
            >
              Healing Timeline
            </Link>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenBooking();
              }}
              className="mt-3 w-full rounded-sm bg-[#D4A857] px-4 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B]"
            >
              BOOK SESSION
            </button>
          </nav>
        </div>
      )}
    </header>
  );
}
