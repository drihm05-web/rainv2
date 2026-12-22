import { ArrowRight } from 'lucide-react';
import { BUSINESS_CONFIG, resolveFastImageSrc } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';
import { AdSlot } from '../components/AdSlot.tsx';

const CARE_SECTIONS = [
  {
    period: 'Hours 1 – 24',
    title: 'First Wash & Protective Wrap Care',
    body: 'Follow your artist’s exact timing before removing your studio wrap. Wash your hands thoroughly first, then gently cleanse the tattoo using lukewarm running water and a mild fragrance-free antibacterial soap. Avoid washcloths or scrubbing. Pat dry delicately with a clean single-use paper towel and let the skin breathe for 15 to 20 minutes.',
  },
  {
    period: 'Days 2 – 7',
    title: 'Consistent Cleansing & Breathable Hydration',
    body: 'Cleanse the area twice daily (morning and evening). Apply a whisper-thin layer of recommended fragrance-free ointment or balm — the tattoo should feel lightly supple, never shiny, suffocated, or greasy. Over-moisturizing traps heat and can cloud crisp fine-line detail.',
  },
  {
    period: 'Days 8 – 14',
    title: 'Flaking, Mild Itching & Gentle Protection',
    body: 'Thin translucent flakes will shed naturally as surface skin regenerates. Never pick, peel, or scratch scabs — pulling ink prematurely leaves uneven gaps. If itching becomes distracting, gently pat the skin with a clean palm or apply a tiny layer of plain fragrance-free lotion.',
  },
  {
    period: 'Weeks 3+ & Long-Term',
    title: 'Sun Protection & Pigment Longevity',
    body: 'Once fully closed, apply broad-spectrum SPF 30 or SPF 50 daily whenever your tattoo is exposed to Johannesburg sun. Keeping skin hydrated and shielded from UV light preserves crisp blackwork contrast and delicate botanical shading for years.',
  },
];

const AVOID_LIST = [
  'Do not swim in pools, rivers, oceans, or soak in hot baths until completely healed (minimum 2–3 weeks).',
  'Avoid heavy gym sweating, steam rooms, and saunas during the first 7–10 days.',
  'Never expose a fresh tattoo to direct sunlight or apply sunscreen before the skin has closed.',
  'Avoid tight synthetic fabrics rubbing directly across fresh linework.',
  'Do not use scented soaps, exfoliants, alcohol wipes, or petroleum-heavy balms.',
];

export function AftercarePage({ onOpenBooking }: { onOpenBooking: () => void }) {
  const { cms } = useCms();

  return (
    <article className="mx-auto max-w-5xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          CLIENT CARE MANUAL
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl">
          Tattoo Aftercare Guide
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#C7B897] sm:text-base">
          How you care for your skin after leaving our Riversands, Midrand studio shapes how crisply your tattoo settles over the coming weeks and years.
        </p>
      </header>

      <div className="mt-12 space-y-10">
        {CARE_SECTIONS.map((item) => (
          <section key={item.period} className="border-b border-[#D4A857]/15 pb-8">
            <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#D4A857]">
              {item.period}
            </p>
            <h2 className="mt-2 font-display text-xl font-semibold text-[#F6EFE0]">
              {item.title}
            </h2>
            <p className="mt-3 text-[15px] leading-[1.75] text-[#C7B897]">{item.body}</p>
          </section>
        ))}

        {/* Admin-Managed Healed Tattoos Gallery */}
        {cms.healedGallery.length > 0 && (
          <section className="pt-4">
            <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
              HEALED RESULTS
            </p>
            <h2 className="mt-2 font-display text-2xl font-semibold text-[#F6EFE0]">
              Finished &amp; Healed Tattoos
            </h2>
            <p className="mt-2 text-sm text-[#C7B897]">
              Real examples showing how ink settles calmly beneath healed skin.
            </p>
            <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {cms.healedGallery.map((item) => (
                <figure
                  key={item.id}
                  className="overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D]/80"
                >
                  <div className="aspect-[4/3] w-full overflow-hidden bg-[#06142B]">
                    {item.imageUrl ? (
                      <img
                        src={resolveFastImageSrc(item.imageUrl)}
                        alt={item.alt}
                        width={600}
                        height={450}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center p-4 text-center font-display text-sm text-[#EED084]/75">
                        {item.title}
                      </div>
                    )}
                  </div>
                  <figcaption className="p-4">
                    <p className="font-mono text-[11px] text-[#D4A857]">{item.timeframe}</p>
                    <h3 className="mt-1 font-display text-sm font-semibold text-[#F6EFE0]">
                      {item.title}
                    </h3>
                    {item.caption && (
                      <p className="mt-1 text-xs leading-relaxed text-[#C7B897]">{item.caption}</p>
                    )}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}

        <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6 sm:p-8">
          <h2 className="font-display text-xl font-semibold text-[#EED084]">
            What to Avoid During Healing
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-[#F6EFE0]/90">
            {AVOID_LIST.map((line) => (
              <li key={line} className="flex gap-3">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#D4A857]" aria-hidden="true" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </section>

        <AdSlot placement="aftercare" slotName="aftercare-editorial" format="horizontal" />

        <section
          role="note"
          aria-labelledby="medical-safety-heading"
          className="border border-[#F59E0B]/45 bg-[#0B1F3D]/85 p-6 text-sm leading-relaxed text-[#F6EFE0]/90 sm:p-8"
        >
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#F59E0B]">
            Medical Safety Notice
          </p>
          <h2
            id="medical-safety-heading"
            className="mt-2 font-display text-xl font-semibold text-[#EED084]"
          >
            When to Seek Medical Care
          </h2>
          <p className="mt-3 text-[#F6EFE0]">
            <strong>General studio care guide only — not medical advice.</strong> Following studio
            aftercare steps supports calm healing, but does not guarantee healing outcomes or
            prevent infection. Individual skin responses vary.
          </p>
          <p className="mt-3 text-[#C7B897]">
            Seek prompt advice from a qualified healthcare professional or doctor if you experience
            any of the following warning signs:
          </p>
          <ul className="mt-3 grid gap-2 text-sm text-[#F6EFE0]/90 sm:grid-cols-2">
            {[
              'Spreading redness around the tattoo',
              'Worsening swelling or increasing heat',
              'Fever, chills, or feeling generally unwell',
              'Severe or escalating pain',
              'Foul odour coming from the tattooed area',
              'Unusual, thick, green, or yellow discharge',
              'Possible allergic reactions (hives, rash, or intense blistering)',
            ].map((symptom) => (
              <li key={symptom} className="flex items-start gap-2.5">
                <span
                  className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#F59E0B]"
                  aria-hidden="true"
                />
                <span>{symptom}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-[#C7B897]">
            For non-medical studio questions about your piece from {BUSINESS_CONFIG.brandName},
            contact{' '}
            <a
              href={`mailto:${BUSINESS_CONFIG.contact.email}`}
              className="text-[#EED084] underline underline-offset-4"
            >
              {BUSINESS_CONFIG.contact.email}
            </a>
            .
          </p>
        </section>

        <div className="flex flex-wrap items-center gap-4 pt-4">
          <Link
            to="/healing-timeline"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
          >
            View Day 1–30 Healing Timeline
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <button
            type="button"
            onClick={onOpenBooking}
            className="rounded-sm border border-[#D4A857]/55 px-5 py-2.5 text-xs font-semibold tracking-[0.08em] text-[#EED084] hover:bg-[#D4A857] hover:text-[#06142B]"
          >
            BOOK SESSION
          </button>
        </div>
      </div>
    </article>
  );
}
