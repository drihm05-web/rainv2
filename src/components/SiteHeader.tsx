import { useEffect, useState } from 'react';
import { Menu, User, X } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useClientAuth } from '../context/ClientAuthContext.tsx';
import { Link, useRouter } from '../lib/router.tsx';

interface SiteHeaderProps {
  onOpenBooking: () => void;
}

const NAV_LINKS = [
  { to: '/styles', label: 'Styles' },
  { to: '/about', label: 'About' },
  { to: '/aftercare', label: 'Aftercare' },
  { to: '/healing-timeline', label: 'Healing' },
  { to: '/faq', label: 'FAQ' },
  { to: '/contact', label: 'Contact' },
] as const;

export function SiteHeader({ onOpenBooking }: SiteHeaderProps) {
  const { pathname } = useRouter();
  const { client } = useClientAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-[#D4A857]/20 bg-[#06142B]/96 md:bg-[#06142B]/90 md:backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Brand Mark using original RainSmiles Ink logo */}
        <Link
          to="/"
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-[#EED084]"
        >
          <picture className="h-11 w-11 shrink-0">
            <source
              srcSet="/assets/rainsmiles-logo-44.webp 1x, /assets/rainsmiles-logo-88.webp 2x"
              type="image/webp"
            />
            <img
              src="/assets/rainsmiles-logo-88.png"
              alt={`${BUSINESS_CONFIG.brandName} logo`}
              width={44}
              height={44}
              className="h-11 w-11 object-contain"
            />
          </picture>
          <span className="font-display text-base font-semibold tracking-[0.14em] text-[#EED084] sm:text-lg">
            {BUSINESS_CONFIG.brandName.toUpperCase()}
          </span>
        </Link>

        {/* Zone 2: Concise single-line navigation links */}
        <nav aria-label="Primary Navigation" className="hidden items-center gap-5 lg:gap-7 md:flex">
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

        {/* Zone 3: Account + 1 Primary Action */}
        <div className="flex items-center gap-3 shrink-0">
          <Link
            to="/account"
            className={`hidden items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors sm:inline-flex ${
              pathname === '/account'
                ? 'text-[#EED084]'
                : 'text-[#C7B897] hover:text-[#F6EFE0]'
            }`}
          >
            <User className="h-3.5 w-3.5" aria-hidden="true" />
            {client ? `Account (${client.firstName})` : 'Account'}
          </Link>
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
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center border border-[#D4A857]/30 text-[#EED084] md:hidden"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {menuOpen && (
        <div className="max-h-[calc(100svh-4rem)] overflow-y-auto overscroll-contain border-t border-[#D4A857]/20 bg-[#0B1F3D] px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:hidden">
          <nav aria-label="Mobile Navigation" className="flex flex-col space-y-1">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-[44px] items-center py-2.5 text-sm font-medium text-[#F6EFE0] hover:text-[#EED084]"
              >
                {link.label}
              </Link>
            ))}
            <Link
              to="/account"
              onClick={() => setMenuOpen(false)}
              className="flex min-h-[44px] items-center py-2.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
            >
              {client ? `My Account (${client.firstName})` : 'Client Account'}
            </Link>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenBooking();
              }}
              className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-sm bg-[#D4A857] px-4 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B]"
            >
              BOOK SESSION
            </button>
          </nav>
        </div>
      )}
    </header>
  );
}
