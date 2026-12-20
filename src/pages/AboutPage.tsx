import { ArrowRight } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { Link } from '../lib/router.tsx';
import { BrandEmblem } from '../components/BrandEmblem.tsx';
import { AdSlot } from '../components/AdSlot.tsx';

export function AboutPage({ onOpenBooking }: { onOpenBooking: () => void }) {
  return (
    <article className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      {/* Header */}
      <header className="border-b border-[#D4A857]/25 pb-10">
        <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
              ARTIST PROFILE &amp; BRAND STORY
            </p>
            <h1 className="mt-2 font-display text-3xl font-bold tracking-[0.04em] text-[#F6EFE0] sm:text-4xl lg:text-5xl">
              About {BUSINESS_CONFIG.brandName}
            </h1>
            <p className="mt-3 font-editorial text-xl italic text-[#EED084]">
              {BUSINESS_CONFIG.primaryTagline}
            </p>
          </div>
          <BrandEmblem size="md" className="shrink-0" />
        </div>
      </header>

      <div className="mt-12 space-y-14 text-[15px] leading-[1.8] text-[#F6EFE0]/90">
        {/* Chapter 1 */}
        <section>
          <h2 className="font-display text-2xl font-semibold text-[#EED084]">
            1. The Story Behind RainSmiles Ink
          </h2>
          <p className="mt-4">
            RainSmiles Ink began not as a business plan, but as a way to carry grief, memory, and gratitude forward with honesty. Born from Cape Town roots and marked by the loss of close friend <strong className="text-[#F6EFE0]">Mila Brown</strong>, the studio’s name carries a quiet promise that light still finds a path after heavy seasons.
          </p>
          <p className="mt-4">
            That meaning deepened in 2024 with the birth of RainSmiles’ son, <strong className="text-[#F6EFE0]">Netha Ncumolethu Kema</strong> — <em>Netha</em> meaning <strong>Rain</strong>, and <em>Netha Ncumolethu</em> uniting <strong>Rain</strong> and <strong>Our Smile</strong> (<em>Ncumolethu</em>). Every line pulled inside the studio echoes that personal legacy: remembering what was lost while creating something enduring for the next generation.
          </p>
          <p className="mt-4">
            Relocating from Cape Town to Johannesburg — building footing from Tembisa to Bryanston and now welcoming private clients at {BUSINESS_CONFIG.address.full} — required persistence and unwavering support from <strong className="text-[#F6EFE0]">Esethu Caroline Qwabe</strong>, whose belief helped turn quiet practice into a dedicated studio home.
          </p>
        </section>

        {/* Chapter 2 */}
        <section className="border-t border-[#D4A857]/20 pt-10">
          <h2 className="font-display text-2xl font-semibold text-[#EED084]">
            2. Discovering Tattoo Art
          </h2>
          <p className="mt-4">
            The craft started with a single <strong className="text-[#F6EFE0]">Ambition Rotary Pen (PACO)</strong> and disciplined, self-taught hours focused on skin tension, depth control, fine-line balance, and respectful client communication. Rather than chasing rushed volume, every session was treated as an exercise in patience and trust.
          </p>
          <p className="mt-4">
            That early consistency led to the studio’s first <strong className="text-[#F6EFE0]">R10,000 milestone</strong> — earned entirely through word-of-mouth referrals sparked by a dancer who trusted RainSmiles with her custom piece and shared her experience with peers.
          </p>
        </section>

        {/* Ad slot inside long-form editorial flow */}
        <AdSlot slotName="about-mid-editorial" format="horizontal" />

        {/* Chapter 3 */}
        <section id="certifications" className="border-t border-[#D4A857]/20 pt-10">
          <h2 className="font-display text-2xl font-semibold text-[#EED084]">
            3. Building RainSmiles Ink and Certifications
          </h2>
          <p className="mt-4">
            Operating formally as {BUSINESS_CONFIG.legalName}, the studio pairs emotional artistry with evidence-based safety habits and calm, well-prepared working stations. We never make exaggerated marketing claims — we focus on documented training, disciplined single-use habits, and transparency with every client.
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

        {/* Chapter 4 */}
        <section className="border-t border-[#D4A857]/20 pt-10">
          <h2 className="font-display text-2xl font-semibold text-[#EED084]">
            4. The Vision and Brand Values
          </h2>
          <p className="mt-4">
            Looking forward, RainSmiles Ink is growing into a multi-disciplinary creative studio honoring Mila Brown’s dream — uniting tattooing alongside painting, digital art, fashion, music, and creative storytelling under one roof in Johannesburg.
          </p>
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

        {/* Chapter 5: Actively Seeking Partnerships */}
        <section id="partnerships" className="border-t border-[#D4A857]/20 pt-10">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-2xl font-semibold text-[#EED084]">
              5. Partnership and Sponsorship Opportunities
            </h2>
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-[#C7B897]">
              Actively Seeking Partnerships
            </span>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-[#C7B897]">
            <strong className="text-[#F6EFE0]">Important transparency note:</strong> The organizations listed below are <em>not</em> current sponsors or endorsements. RainSmiles Ink (Pty) Ltd is <strong className="text-[#F6EFE0]">actively seeking partnerships</strong> for product sponsorships, equipment partnerships, ambassadorship, social promotion, events, and tattoo conventions across South Africa and internationally.
          </p>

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

          <p className="mt-6 text-sm text-[#C7B897]">
            For brand collaborations or convention invitations, contact{' '}
            <a
              href={`mailto:${BUSINESS_CONFIG.contact.email}`}
              className="text-[#EED084] underline underline-offset-4 hover:text-[#F6EFE0]"
            >
              {BUSINESS_CONFIG.contact.email}
            </a>
            .
          </p>
        </section>

        {/* Closing Motif & CTA */}
        <section className="border-t border-[#D4A857]/25 pt-10 text-center">
          <p className="font-editorial text-2xl italic text-[#EED084] sm:text-3xl">
            “{BUSINESS_CONFIG.closingMotif}”
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={onOpenBooking}
              className="rounded-sm bg-[#D4A857] px-6 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084]"
            >
              BOOK A STORY-DRIVEN SESSION
            </button>
            <Link
              to="/styles"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
            >
              Explore Tattoo Styles
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </article>
  );
}
