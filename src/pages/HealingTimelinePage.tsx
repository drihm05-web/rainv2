import { ArrowRight } from 'lucide-react';
import { Link } from '../lib/router.tsx';
import { AdSlot } from '../components/AdSlot.tsx';
import { RsiRealProgression } from '../components/RsiRealProgression.tsx';
import { RSI_PROGRESSION_STAGES } from '../config/rsiProgression.ts';

interface HealingTimelinePageProps {
  onOpenBooking?: () => void;
}

const PHASES = [
  {
    phase: 'Phase 01',
    days: 'Days 1 – 3',
    title: 'Fresh Closure & Initial Response',
    appearance: 'Crisp dark ink, mild redness, gentle warmth, occasional light plasma weeping.',
    care: 'Keep protected as directed, rinse gently with lukewarm water and mild soap, pat dry with paper towel.',
    normal: 'Slight tenderness similar to a mild sunburn is expected and gradually calms by day three.',
  },
  {
    phase: 'Phase 02',
    days: 'Days 4 – 7',
    title: 'Surface Tightening & Early Flaking',
    appearance: 'Skin feels slightly tight and dry; very thin surface edges begin lifting.',
    care: 'Apply a minimal breathable layer of fragrance-free moisturizer twice daily.',
    normal: 'Fine-line pieces often peel lightly like sunburned skin rather than forming heavy scabs.',
  },
  {
    phase: 'Phase 03',
    days: 'Days 8 – 14',
    title: 'Active Peeling & Itch Phase',
    appearance: 'Light flakes shed naturally; newer skin underneath may appear slightly cloudy or shiny.',
    care: 'Wash gently, hydrate sparingly, never scratch or pull loose skin.',
    normal: 'Avoid pools, baths, and harsh sunlight while deeper layers rebuild.',
  },
  {
    phase: 'Phase 04',
    days: 'Days 15 – 30+',
    title: 'Dermal Settling & True Clarity',
    appearance: 'Cloudy film fades away; pigment settles beneath calm, matte skin.',
    care: 'Transition to regular gentle lotion and daily broad-spectrum SPF 30+ outdoors.',
    normal: 'Deeper skin recovery continues up to 6–8 weeks; evaluate touch-up needs only after week 6.',
  },
];

export function HealingTimelinePage({ onOpenBooking }: HealingTimelinePageProps) {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6 lg:px-8 lg:pb-20 lg:pt-14">
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,448px)_minmax(0,1fr)] lg:gap-12">
        <div className="w-full">
          <RsiRealProgression onOpenBooking={onOpenBooking} />
        </div>

        <article className="min-w-0">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#c8a962]">
            Studio Session &amp; Recovery Guide
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-[0.03em] text-[#F6EFE0] sm:text-4xl">
            From Stencil to Healed Skin
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#C7B897] sm:text-base">
            Scrub through the real four-stage studio capture — thermal stencil printing, purple
            carbon transfer prep, active needle work, and the finished black-and-grey butterfly,
            lily, and Roman-numeral ship&apos;s wheel compass sealed under clear second-skin film.
            Below is the complete day-by-day recovery guide for after your session.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {RSI_PROGRESSION_STAGES.map((stage, idx) => (
              <div
                key={stage.id}
                className="rounded-lg border border-[#c8a962]/25 bg-[#0b1224]/80 p-4"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#c8a962]">
                    Stage 0{idx} · {stage.hudLabel}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#EED084]">
                    {stage.timecode}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">{stage.summary}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 space-y-6">
            {PHASES.map((item) => (
              <section
                key={item.phase}
                className="border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6 sm:p-7"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-xs text-[#D4A857]">{item.phase}</span>
                  <span className="font-mono text-xs tabular-nums text-[#EED084]">{item.days}</span>
                </div>
                <h2 className="mt-2 font-display text-xl font-semibold text-[#F6EFE0]">
                  {item.title}
                </h2>
                <dl className="mt-5 grid gap-4 border-t border-[#D4A857]/15 pt-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[#D4A857]">
                      What It Looks Like
                    </dt>
                    <dd className="mt-1 text-xs leading-relaxed text-[#C7B897]">
                      {item.appearance}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[#D4A857]">
                      Daily Focus
                    </dt>
                    <dd className="mt-1 text-xs leading-relaxed text-[#C7B897]">{item.care}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[#D4A857]">
                      Good to Know
                    </dt>
                    <dd className="mt-1 text-xs leading-relaxed text-[#C7B897]">{item.normal}</dd>
                  </div>
                </dl>
              </section>
            ))}

            <section className="border border-[#D4A857]/20 bg-[#06142B]/70 p-6 sm:p-7">
              <h2 className="font-display text-lg font-semibold text-[#EED084]">
                When to Seek Medical Advice
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#C7B897]">
                Mild redness, slight swelling, and gentle warmth are normal during the first 48
                hours after tattooing. If you notice spreading heat, worsening swelling, fever, foul
                odor, or unusual discharge, consult a qualified healthcare professional promptly.
                This timeline provides general studio education only and is not medical advice.
              </p>
            </section>

            <AdSlot placement="healing" slotName="healing-timeline-editorial" format="horizontal" />

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#D4A857]/20 pt-8">
              <Link
                to="/aftercare"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
              >
                Read Full Aftercare Instructions
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link to="/faq" className="text-sm text-[#C7B897] hover:text-[#F6EFE0]">
                Healing FAQs
              </Link>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

