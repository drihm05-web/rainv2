import { useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { Link } from '../lib/router.tsx';
import { AdSlot } from '../components/AdSlot.tsx';

interface HealingTimelinePageProps {
  onOpenBooking?: () => void;
}

const HERO_VIDEO_SRC = '/assets/healing-storm-intro.mp4';
const HERO_POSTER_SRC = '/assets/healing-storm-poster.jpg';

const PHASES = [
  {
    phase: 'Phase 01',
    days: 'Days 1 – 3',
    title: 'Fresh Closure & Initial Response',
    appearance: 'Crisp dark ink, mild redness, gentle warmth, occasional light plasma weeping.',
    care: 'Keep protected under second-skin film as directed, rinse gently with lukewarm water and mild soap once removed, pat dry with paper towel.',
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
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoActivated, setVideoActivated] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!videoActivated) {
      setVideoActivated(true);
      requestAnimationFrame(() => {
        videoRef.current?.play().then(
          () => setIsPlaying(true),
          () => setIsPlaying(false)
        );
      });
      return;
    }
    if (!video) return;
    if (video.paused) {
      video.play().then(
        () => setIsPlaying(true),
        () => setIsPlaying(false)
      );
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const scrollToGuide = () => {
    document.getElementById('recovery-guide')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="bg-[#0b1224]">
      {/* Full-bleed Hero Background Video */}
      <section
        aria-label="RainSmiles Ink hero visual"
        className="relative min-h-[100svh] w-full overflow-hidden bg-[#06142B]"
      >
        {videoActivated ? (
          <video
            ref={videoRef}
            src={HERO_VIDEO_SRC}
            poster={HERO_POSTER_SRC}
            muted={isMuted}
            loop
            playsInline
            preload="none"
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        ) : (
          <img
            src={HERO_POSTER_SRC}
            alt="RainSmiles Ink storm sunflower visual backdrop"
            width={720}
            height={1280}
            loading="eager"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        )}

        {/* Subtle edge vignette for header legibility and seamless blend into guide */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#06142B]/55 via-transparent to-[#0b1224]/80"
        />

        {!videoActivated && (
          <button
            type="button"
            onClick={togglePlay}
            className="absolute left-1/2 top-1/2 inline-flex min-h-[48px] -translate-x-1/2 -translate-y-1/2 items-center gap-2.5 rounded-sm border border-[#e8cf8e]/65 bg-[#06142B]/75 px-5 py-3 font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#f5efe2] shadow-xl backdrop-blur-md transition-colors hover:border-[#e8cf8e] hover:bg-[#06142B]/90"
          >
            <Play className="h-4 w-4 text-[#e8cf8e]" aria-hidden="true" />
            Play Intro Video (1.6 MB)
          </button>
        )}

        {/* Minimal unobstructed corner controls */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 px-4 pb-6 sm:px-6 sm:pb-8 lg:px-10">
          <button
            type="button"
            onClick={scrollToGuide}
            className="pointer-events-auto inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[#c8a962]/40 bg-[#06142B]/65 px-3.5 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[#f5efe2] backdrop-blur-md transition-colors hover:border-[#e8cf8e] hover:text-[#e8cf8e]"
          >
            <span>Recovery Guide</span>
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause background video' : 'Play background video'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-sm border border-[#c8a962]/40 bg-[#06142B]/65 text-[#f5efe2] backdrop-blur-md transition-colors hover:border-[#e8cf8e] hover:text-[#e8cf8e]"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute background video' : 'Mute background video'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-sm border border-[#c8a962]/40 bg-[#06142B]/65 text-[#f5efe2] backdrop-blur-md transition-colors hover:border-[#e8cf8e] hover:text-[#e8cf8e]"
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Editorial Days 1-30+ Healing Guide */}
      <article
        id="recovery-guide"
        className="mx-auto max-w-4xl border-t border-[#c8a962]/20 px-4 pb-16 pt-12 sm:px-6 lg:px-8 lg:pb-20 lg:pt-16"
      >
        <h1 className="font-display text-2xl font-semibold text-[#e8cf8e] sm:text-3xl">
          Days 1 to 30+ Recovery Walkthrough
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#C7B897] sm:text-base">
          Every skin type heals at its own pace once your tattoo is wrapped in protective film. Use this stage-by-stage care guide from day one through full dermal settling.
        </p>

        <div className="mt-10 space-y-8">
          {PHASES.map((item) => (
            <section
              key={item.phase}
              className="border border-[#c8a962]/25 bg-[#070b16]/85 p-6 sm:p-8"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-mono text-xs text-[#c8a962]">{item.phase}</span>
                <span className="font-mono text-xs tabular-nums text-[#e8cf8e]">{item.days}</span>
              </div>
              <h2 className="mt-2 font-display text-xl font-semibold text-[#f5efe2]">
                {item.title}
              </h2>
              <dl className="mt-5 grid gap-4 border-t border-[#c8a962]/15 pt-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[#c8a962]">
                    What It Looks Like
                  </dt>
                  <dd className="mt-1 text-xs leading-relaxed text-[#C7B897]">{item.appearance}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[#c8a962]">
                    Daily Focus
                  </dt>
                  <dd className="mt-1 text-xs leading-relaxed text-[#C7B897]">{item.care}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium uppercase tracking-[0.1em] text-[#c8a962]">
                    Good to Know
                  </dt>
                  <dd className="mt-1 text-xs leading-relaxed text-[#C7B897]">{item.normal}</dd>
                </div>
              </dl>
            </section>
          ))}

          <section className="border border-[#c8a962]/20 bg-[#070b16]/70 p-6 sm:p-8">
            <h2 className="font-display text-lg font-semibold text-[#e8cf8e]">
              When to Seek Medical Advice
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#C7B897]">
              Mild redness, slight swelling, and gentle warmth are normal during the first 48 hours after tattooing. If you notice spreading heat, worsening swelling, fever, foul odor, or unusual discharge, consult a qualified healthcare professional promptly. This timeline provides general studio education only and is not medical advice.
            </p>
          </section>

          <AdSlot placement="healing" slotName="healing-timeline-editorial" format="horizontal" />

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#c8a962]/20 pt-8">
            <Link
              to="/aftercare"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#e8cf8e] hover:text-[#f5efe2]"
            >
              Read Full Aftercare Instructions
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <div className="flex items-center gap-4">
              <Link to="/faq" className="text-sm text-[#C7B897] hover:text-[#f5efe2]">
                Healing FAQs
              </Link>
              {onOpenBooking && (
                <button
                  type="button"
                  onClick={onOpenBooking}
                  className="rounded-sm border border-[#EED084]/60 bg-[#D4A857] px-4 py-2 text-xs font-semibold tracking-[0.08em] text-[#06142B] transition-colors hover:bg-[#EED084]"
                >
                  REQUEST QUOTE
                </button>
              )}
            </div>
          </div>
        </div>
      </article>
    </div>
  );
}
