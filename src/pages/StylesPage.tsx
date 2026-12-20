import { BUSINESS_CONFIG } from '../config/business.ts';
import { PortfolioShowcase } from '../components/PortfolioShowcase.tsx';
import { AdSlot } from '../components/AdSlot.tsx';

export function StylesPage({ onOpenBooking }: { onOpenBooking: () => void }) {
  return (
    <article className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          SPECIALTIES &amp; CRAFT
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl">
          Tattoo Styles &amp; Custom Designs
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#C7B897] sm:text-base">
          {BUSINESS_CONFIG.brandName} focuses on {BUSINESS_CONFIG.specialties.join(', ').toLowerCase()} — composed individually for your story, placement, and skin tone.
        </p>
      </header>

      <section className="mt-12 grid gap-6 md:grid-cols-2">
        {BUSINESS_CONFIG.tattooStyles.map((style) => (
          <div
            key={style.id}
            className="flex flex-col justify-between border border-[#D4A857]/25 bg-[#0B1F3D]/75 p-6 sm:p-7"
          >
            <div>
              <p className="font-mono text-xs tabular-nums text-[#D4A857]">
                {style.sessionEstimate} · Deposit R{style.depositZar}
              </p>
              <h2 className="mt-2 font-display text-xl font-semibold text-[#F6EFE0]">
                {style.name}
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#C7B897]">{style.summary}</p>
              <p className="mt-4 text-xs text-[#EED084]/90">
                <span className="text-[#C7B897]">Ideal for:</span> {style.bestFor}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenBooking}
              className="mt-6 w-fit rounded-sm border border-[#D4A857]/55 px-4 py-2 text-xs font-semibold tracking-[0.08em] text-[#EED084] transition-colors hover:bg-[#D4A857] hover:text-[#06142B]"
            >
              REQUEST THIS STYLE
            </button>
          </div>
        ))}
      </section>

      <AdSlot slotName="styles-editorial" format="horizontal" />

      <section className="mt-12">
        <h2 className="mb-6 font-display text-2xl font-semibold text-[#F6EFE0]">
          Portfolio Showcase
        </h2>
        <PortfolioShowcase onBookStyle={onOpenBooking} />
      </section>
    </article>
  );
}
