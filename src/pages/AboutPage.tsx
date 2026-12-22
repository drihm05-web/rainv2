import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { BUSINESS_CONFIG, resolveFastImageSrc } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';
import type { CmsContent } from '../types/cms.ts';
import { AdSlot } from '../components/AdSlot.tsx';

export function AboutPreviewContent({
  about,
  onOpenBooking,
  previewMode = false,
}: {
  about: CmsContent['about'];
  onOpenBooking?: () => void;
  previewMode?: boolean;
}) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [artistImgFailed, setArtistImgFailed] = useState(false);
  const heroBgResolved = resolveFastImageSrc(about.heroBackgroundUrl);
  const artistImgResolved = resolveFastImageSrc(about.artistImageUrl);
  useEffect(() => {
    setHeroImgFailed(false);
  }, [heroBgResolved]);
  useEffect(() => {
    setArtistImgFailed(false);
  }, [artistImgResolved]);

  return (
    <article className={previewMode ? 'bg-[#06142B] text-[#F6EFE0]' : ''}>
      {/* Matching Hero Framing with Editable Background + Artist Portrait */}
      <section className="relative overflow-hidden border-b border-[#D4A857]/25 bg-[#06142B]">
        <div className="absolute inset-0">
          {(() => {
            const heroBg = heroBgResolved;
            if (!heroBg || heroImgFailed) return null;
            if (about.heroMediaType === 'video') {
              return (
                <video
                  key={heroBg}
                  poster={resolveFastImageSrc(about.heroPosterUrl) || undefined}
                  autoPlay
                  loop
                  muted
                  playsInline
                  preload="metadata"
                  className="h-full w-full object-cover object-[50%_28%] opacity-55"
                >
                  <source src={heroBg} />
                </video>
              );
            }
            return (
              <picture className="block h-full w-full">
                {heroBg.toLowerCase().endsWith('.webp') && (
                  <source srcSet={heroBg} type="image/webp" />
                )}
                <img
                  src={heroBg}
                  alt="RainSmiles Ink studio background"
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="h-full w-full object-cover object-[50%_28%] opacity-55"
                />
              </picture>
            );
          })()}
          <div aria-hidden="true" className="hero-scrim-layered absolute inset-0" />
          <div aria-hidden="true" className="hero-warm-rim absolute inset-0" />
        </div>

        <div
          className={`relative mx-auto grid max-w-6xl items-center gap-8 px-4 sm:px-6 lg:px-8 ${
            previewMode
              ? 'py-8 md:grid-cols-12'
              : 'min-h-[560px] pt-14 pb-28 md:grid-cols-12 md:py-16 lg:py-20'
          }`}
        >
          <div className="md:col-span-7">
            <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
              ARTIST PROFILE &amp; BRAND STORY
            </p>
            <h1
              className={`mt-2 font-display font-bold tracking-[0.04em] text-[#F6EFE0] drop-shadow-[0_2px_14px_rgba(6,20,43,0.85)] ${
                previewMode ? 'text-2xl' : 'text-3xl sm:text-4xl lg:text-5xl'
              }`}
            >
              About {BUSINESS_CONFIG.brandName}
            </h1>
            <p className="mt-3 font-editorial text-xl italic text-[#EED084]">
              {BUSINESS_CONFIG.primaryTagline}
            </p>
            {about.introSubtitle && (
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#F6EFE0]/85">
                {about.introSubtitle}
              </p>
            )}
          </div>

          {/* Editorial Artist Portrait Frame with Æ Monogram Styling */}
          <div className="md:col-span-5 md:flex md:justify-end">
            <figure className="relative w-full max-w-[290px] overflow-hidden border border-[#D4A857]/45 bg-[#0B1F3D] shadow-2xl">
              <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#06142B]">
                {artistImgResolved && !artistImgFailed ? (
                  <img
                    src={artistImgResolved}
                    alt={about.artistImageAlt}
                    width={580}
                    height={725}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setArtistImgFailed(true)}
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center font-editorial text-5xl italic text-[#EED084]/45">
                    Æ
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#06142B]/90 via-transparent to-transparent" />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-2 font-editorial text-3xl font-medium italic tracking-wider text-[#EED084]/80 drop-shadow-[0_2px_8px_rgba(0,0,0,0.75)]"
                >
                  Æ
                </span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2.5 border border-[#D4A857]/30"
                />
              </div>
              <figcaption className="border-t border-[#D4A857]/25 px-4 py-3 text-center">
                <p className="font-display text-sm font-semibold tracking-[0.08em] text-[#EED084]">
                  {BUSINESS_CONFIG.artistName}
                </p>
                {about.artistTitle && (
                  <p className="mt-0.5 text-[11px] text-[#C7B897]">{about.artistTitle}</p>
                )}
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      <div
        className={`mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 ${
          previewMode ? 'space-y-8 py-8 text-xs' : 'space-y-14 py-14 text-[15px] lg:py-20'
        } leading-[1.8] text-[#F6EFE0]/90`}
      >
        {/* Editable Narrative Chapters */}
        {about.chapters.map((chapter) => (
          <section key={chapter.id} className="border-b border-[#D4A857]/15 pb-8 last:border-b-0">
            <h2
              className={`font-display font-semibold text-[#EED084] ${
                previewMode ? 'text-base' : 'text-2xl'
              }`}
            >
              {chapter.heading}
            </h2>
            {chapter.paragraphs.map((p, idx) => (
              <p key={idx} className="mt-3.5">
                {p}
              </p>
            ))}
          </section>
        ))}

        {!previewMode && <AdSlot placement="about" slotName="about-mid-editorial" format="horizontal" />}

        {/* Certifications (Canonical Evidence-Based Only) */}
        <section id="certifications" className="border-t border-[#D4A857]/20 pt-10">
          <h2
            className={`font-display font-semibold text-[#EED084] ${
              previewMode ? 'text-base' : 'text-2xl'
            }`}
          >
            3. Building RainSmiles Ink and Certifications
          </h2>
          <p className="mt-3 text-[#C7B897]">
            Operating formally as {BUSINESS_CONFIG.legalName}, the studio pairs emotional artistry with evidence-based safety habits and calm, well-prepared working stations.
          </p>
          <dl className="mt-6 grid gap-5 sm:grid-cols-3">
            {BUSINESS_CONFIG.certifications.map((cert) => (
              <div
                key={cert.title}
                className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5"
              >
                <dt className="font-display text-sm font-semibold text-[#EED084]">
                  {cert.title}
                </dt>
                <dd className="mt-2 text-xs leading-relaxed text-[#C7B897]">
                  {cert.summary}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Values */}
        <section className="border-t border-[#D4A857]/20 pt-10">
          <h2
            className={`font-display font-semibold text-[#EED084] ${
              previewMode ? 'text-base' : 'text-2xl'
            }`}
          >
            Brand Values
          </h2>
          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            {BUSINESS_CONFIG.values.map((value, idx) => (
              <div key={value.title} className="border-t border-[#D4A857]/20 pt-4">
                <p className="font-mono text-xs text-[#D4A857]">0{idx + 1}</p>
                <h3 className="mt-1 font-display text-lg font-semibold text-[#F6EFE0]">
                  {value.title}
                </h3>
                <p className="mt-1.5 text-sm text-[#C7B897]">{value.description}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Partnerships (Explicitly Actively Seeking) */}
        <section id="partnerships" className="border-t border-[#D4A857]/20 pt-10">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              className={`font-display font-semibold text-[#EED084] ${
                previewMode ? 'text-base' : 'text-2xl'
              }`}
            >
              5. Partnership and Sponsorship Opportunities
            </h2>
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-[#C7B897]">
              Actively Seeking Partnerships
            </span>
          </div>
          {about.partnershipsDisclaimer && (
            <p className="mt-4 text-sm leading-relaxed text-[#C7B897]">
              {about.partnershipsDisclaimer}
            </p>
          )}
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {BUSINESS_CONFIG.partnershipTargets.map((target) => (
              <li
                key={target.name}
                className="border border-[#D4A857]/20 bg-[#0B1F3D]/60 p-4"
              >
                <h3 className="font-display text-base font-semibold text-[#F6EFE0]">
                  {target.name}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[#C7B897]">
                  {target.focus}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-5 border border-[#D4A857]/25 bg-[#070b16]/80 px-4 py-3 text-xs leading-relaxed text-[#EED084]">
            These brands are partnership targets and are not current sponsors, endorsers, or
            affiliates of RainSmiles Ink unless expressly stated.
          </p>
        </section>

        {!previewMode && (
          <section className="border-t border-[#D4A857]/25 pt-10 text-center">
            <p className="font-editorial text-2xl italic text-[#EED084] sm:text-3xl">
              “{BUSINESS_CONFIG.closingMotif}”
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-4">
              {onOpenBooking && (
                <button
                  type="button"
                  onClick={onOpenBooking}
                  className="rounded-sm bg-[#D4A857] px-6 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084]"
                >
                  BOOK A STORY-DRIVEN SESSION
                </button>
              )}
              <Link
                to="/#portfolio"
                className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
              >
                Explore Portfolio
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </section>
        )}
      </div>
    </article>
  );
}

export function AboutPage({ onOpenBooking }: { onOpenBooking: () => void }) {
  const { cms } = useCms();
  return <AboutPreviewContent about={cms.about} onOpenBooking={onOpenBooking} />;
}
