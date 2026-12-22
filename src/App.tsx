import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { BUSINESS_CONFIG } from './config/business.ts';
import { CmsProvider } from './context/CmsContext.tsx';
import { ClientAuthProvider } from './context/ClientAuthContext.tsx';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { fetchBusinessData } from './services/businessData.ts';
import type { GoogleBusinessProfileData } from './types/studio.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { SiteHeader } from './components/SiteHeader.tsx';
import { ToastProvider } from './components/StatusToast.tsx';
import { HomePage } from './pages/HomePage.tsx';

// Code-split non-critical shell UI & modals so initial "/" load stays minimal
const SiteFooter = lazy(() =>
  import('./components/SiteFooter.tsx').then((m) => ({ default: m.SiteFooter }))
);
const ConsentBanner = lazy(() =>
  import('./components/ConsentBanner.tsx').then((m) => ({ default: m.ConsentBanner }))
);
const WhatsAppButton = lazy(() =>
  import('./components/WhatsAppButton.tsx').then((m) => ({ default: m.WhatsAppButton }))
);

// Code-split BookingModal (only downloaded when a user clicks Book / Request Quote)
const BookingModal = lazy(() =>
  import('./components/BookingModal.tsx').then((m) => ({ default: m.BookingModal }))
);

// Code-split secondary & admin routes to keep mobile JS bundles lean
const AboutPage = lazy(() => import('./pages/AboutPage.tsx').then((m) => ({ default: m.AboutPage })));
const StylesPage = lazy(() => import('./pages/StylesPage.tsx').then((m) => ({ default: m.StylesPage })));
const ContactPage = lazy(() => import('./pages/ContactPage.tsx').then((m) => ({ default: m.ContactPage })));
const AftercarePage = lazy(() => import('./pages/AftercarePage.tsx').then((m) => ({ default: m.AftercarePage })));
const HealingTimelinePage = lazy(() =>
  import('./pages/HealingTimelinePage.tsx').then((m) => ({ default: m.HealingTimelinePage }))
);
const FaqPage = lazy(() => import('./pages/FaqPage.tsx').then((m) => ({ default: m.FaqPage })));
const PrivacyPolicyPage = lazy(() =>
  import('./pages/PrivacyPolicyPage.tsx').then((m) => ({ default: m.PrivacyPolicyPage }))
);
const TermsPage = lazy(() => import('./pages/TermsPage.tsx').then((m) => ({ default: m.TermsPage })));
const AdminLoginPage = lazy(() =>
  import('./pages/AdminLoginPage.tsx').then((m) => ({ default: m.AdminLoginPage }))
);
const AdminPortalPage = lazy(() =>
  import('./pages/AdminPortalPage.tsx').then((m) => ({ default: m.AdminPortalPage }))
);
const TrackBookingPage = lazy(() =>
  import('./pages/TrackBookingPage.tsx').then((m) => ({ default: m.TrackBookingPage }))
);
const AccountPage = lazy(() =>
  import('./pages/AccountPage.tsx').then((m) => ({ default: m.AccountPage }))
);

const ROUTE_TITLES: Record<string, string> = {
  '/': 'RainSmiles Ink (Pty) Ltd | Custom Tattoo Studio, Midrand',
  '/styles': 'Tattoo Styles & Portfolio | RainSmiles Ink Midrand',
  '/about': 'About RainSmiles Ink | Artist Story, Values & Partnerships',
  '/aftercare': 'Tattoo Aftercare Guide | RainSmiles Ink Midrand',
  '/healing-timeline': 'Tattoo Healing Timeline | Days 1 to 30+ Recovery',
  '/faq': 'Frequently Asked Questions | RainSmiles Ink',
  '/contact': 'Contact RainSmiles Ink | Midrand Studio, Hours & Directions',
  '/privacy-policy': 'Privacy Policy & POPIA Notice | RainSmiles Ink (Pty) Ltd',
  '/terms': 'Terms & Conditions | RainSmiles Ink (Pty) Ltd',
  '/track': 'Track Your Booking & Quote | RainSmiles Ink',
  '/account': 'Client Account | RainSmiles Ink',
  '/admin/login': 'Admin Sign In | RainSmiles Ink',
  '/admin': 'Studio Admin Portal | RainSmiles Ink',
};

const NOINDEX_ROUTES = new Set(['/track', '/account', '/admin', '/admin/login']);

function AppShell() {
  const { pathname, navigate } = useRouter();
  const [bookingOpen, setBookingOpen] = useState(false);
  const [hasOpenedBooking, setHasOpenedBooking] = useState(false);
  const [profile, setProfile] = useState<GoogleBusinessProfileData | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [footerVisible, setFooterVisible] = useState(false);
  const footerSentinelRef = useRef<HTMLDivElement | null>(null);

  const isAdminRoute = pathname.startsWith('/admin');
  const isHealingRoute = pathname === '/healing-timeline';


  useEffect(() => {
    const el = footerSentinelRef.current;
    if (!el || isAdminRoute || typeof IntersectionObserver === 'undefined') {
      setFooterVisible(false);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setFooterVisible(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.05 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isAdminRoute, pathname]);

  useEffect(() => {
    document.title = ROUTE_TITLES[pathname] || BUSINESS_CONFIG.legalName;
    const robotsMeta = document.querySelector('meta[name="robots"]');
    if (robotsMeta) {
      const isPrivate =
        NOINDEX_ROUTES.has(pathname) || pathname.startsWith('/admin/') || pathname.startsWith('/track/');
      const isKnownPublic =
        pathname in ROUTE_TITLES && !isPrivate;
      robotsMeta.setAttribute(
        'content',
        isPrivate ? 'noindex, nofollow' : isKnownPublic ? 'index, follow' : 'noindex, follow'
      );
    }
    const canonicalLink = document.querySelector('link[rel="canonical"]');
    if (canonicalLink) {
      const canonicalPath =
        pathname === '/'
          ? '/'
          : pathname in ROUTE_TITLES
          ? pathname
          : '/';
      canonicalLink.setAttribute('href', `${BUSINESS_CONFIG.canonicalUrl}${canonicalPath}`);
    }
  }, [pathname]);

  useEffect(() => {
    let active = true;
    let cancelIdle: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const runFetch = () => {
      fetchBusinessData()
        .then((data) => {
          if (active) setProfile(data);
        })
        .finally(() => {
          if (active) setProfileLoading(false);
        });
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const handle = (window as unknown as { requestIdleCallback: (cb: () => void, opts: { timeout: number }) => number })
        .requestIdleCallback(runFetch, { timeout: 2500 });
      cancelIdle = () => {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(handle);
      };
    } else {
      timer = setTimeout(runFetch, 1200);
    }

    return () => {
      active = false;
      if (cancelIdle) cancelIdle();
      if (timer !== null) clearTimeout(timer);
    };
  }, []);

  const openBooking = () => {
    setHasOpenedBooking(true);
    setBookingOpen(true);
  };

  const renderRoute = () => {
    switch (pathname) {
      case '/':
        return (
          <HomePage
            profile={profile}
            profileLoading={profileLoading}
            onOpenBooking={openBooking}
          />
        );
      case '/about':
        return <AboutPage onOpenBooking={openBooking} />;
      case '/styles':
        return <StylesPage onOpenBooking={openBooking} />;
      case '/aftercare':
        return <AftercarePage onOpenBooking={openBooking} />;
      case '/healing-timeline':
        return <HealingTimelinePage onOpenBooking={openBooking} />;
      case '/contact':
        return (
          <ContactPage
            onOpenBooking={openBooking}
            mapsUrl={profile?.googleMapsUri}
            phoneNumber={profile?.nationalPhoneNumber}
          />
        );
      case '/faq':
        return <FaqPage onOpenBooking={openBooking} />;
      case '/privacy-policy':
        return <PrivacyPolicyPage />;
      case '/terms':
        return <TermsPage />;
      case '/track':
        return <TrackBookingPage />;
      case '/account':
        return <AccountPage onOpenBooking={openBooking} />;
      case '/admin/login':
        return <AdminLoginPage />;
      case '/admin':
        return <AdminPortalPage />;
      default:
        return (
          <div className="mx-auto max-w-2xl px-6 py-24 text-center">
            <h1 className="font-display text-3xl font-semibold text-[#EED084]">Page Not Found</h1>
            <p className="mt-3 text-sm text-[#C7B897]">
              The page you requested does not exist on {BUSINESS_CONFIG.domain}.
            </p>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="mt-6 rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] hover:bg-[#EED084]"
            >
              Return Home
            </button>
          </div>
        );
    }
  };

  return (
    <div className="flex min-h-[100svh] flex-col bg-[#06142B] text-[#F6EFE0]">
      {!isAdminRoute && <SiteHeader onOpenBooking={openBooking} />}

      <main className={`flex-1 ${isHealingRoute ? 'pb-4' : 'pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] sm:pb-20'}`}>
        <Suspense
          fallback={
            <div className="flex min-h-[50svh] items-center justify-center text-sm text-[#C7B897]">
              Loading…
            </div>
          }
        >
          {renderRoute()}
        </Suspense>
      </main>

      {!isAdminRoute && (
        <div ref={footerSentinelRef}>
          <Suspense fallback={null}>
            <SiteFooter mapsUrl={profile?.googleMapsUri} />
          </Suspense>
        </div>
      )}

      {/* Bottom-right stacked WhatsApp + Request Quote controls (safe-area aware, hides over footer) */}
      {!isAdminRoute && !isHealingRoute && !bookingOpen && (
        <div
          aria-hidden={footerVisible || undefined}
          className={`fab-safe-bottom fixed right-4 z-30 flex flex-col items-end gap-2.5 transition-all duration-200 sm:right-5 sm:gap-3 ${
            footerVisible ? 'pointer-events-none translate-y-3 opacity-0' : 'opacity-100'
          }`}
        >
          <Suspense fallback={null}>
            <WhatsAppButton footerVisible={footerVisible} stacked />
          </Suspense>
          <button
            type="button"
            onClick={openBooking}
            aria-hidden={footerVisible || undefined}
            tabIndex={footerVisible ? -1 : undefined}
            data-native-cursor="true"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-[#EED084]/60 bg-[#D4A857] px-4 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] shadow-[0_12px_32px_rgba(0,0,0,0.5)] transition-colors duration-200 hover:bg-[#EED084] active:scale-[0.98]"
          >
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            REQUEST QUOTE
          </button>
        </div>
      )}

      {/* Lazily loaded Quotation Request Overlay (zero bytes on initial page paint) */}
      {hasOpenedBooking && (
        <Suspense fallback={null}>
          <BookingModal open={bookingOpen} onClose={() => setBookingOpen(false)} />
        </Suspense>
      )}

      {/* Non-blocking POPIA & Cookie Consent Banner (hides while footer is in view) */}
      {!isAdminRoute && (
        <Suspense fallback={null}>
          <ConsentBanner footerVisible={footerVisible} />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CmsProvider>
        <ClientAuthProvider>
          <ToastProvider>
            <RouterProvider>
              <AppShell />
            </RouterProvider>
          </ToastProvider>
        </ClientAuthProvider>
      </CmsProvider>
    </ErrorBoundary>
  );
}
