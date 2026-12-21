import { useEffect, useRef, useState } from 'react';
import { BUSINESS_CONFIG } from '../config/business.ts';

const TOTAL_DURATION_MS = 4200;
const STAGE_1_END_MS = 900;
const STAGE_2_END_MS = 3000;
const SHIMMER_START_MS = 3200;
const SHIMMER_END_MS = 4150;

export function HeroLogoTattooIntro() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stencilRef = useRef<HTMLDivElement | null>(null);
  const colorRef = useRef<HTMLDivElement | null>(null);
  const penRef = useRef<HTMLDivElement | null>(null);
  const shimmerBandRef = useRef<HTMLDivElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [phase, setPhase] = useState<'playing' | 'done'>(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return 'done';
    }
    return 'playing';
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => {
      setReducedMotion(mq.matches);
      if (mq.matches) {
        setPhase('done');
      }
    };
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (reducedMotion || phase !== 'playing') {
      if (colorRef.current) {
        colorRef.current.style.maskImage = 'none';
        colorRef.current.style.webkitMaskImage = 'none';
      }
      if (stencilRef.current) {
        stencilRef.current.style.opacity = '0';
      }
      if (penRef.current) {
        penRef.current.style.opacity = '0';
      }
      if (shimmerBandRef.current) {
        shimmerBandRef.current.style.opacity = '0';
      }
      return;
    }

    let raf = 0;
    const startTime = performance.now();

    const applyMask = (el: HTMLDivElement, value: string) => {
      el.style.maskImage = value;
      el.style.webkitMaskImage = value;
    };

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const box = containerRef.current;
      const stencil = stencilRef.current;
      const color = colorRef.current;
      const pen = penRef.current;
      const shimmer = shimmerBandRef.current;

      if (!box || !stencil || !color || !pen || !shimmer) {
        raf = requestAnimationFrame(tick);
        return;
      }

      const w = box.clientWidth || 200;
      const h = box.clientHeight || 145;

      if (elapsed < STAGE_1_END_MS) {
        // Stage 1 (0.0s - 0.9s): violet-tinted thermal stencil silhouette presses in
        const t1 = Math.min(1, elapsed / 360);
        const settle = 1 - Math.pow(1 - t1, 3);
        stencil.style.opacity = (0.88 * settle).toFixed(3);
        stencil.style.transform = `translate3d(0, 0, 0) scale(${(1.035 - 0.035 * settle).toFixed(4)})`;

        applyMask(
          color,
          'conic-gradient(from -90deg at 50% 50%, #000 0deg, transparent 0.1deg)'
        );

        // Pen eases onto the 12-o'clock start edge in the final 260ms of Stage 1
        if (elapsed > 640) {
          const entry = Math.min(1, (elapsed - 640) / 260);
          const tx = w * 0.5;
          const ty = h * (0.14 - (1 - entry) * 0.06);
          pen.style.opacity = entry.toFixed(3);
          pen.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotate(-32deg)`;
        } else {
          pen.style.opacity = '0';
        }
        shimmer.style.opacity = '0';
      } else if (elapsed < STAGE_2_END_MS) {
        // Stage 2 (0.9s - 3.0s): conic reveal of original full-color gold PNG + tracing rotary needle
        stencil.style.opacity = '0.82';
        stencil.style.transform = 'translate3d(0, 0, 0) scale(1)';

        const rawU = (elapsed - STAGE_1_END_MS) / (STAGE_2_END_MS - STAGE_1_END_MS);
        const u = rawU * rawU * (3 - 2 * rawU);
        const deg = u * 360;
        const solidEnd = Math.max(0, deg - 8);
        const fadeEnd = Math.min(360, deg + 12);

        applyMask(
          color,
          `conic-gradient(from -90deg at 50% 50%, #000 0deg, #000 ${solidEnd.toFixed(1)}deg, rgba(0,0,0,0.45) ${deg.toFixed(1)}deg, transparent ${fadeEnd.toFixed(1)}deg)`
        );

        const theta = ((-90 + deg) * Math.PI) / 180;
        const petalMod = 1 + 0.085 * Math.sin(theta * 7);
        const buzz = Math.sin(elapsed * 0.085) * 1.3;
        const rx = w * 0.34 * petalMod;
        const ry = h * 0.36 * petalMod;
        const tx = w * 0.5 + Math.cos(theta) * rx + buzz * 0.4;
        const ty = h * 0.5 + Math.sin(theta) * ry + buzz;
        const rot = -32 + Math.sin(theta) * 9;

        pen.style.opacity = '1';
        pen.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotate(${rot.toFixed(1)}deg)`;
        shimmer.style.opacity = '0';
      } else if (elapsed < TOTAL_DURATION_MS) {
        // Stage 3 (3.0s - 4.2s): fade out stencil & pen, single metallic gold shimmer sweep
        const fadeT = Math.min(1, (elapsed - STAGE_2_END_MS) / 380);
        applyMask(color, 'none');

        stencil.style.opacity = Math.max(0, 0.82 * (1 - fadeT)).toFixed(3);
        pen.style.opacity = Math.max(0, 1 - fadeT).toFixed(3);
        pen.style.transform = `translate3d(${(w * 0.5).toFixed(1)}px, ${(h * 0.14 - fadeT * 14).toFixed(1)}px, 0) rotate(-32deg)`;

        if (elapsed >= SHIMMER_START_MS && elapsed <= SHIMMER_END_MS) {
          const su = (elapsed - SHIMMER_START_MS) / (SHIMMER_END_MS - SHIMMER_START_MS);
          const easedS = 1 - Math.pow(1 - su, 2);
          const shift = -115 + easedS * 230;
          shimmer.style.opacity = Math.sin(su * Math.PI).toFixed(3);
          shimmer.style.transform = `translate3d(${shift.toFixed(1)}%, 0, 0)`;
        } else {
          shimmer.style.opacity = '0';
        }
      } else {
        // Locked into crisp resting state
        applyMask(color, 'none');
        stencil.style.opacity = '0';
        pen.style.opacity = '0';
        shimmer.style.opacity = '0';
        setPhase('done');
        return;
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, reducedMotion]);

  return (
    <div className="mb-6 flex flex-col items-start">
      <div className="relative h-32 w-48 sm:h-44 sm:w-64 lg:h-48 lg:w-68">
        <div
          ref={containerRef}
          className="relative h-full aspect-[544/393] max-w-full"
        >
          {/* Violet-tinted thermal stencil silhouette of the exact original PNG */}
          {!reducedMotion && phase === 'playing' && (
            <div
              ref={stencilRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-0 will-change-[opacity,transform]"
              style={{
                filter:
                  'grayscale(1) sepia(1) hue-rotate(218deg) saturate(3.4) brightness(1.02) contrast(1.22)',
              }}
            >
              <picture className="block h-full w-full">
                <source
                  srcSet="/assets/rainsmiles-flower-icon-272.webp 1x, /assets/rainsmiles-flower-icon-544.webp 2x"
                  type="image/webp"
                />
                <img
                  src="/assets/rainsmiles-flower-icon.png"
                  alt=""
                  width={544}
                  height={393}
                  className="h-full w-full object-contain object-left"
                />
              </picture>
            </div>
          )}

          {/* Original full-color metallic gold PNG emblem (primary accessible & crawler asset) */}
          <div ref={colorRef} className="relative h-full w-full">
            <picture className="block h-full w-full">
              <source
                srcSet="/assets/rainsmiles-flower-icon-272.webp 1x, /assets/rainsmiles-flower-icon-544.webp 2x"
                type="image/webp"
              />
              <img
                src="/assets/rainsmiles-flower-icon.png"
                alt={`${BUSINESS_CONFIG.brandName} emblem`}
                width={544}
                height={393}
                decoding="async"
                className="h-full w-full object-contain object-left"
              />
            </picture>
          </div>

          {/* Single metallic gold shimmer sweep clipped strictly to the WebP alpha channel */}
          {!reducedMotion && phase === 'playing' && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{
                maskImage: 'url(/assets/rainsmiles-flower-icon-272.webp)',
                WebkitMaskImage: 'url(/assets/rainsmiles-flower-icon-272.webp)',
                maskSize: 'contain',
                WebkitMaskSize: 'contain',
                maskRepeat: 'no-repeat',
                WebkitMaskRepeat: 'no-repeat',
                maskPosition: 'left center',
                WebkitMaskPosition: 'left center',
              }}
            >
              <div
                ref={shimmerBandRef}
                className="h-full w-full opacity-0 will-change-[transform,opacity]"
                style={{
                  background:
                    'linear-gradient(110deg, transparent 22%, rgba(255, 244, 210, 0.45) 45%, rgba(238, 208, 132, 0.88) 50%, rgba(255, 244, 210, 0.45) 55%, transparent 78%)',
                }}
              />
            </div>
          )}

          {/* Small GPU-composited rotary pen needle element tracing the reveal edge */}
          {!reducedMotion && phase === 'playing' && (
            <div
              ref={penRef}
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-0 z-10 h-0 w-0 opacity-0 will-change-[transform,opacity]"
            >
              {/* Warm gold contact glint right at the needle tip (0,0) */}
              <span className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full bg-[#F6E2A5]/75 blur-[2px]" />
              {/* Needle tip + stainless nozzle + midnight-navy rotary pen barrel */}
              <div className="absolute bottom-0 left-0 -translate-x-1/2 flex flex-col items-center">
                <div className="h-8 w-3.5 rounded-t-[4px] rounded-b-[2px] border border-[#D4A857]/60 bg-[#0B1F3D] shadow-[0_6px_14px_rgba(6,20,43,0.75)]">
                  <div className="mt-1 h-[2px] w-full bg-[#EED084]" />
                  <div className="mt-3.5 h-2.5 w-full bg-gradient-to-r from-[#8F6426] via-[#EED084] to-[#D4A857]" />
                </div>
                <div
                  className="h-2.5 w-2 bg-gradient-to-b from-slate-200 to-slate-400"
                  style={{ clipPath: 'polygon(12% 0%, 88% 0%, 56% 100%, 44% 100%)' }}
                />
                <div className="h-1.5 w-[1.5px] bg-[#EED084]" />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
