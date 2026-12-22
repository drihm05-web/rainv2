import { Suspense, lazy, useEffect, useState } from 'react';
import { ArrowRight, CalendarCheck, ShieldCheck, Star } from 'lucide-react';
import { BUSINESS_CONFIG, STUDIO_ASSETS, resolveFastImageSrc } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import type { GoogleBusinessProfileData } from '../types/studio.ts';
import { Link } from '../lib/router.tsx';
import { GoogleRatingStrip } from '../components/GoogleRatingStrip.tsx';
import { HeroLogoTattooIntro } from '../components/HeroLogoTattooIntro.tsx';

const PortfolioShowcase = lazy(() =>
  import('../components/PortfolioShowcase.tsx').then((m) => ({ default: m.PortfolioShowcase }))
);
const AdSlot = lazy(() =>
  import('../components/AdSlot.tsx').then((m) => ({ default: m.AdSlot }))
);

interface HomePageProps {
  profile: GoogleBusinessProfileData | null;
  profileLoading: boolean;
  onOpenBooking: () => void;
}

const ORDERED_DAYS: Array<{ dayIdx: number; label: string }> = [
  { dayIdx: 1, label: 'Monday' },
  { dayIdx: 2, label: 'Tuesday' },
  { dayIdx: 3, label: 'Wednesday' },
  { dayIdx: 4, label: 'Thursday' },
  { dayIdx: 5, label: 'Friday' },
  { dayIdx: 6, label: 'Saturday' },
  { dayIdx: 0, label: 'Sunday' },
];

export function HomePage({ profile, profileLoading, onOpenBooking }: HomePageProps) {
  const { cms } = useCms();
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const heroResolved = resolveFastImageSrc(cms.home.heroBackgroundUrl);
  useEffect(() => {
    setHeroImgFailed(false);
  }, [heroResolved]);
  const hasLiveReviews = Boolean(profile && profile.reviews.length > 0);
  const mapsUrl = profile?.googleMapsUri || BUSINESS_CONFIG.address.googleMapsSearchUrl;
  const slotsSummary =
    cms.scheduling.slotTimes.length > 0
      ? `By appointment (${cms.scheduling.slotTimes.join(' · ')})`
      : 'Closed (no slots)';

  return (
    <div>
      {/* FULL-BLEED STUDIO HERO (admin-editable background, responsive framing & layered scrim) */}
      <section className="relative overflow-hidden border-b border-[#D4A857]/20 bg-[#06142B]">
        <div className="absolute inset-0">
          {(() => {
            const heroUrl = resolveFastImageSrc(cms.home.heroBackgroundUrl);
            if (!heroUrl || heroImgFailed) return null;
            if (cms.home.heroMediaType === 'video') {
              return (
                <video
                  key={heroUrl}
                  poster={resolveFastImageSrc(cms.home.heroPosterUrl) || undefined}
                  autoPlay
                  loop
                  muted
                  playsInline
                  preload="metadata"
                  className="h-full w-full object-cover object-[70%_25%] opacity-100 sm:object-[68%_28%] lg:object-[78%_30%]"
                >
                  <source src={heroUrl} />
                </video>
              );
            }
            const isDefaultHero = heroUrl === STUDIO_ASSETS.heroSession;
            return (
              <picture className="block h-full w-full">
                {isDefaultHero ? (
                  <source
                    srcSet={`${STUDIO_ASSETS.heroSessionMobile} 768w, ${STUDIO_ASSETS.heroSession} 1376w`}
                    sizes="100vw"
                    type="image/webp"
                  />
                ) : (
                  heroUrl.toLowerCase().endsWith('.webp') && (
                    <source srcSet={heroUrl} type="image/webp" />
                  )
                )}
                <img
                  src={heroUrl}
                  alt="RainSmiles tattooing a custom piece inside the private studio in Midrand"
                  width={1376}
                  height={768}
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="h-full w-full object-cover object-[70%_22%] opacity-100 sm:object-[68%_24%] lg:object-[78%_28%]"
                />
              </picture>
            );
          })()}
          <div aria-hidden="true" className="hero-scrim-layered absolute inset-0" />
          <div aria-hidden="true" className="hero-warm-rim absolute inset-0" />
        </div>

        <div className="relative mx-auto flex min-h-[clamp(540px,80svh,760px)] max-w-7xl flex-col justify-center px-4 py-14 sm:min-h-[clamp(560px,80svh,760px)] sm:px-6 sm:py-16 lg:min-h-[clamp(560px,78svh,760px)] lg:px-8 lg:py-20">
          <div className="max-w-xl">
            <HeroLogoTattooIntro />

            <h1 className="animate-brush-reveal font-display text-3xl font-bold tracking-[0.06em] text-[#EED084] drop-shadow-[0_2px_18px_rgba(6,20,43,0.85)] sm:text-5xl lg:text-[3.5rem] lg:leading-[1.08]">
              <span className="gold-text-gradient">{BUSINESS_CONFIG.brandName.toUpperCase()}</span>
            </h1>

            <div className="mt-3 flex items-center gap-3">
              <span className="h-px w-8 bg-[#D4A857]/70 sm:w-10" aria-hidden="true" />
              <p className="font-display text-xs font-medium tracking-[0.22em] text-[#EED084] sm:text-sm sm:tracking-[0.26em]">
                {BUSINESS_CONFIG.primaryTagline}
              </p>
              <span className="h-px w-8 bg-[#D4A857]/70 sm:w-10" aria-hidden="true" />
            </div>

            {cms.home.heroSubtitle && (
              <p className="mt-5 max-w-lg text-sm leading-relaxed text-[#F6EFE0]/95 drop-shadow-[0_1px_10px_rgba(6,20,43,0.8)] sm:text-base">
                {cms.home.heroSubtitle}
              </p>
            )}

            <div className="mt-8 flex flex-wrap items-center gap-3 sm:gap-4">
              <button
                type="button"
                onClick={onOpenBooking}
                className="inline-flex min-h-[44px] items-center justify-center rounded-sm bg-[#D4A857] px-6 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] shadow-[0_8px_24px_rgba(0,0,0,0.4)] transition-colors hover:bg-[#EED084] whitespace-nowrap shrink-0"
              >
                REQUEST A QUOTE &amp; BOOK
              </button>
              <Link
                to="/track"
                className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#D4A857]/60 bg-[#06142B]/80 px-6 py-3 text-xs font-semibold tracking-[0.08em] text-[#F6EFE0] transition-colors hover:border-[#EED084] hover:text-[#EED084] md:bg-[#06142B]/70 md:backdrop-blur-sm whitespace-nowrap shrink-0"
              >
                TRACK QUOTE
              </Link>
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center text-xs font-semibold tracking-[0.06em] text-[#EED084] underline-offset-4 hover:underline whitespace-nowrap shrink-0"
              >
                View on Google
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* MAIN EDITORIAL FLOW */}
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <GoogleRatingStrip profile={profile} loading={profileLoading} />

        {/* Selected Works / Portfolio Showcase */}
        <section id="portfolio" className="mt-14 scroll-mt-24">
          <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
                SELECTED WORKS
              </p>
              <h2 className="mt-2 font-display text-2xl font-semibold text-[#F6EFE0] sm:text-3xl">
                Custom Artistry &amp; Portfolio
              </h2>
            </div>
            <p className="max-w-md text-xs leading-relaxed text-[#C7B897]">
              Multifunctional custom tattoo artistry shaped directly around your references and personal story.
            </p>
          </div>

          <Suspense
            fallback={
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-[320px] sm:h-[340px] w-full border border-[#D4A857]/15 bg-[#0B1F3D]/60" />
                ))}
              </div>
            }
          >
            <PortfolioShowcase onBookStyle={onOpenBooking} />
          </Suspense>
        </section>

        {/* Conditional AdSense Slot — renders NOTHING (and skips chunk download) if disabled */}
        {cms.ads.enabled && (
          <Suspense fallback={null}>
            <AdSlot placement="home" slotName="home-mid-editorial" format="horizontal" />
          </Suspense>
        )}

        {/* Aftercare / Hygiene / Brand Story / EFT Deposit Teasers */}
        <section className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-4">
          <Link
            to="/aftercare"
            className="group flex flex-col justify-between border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6 transition-colors hover:border-[#EED084]/60"
          >
            <div>
              <p className="text-[11px] font-medium tracking-[0.16em] text-[#D4A857]">
                AFTERCARE GUIDE
              </p>
              <h3 className="mt-2 min-h-[3.25rem] font-display text-lg font-semibold text-[#F6EFE0]">
                Day 1–14 Healing Protocol
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">
                Clear, calm care instructions plus healed tattoo photos from the studio.
              </p>
            </div>
            <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#EED084] transition-transform group-hover:translate-x-0.5">
              Read Guide <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </Link>

          <Link
            to="/about#certifications"
            className="group flex flex-col justify-between border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6 transition-colors hover:border-[#EED084]/60"
          >
            <div>
              <p className="text-[11px] font-medium tracking-[0.16em] text-[#D4A857]">
                HYGIENE &amp; TRAINING
              </p>
              <h3 className="mt-2 min-h-[3.25rem] font-display text-lg font-semibold text-[#F6EFE0]">
                Single-Use &amp; Certified Practice
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">
                Bloodborne Pathogens Certification, First Aid Training, and sealed single-use needle cartridges.
              </p>
            </div>
            <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#EED084] transition-transform group-hover:translate-x-0.5">
              View Standards <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </Link>

          <Link
            to="/about"
            className="group flex flex-col justify-between border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6 transition-colors hover:border-[#EED084]/60"
          >
            <div>
              <p className="text-[11px] font-medium tracking-[0.16em] text-[#D4A857]">
                STUDIO PHILOSOPHY
              </p>
              <h3 className="mt-2 min-h-[3.25rem] font-display text-lg font-semibold text-[#F6EFE0]">
                Smiles Forged in Pain
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">
                From Cape Town roots to Riversands, Midrand — honoring Mila Brown’s dream through ink.
              </p>
            </div>
            <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#EED084] transition-transform group-hover:translate-x-0.5">
              Our Story <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </Link>

          <div className="flex flex-col justify-between border border-[#D4A857]/35 bg-[#0B1F3D] p-6">
            <div>
              <div className="flex items-center gap-2 text-[#D4A857]">
                <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                <p className="text-[11px] font-medium tracking-[0.16em]">
                  QUOTED DEPOSIT (EFT)
                </p>
              </div>
              <h3 className="mt-2 min-h-[3.25rem] font-display text-lg font-semibold text-[#F6EFE0]">
                {cms.studioSettings.depositPercent}% of Quoted Amount
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">
                No payment upfront. Once you accept your quote, pay the {cms.studioSettings.depositPercent}% deposit with reference{' '}
                <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenBooking}
              className="mt-5 w-full rounded-sm border border-[#D4A857]/60 px-3 py-2 text-xs font-semibold text-[#EED084] transition-colors hover:bg-[#D4A857] hover:text-[#06142B]"
            >
              Request Quote
            </button>
          </div>
        </section>

        {/* Live Verified Google Reviews */}
        {hasLiveReviews && profile && (
          <section className="mt-16 border-t border-[#D4A857]/20 pt-12">
            <div className="mb-8 flex items-end justify-between">
              <div>
                <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
                  CLIENT VOICES
                </p>
                <h2 className="mt-2 font-display text-2xl font-semibold text-[#F6EFE0]">
                  Google Reviews
                </h2>
              </div>
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-[#EED084] hover:underline"
              >
                {profile.attribution}
              </a>
            </div>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {profile.reviews.slice(0, 3).map((review, i) => (
                <article
                  key={`${review.authorName}-${i}`}
                  className="border border-[#D4A857]/20 bg-[#0B1F3D]/70 p-6"
                >
                  <div className="flex items-center gap-1 text-[#D4A857]" aria-label={`${review.rating} out of 5 stars`}>
                    {Array.from({ length: Math.round(review.rating) }).map((_, s) => (
                      <Star key={s} className="h-3.5 w-3.5 fill-[#D4A857]" aria-hidden="true" />
                    ))}
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-[#F6EFE0]/90">{review.text}</p>
                  <p className="mt-4 text-xs text-[#C7B897]">
                    {review.authorName} · {review.relativeTimeDescription}
                  </p>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Studio Hours & Safety Trust Row */}
        <section className="mt-16 grid gap-10 border-t border-[#D4A857]/20 pt-12 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <div className="flex items-center gap-2 text-[#D4A857]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <p className="text-xs font-medium tracking-[0.16em]">HYGIENE &amp; CERTIFICATIONS</p>
            </div>
            <h2 className="mt-2 font-display text-2xl font-semibold text-[#F6EFE0]">
              Calm, Prepared Studio Care
            </h2>
            <dl className="mt-6 divide-y divide-[#D4A857]/15">
              {BUSINESS_CONFIG.certifications.map((cert) => (
                <div key={cert.title} className="py-4">
                  <dt className="text-sm font-semibold text-[#EED084]">{cert.title}</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-[#C7B897]">{cert.summary}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6 lg:col-span-5">
            <h2 className="font-display text-xl font-semibold text-[#F6EFE0]">Studio Hours</h2>
            <p className="mt-1 text-xs text-[#C7B897]">{BUSINESS_CONFIG.address.full}</p>
            <dl className="mt-5 divide-y divide-[#D4A857]/15 text-sm">
              {ORDERED_DAYS.map((row) => {
                const isOpen = cms.scheduling.availableDays.includes(row.dayIdx);
                return (
                  <div key={row.dayIdx} className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-[#C7B897]">{row.label}</dt>
                    <dd className="font-mono text-xs tabular-nums text-right text-[#F6EFE0]">
                      {isOpen ? slotsSummary : 'Closed'}
                    </dd>
                  </div>
                );
              })}
            </dl>
            <Link
              to="/healing-timeline"
              className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[#EED084] hover:text-[#F6EFE0]"
            >
              Read our Day 1–30 Healing Timeline
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
