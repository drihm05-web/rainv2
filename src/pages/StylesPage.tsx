import { ArrowRight, Calendar, ShieldCheck } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { Link } from '../lib/router.tsx';
import { PortfolioShowcase } from '../components/PortfolioShowcase.tsx';

interface StylesPageProps {
  onOpenBooking: () => void;
}

export function StylesPage({ onOpenBooking }: StylesPageProps) {
  return (
    <article className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          PORTFOLIO &amp; TATTOO DISCIPLINES
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl lg:text-5xl">
          Tattoo Styles &amp; Portfolio
        </h1>
        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-[#C7B897] sm:text-base">
          Explore custom tattoo disciplines crafted privately by {BUSINESS_CONFIG.artistName} at{' '}
          {BUSINESS_CONFIG.legalName} in Riversands, Midrand. Every piece is developed from your
          story, placement, and references — never copied straight from generic flash sheets.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onOpenBooking}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084]"
          >
            <Calendar className="h-4 w-4" aria-hidden="true" />
            REQUEST CUSTOM CONSULTATION
          </button>
          <Link
            to="/contact"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
          >
            Studio Location &amp; Contact
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </header>

      {/* Dedicated Style Categories */}
      <section aria-labelledby="style-categories-heading" className="mt-14">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="style-categories-heading"
            className="font-display text-2xl font-semibold text-[#EED084]"
          >
            Signature Tattoo Styles
          </h2>
          <p className="text-xs uppercase tracking-[0.14em] text-[#C7B897]">
            Custom-Quoted · Strictly By Appointment
          </p>
        </div>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {BUSINESS_CONFIG.tattooStyles.map((style, idx) => (
            <section
              key={style.id}
              className="flex flex-col justify-between border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6"
            >
              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-mono text-xs text-[#D4A857]">0{idx + 1}</span>
                  <span className="font-mono text-[11px] text-[#C7B897]">
                    {style.sessionEstimate}
                  </span>
                </div>
                <h3 className="mt-2 font-display text-xl font-semibold text-[#F6EFE0]">
                  {style.name}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-[#C7B897]">{style.summary}</p>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#D4A857]/15 pt-4 text-xs">
                <p className="text-[#F6EFE0]/85">
                  <span className="text-[#D4A857]">Best for:</span> {style.bestFor}
                </p>
                <button
                  type="button"
                  onClick={onOpenBooking}
                  className="font-semibold tracking-[0.06em] text-[#EED084] underline-offset-4 hover:text-[#F6EFE0] hover:underline"
                >
                  Book Consultation →
                </button>
              </div>
            </section>
          ))}
        </div>
      </section>

      {/* Full Filterable Portfolio Showcase */}
      <section aria-labelledby="portfolio-gallery-heading" className="mt-16 border-t border-[#D4A857]/20 pt-12">
        <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
              ORIGINAL STUDIO GALLERY
            </p>
            <h2
              id="portfolio-gallery-heading"
              className="mt-2 font-display text-2xl font-semibold text-[#F6EFE0] sm:text-3xl"
            >
              Selected Works by {BUSINESS_CONFIG.brandName}
            </h2>
          </div>
          <p className="max-w-md text-xs leading-relaxed text-[#C7B897]">
            Click any piece to inspect placement, style notes, and story context in full view.
          </p>
        </div>

        <PortfolioShowcase onBookStyle={onOpenBooking} />

        {/* Explicit Ownership & Concept Labeling Statement */}
        <aside className="mt-8 flex items-start gap-3 border border-[#D4A857]/25 bg-[#070b16]/85 p-5 text-xs leading-relaxed text-[#C7B897]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#D4A857]" aria-hidden="true" />
          <p>
            <strong className="text-[#EED084]">Artwork Ownership &amp; Representation Notice:</strong>{' '}
            All portfolio work, custom designs, and brand assets presented on this page belong to{' '}
            {BUSINESS_CONFIG.legalName} ({BUSINESS_CONFIG.domain}) and may not be copied,
            redistributed, or tattooed by another studio without written consent. Where
            illustrative concept previews or digital mockups are shown to demonstrate style
            direction prior to a finished skin session, they are clearly labeled as concepts or
            mockups in their item description.
          </p>
        </aside>
      </section>

      {/* Consultation & Studio Expectations CTA */}
      <section className="mt-16 border border-[#D4A857]/30 bg-[#0B1F3D]/80 p-8 text-center sm:p-10">
        <h2 className="font-display text-2xl font-semibold text-[#EED084] sm:text-3xl">
          Ready to Plan Your Custom Piece?
        </h2>
        <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-[#C7B897]">
          No payment is due when you request a quote. Share your idea, placement, and reference
          images to receive a custom quotation from {BUSINESS_CONFIG.artistName}. Sessions are
          strictly by appointment for clients aged {BUSINESS_CONFIG.bookingPolicy.minimumAge}+ with
          valid photo ID.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-4">
          <button
            type="button"
            onClick={onOpenBooking}
            className="min-h-[44px] rounded-sm bg-[#D4A857] px-6 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084]"
          >
            REQUEST A QUOTE
          </button>
          <Link
            to="/aftercare"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
          >
            Aftercare &amp; Healing Guide
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
    </article>
  );
}
