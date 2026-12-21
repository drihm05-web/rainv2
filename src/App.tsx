import { Suspense, lazy, useEffect, useState } from 'react';
import { Calendar } from 'lucide-react';
import { BUSINESS_CONFIG } from './config/business.ts';
import { CmsProvider } from './context/CmsContext.tsx';
import { ClientAuthProvider } from './context/ClientAuthContext.tsx';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { fetchBusinessData } from './services/businessData.ts';
import type { GoogleBusinessProfileData } from './types/studio.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { SiteHeader } from './components/SiteHeader.tsx';
import { SiteFooter } from './components/SiteFooter.tsx';
import { TattooCursor } from './components/TattooCursor.tsx';
import { ConsentBanner } from './components/ConsentBanner.tsx';
import { BookingModal } from './components/BookingModal.tsx';
import { WhatsAppButton } from './components/WhatsAppButton.tsx';
import { HomePage } from './pages/HomePage.tsx';

// Code-split secondary & admin routes to keep mobile JS bundles lean
const AboutPage = lazy(() => import('./pages/AboutPage.tsx').then((m) => ({ default: m.AboutPage })));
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
  '/about': 'About RainSmiles Ink | Artist Story, Values & Partnerships',
  '/aftercare': 'Tattoo Aftercare Guide | RainSmiles Ink Midrand',
  '/healing-timeline': 'Tattoo Healing Timeline | Days 1 to 30+ Recovery',
  '/faq': 'Frequently Asked Questions | RainSmiles Ink',
  '/privacy-policy': 'Privacy Policy & POPIA Notice | RainSmiles Ink (Pty) Ltd',
  '/terms': 'Terms & Conditions | RainSmiles Ink (Pty) Ltd',
  '/track': 'Track Your Booking & Quote | RainSmiles Ink',
  '/account': 'Client Account | RainSmiles Ink',
  '/admin/login': 'Admin Sign In | RainSmiles Ink',
  '/admin': 'Studio Admin Portal | RainSmiles Ink',
};

function AppShell() {
  const { pathname, navigate } = useRouter();
  const [bookingOpen, setBookingOpen] = useState(false);
  const [profile, setProfile] = useState<GoogleBusinessProfileData | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);

  const isAdminRoute = pathname.startsWith('/admin');

  useEffect(() => {
    if (pathname === '/styles') {
      navigate('/', { replace: true });
      window.setTimeout(() => {
        document.getElementById('portfolio')?.scrollIntoView({ behavior: 'smooth' });
      }, 80);
      return;
    }
    document.title = ROUTE_TITLES[pathname] || BUSINESS_CONFIG.legalName;
  }, [pathname, navigate]);

  useEffect(() => {
    let active = true;
    fetchBusinessData()
      .then((data) => {
        if (active) setProfile(data);
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const openBooking = () => setBookingOpen(true);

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
      case '/aftercare':
        return <AftercarePage onOpenBooking={openBooking} />;
      case '/healing-timeline':
        return <HealingTimelinePage />;
      case '/styles':
        return null;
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
    <div className="flex min-h-screen flex-col bg-[#06142B] text-[#F6EFE0]">
      <TattooCursor />
      {!isAdminRoute && <SiteHeader onOpenBooking={openBooking} />}

      <main className="flex-1">
        <Suspense
          fallback={
            <div className="flex min-h-[50vh] items-center justify-center text-sm text-[#C7B897]">
              Loading…
            </div>
          }
        >
          {renderRoute()}
        </Suspense>
      </main>

      {!isAdminRoute && <SiteFooter mapsUrl={profile?.googleMapsUri} />}

      {/* Bottom-left floating WhatsApp trigger (public routes only) */}
      {!isAdminRoute && !bookingOpen && <WhatsAppButton />}

      {/* Bottom-right floating Request Quote trigger (public routes only) */}
      {!isAdminRoute && !bookingOpen && (
        <button
          type="button"
          onClick={openBooking}
          data-native-cursor="true"
          className="fixed bottom-5 right-5 z-30 inline-flex items-center gap-2 rounded-sm border border-[#EED084]/60 bg-[#D4A857] px-4 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#06142B] shadow-[0_12px_32px_rgba(0,0,0,0.5)] transition-colors hover:bg-[#EED084]"
        >
          <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
          REQUEST QUOTE
        </button>
      )}

      {/* Quotation Request & Track Overlay (no page navigation, zero AdSense inside) */}
      <BookingModal open={bookingOpen} onClose={() => setBookingOpen(false)} />

      {/* Non-blocking POPIA & Cookie Consent Banner */}
      {!isAdminRoute && <ConsentBanner />}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CmsProvider>
        <ClientAuthProvider>
          <RouterProvider>
            <AppShell />
          </RouterProvider>
        </ClientAuthProvider>
      </CmsProvider>
    </ErrorBoundary>
  );
}
