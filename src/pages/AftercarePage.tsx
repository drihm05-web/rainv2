import { ArrowRight } from 'lucide-react';
import { BUSINESS_CONFIG, resolveFastImageSrc } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';
import { AdSlot } from '../components/AdSlot.tsx';

const CARE_SECTIONS = [
  {
    period: 'Hours 1 – 24',
    title: 'Initial Wrap Protection & First Gentle Wash',
    body: 'If your tattoo is covered with breathable second-skin film, leave the seal intact for the exact window your artist recommends (typically 24 to 72 hours unless it leaks or irritates your skin). If you left with a traditional absorbent wrap, remove it after 2 to 4 hours. Always wash your hands thoroughly first, then rinse the tattoo gently with lukewarm running water and a mild, fragrance-free soap using clean fingertips — never a washcloth, loofah, or sponge. Light plasma weeping, slight warmth, and mild redness are normal during the first day as your body begins closing the skin. Pat dry delicately with a clean disposable paper towel and allow the area to air-dry for 15 to 20 minutes.',
  },
  {
    period: 'Days 2 – 4',
    title: 'Calm Cleansing & Thin Breathable Hydration',
    body: 'Cleanse twice daily (morning and evening) with lukewarm water and fragrance-free cleanser. Wait until the skin is completely dry before applying a whisper-thin layer of plain, fragrance-free healing balm or ointment. Your tattoo should feel softly supple, never glossy, sticky, or smothered — heavy layers trap heat and moisture, slow closure, and can dull crisp fine-line detail. Wear loose, clean cotton clothing over fresh linework and swap pillowcases or bedsheets so the healing skin rests against clean fabric overnight.',
  },
  {
    period: 'Days 5 – 10',
    title: 'Dryness, Tightness & Natural Peeling',
    body: 'As the upper epidermis rebuilds, the tattoo will tighten slightly and start forming thin, translucent flakes — similar to a mild sunburn peeling. Keep up gentle twice-daily washing, and transition from thicker balm to a lightweight, fragrance-free daily lotion if your skin feels ready. Expect mild itching around this stage; tap or pat the skin gently over clean clothing instead of scratching. Never pick, pull, or scrub loose flakes or thin scabs, because lifting them early can pull pigment straight out of the healing layer.',
  },
  {
    period: 'Days 11 – 14',
    title: 'Finishing the Shed & Protecting New Skin',
    body: 'Most surface peeling wraps up near the end of week two. Underneath, the tattoo can appear slightly milky, cloudy, or matte — this is completely normal ("silver skin") while new outer skin settles over the ink. Continue moisturizing lightly once or twice a day, keep avoiding soaking water and direct midday sun, and resist judging final crispness or shade depth yet.',
  },
  {
    period: 'Days 15 – 30',
    title: 'Deep Settling & True Ink Clarity',
    body: 'Between weeks three and four, deeper dermal layers finish calming down and the ink regains its rich blackwork contrast or soft fine-line clarity. You can gradually return to regular exercise and normal showers once the skin is fully sealed and no longer flaky or tender. Keep daily hydration gentle and fragrance-free, especially across joints, hands, or feet that move frequently.',
  },
  {
    period: 'Day 30+ & Long-Term',
    title: 'Sun Protection & Lasting Contrast in Johannesburg',
    body: 'Gauteng’s high-altitude UV index fades unprotected pigment faster than almost any other factor. Once your tattoo is fully healed and closed (typically after day 30), apply a broad-spectrum SPF 30 or SPF 50 sunscreen before outdoor exposure and reapply during extended sun time. Consistent hydration and sun protection keep fine-line florals, script, and black-and-grey portraits crisp for decades.',
  },
];

const DO_LIST = [
  'Wash your hands with soap before every clean or moisturizer application.',
  'Use lukewarm running water and gentle fragrance-free soap twice a day.',
  'Pat dry gently with a fresh, single-use paper towel instead of a bath towel.',
  'Apply only a thin, breathable layer of plain balm or lotion (blot off any shine).',
  'Wear loose, breathable cotton clothing that does not cling to or rub the tattoo.',
  'Drink plenty of water and rest well during the first week — skin heals from the inside out.',
];

const AVOID_LIST = [
  'Do not swim in pools, rivers, dams, oceans, or soak in hot baths until completely healed (minimum 2–3 weeks).',
  'Avoid heavy gym sweating, contact sports, steam rooms, and saunas during the first 7–10 days.',
  'Never pick, peel, rub, or scratch flaking skin or scabs — even gentle picking causes patchy ink loss.',
  'Never expose a fresh tattoo to direct sunlight or apply sunscreen before the skin has completely closed.',
  'Avoid tight synthetic fabrics, rough waistbands, or unwashed pet bedding touching fresh ink.',
  'Do not use scented soaps, scrubs, exfoliants, alcohol wipes, hydrogen peroxide, or thick petroleum layers.',
];

const SA_PRODUCT_TIPS = [
  {
    role: 'Gentle Cleanser',
    examples: 'Cetaphil Gentle Skin Cleanser, Dove Sensitive Bar, or fragrance-free liquid baby wash',
    note: 'Look for "fragrance-free" and "soap-free" or "gentle pH" labels available at Dis-Chem, Clicks, and major South African pharmacies.',
  },
  {
    role: 'Days 2–7 Healing Balm',
    examples: 'Bepanthen Tattoo / Protective Ointment or plain fragrance-free panthenol barrier balm',
    note: 'Apply a rice-grain amount spread thinly — your skin still needs airflow to seal calmly.',
  },
  {
    role: 'Days 7–30 Daily Lotion',
    examples: 'Eucerin Original/Repair Lotion, Cetaphil Moisturizing Lotion, or plain fragrance-free body lotion',
    note: 'Switch to lightweight moisture once active tightness eases so pores stay clear and flakes shed naturally.',
  },
  {
    role: 'Day 30+ UV Protection',
    examples: 'Broad-spectrum SPF 50+ sunscreen (water-resistant if outdoors)',
    note: 'Wait until the skin is fully healed before applying sunscreen. Essential for keeping fine lines sharp under Midrand & Johannesburg sun.',
  },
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

        <section className="grid gap-6 md:grid-cols-2">
          <div className="border border-[#10B981]/30 bg-[#0B1F3D]/70 p-6 sm:p-8">
            <h2 className="font-display text-xl font-semibold text-[#10B981]">
              Aftercare Do’s
            </h2>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed text-[#F6EFE0]/90">
              {DO_LIST.map((line) => (
                <li key={line} className="flex gap-3">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6 sm:p-8">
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
          </div>
        </section>

        <section className="border border-[#D4A857]/25 bg-[#070b16]/85 p-6 sm:p-8">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#D4A857]">
            Local Pharmacy Checklist
          </p>
          <h2 className="mt-2 font-display text-xl font-semibold text-[#F6EFE0]">
            Recommended Care Product Types in South Africa
          </h2>
          <p className="mt-2 text-sm text-[#C7B897]">
            You do not need expensive novelty creams. Simple, fragrance-free formulas found at
            Dis-Chem, Clicks, or your local pharmacy give reliable results for sensitive and
            melanin-rich skin alike. Always patch-test if you have a history of allergies.
          </p>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {SA_PRODUCT_TIPS.map((tip) => (
              <div key={tip.role} className="border border-[#D4A857]/20 bg-[#0B1F3D]/60 p-4">
                <h3 className="font-display text-sm font-semibold text-[#EED084]">{tip.role}</h3>
                <p className="mt-1 text-xs font-medium text-[#F6EFE0]">{tip.examples}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#C7B897]">{tip.note}</p>
              </div>
            ))}
          </div>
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
