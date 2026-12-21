import { useEffect, useRef, useState } from 'react';
import type React from 'react';

export type TimelineMode = 'Auto-Play' | 'Paused' | 'Scroll Scrub' | 'Scrubbed';

export function useHealingTimeline(
  trackRef: React.RefObject<HTMLElement | null>,
  options?: { enableScrollScrub?: boolean; reducedMotion?: boolean }
) {
  const enableScrollScrub = options?.enableScrollScrub ?? true;
  const reducedMotion = options?.reducedMotion ?? false;

  const [p, setP] = useState(0);
  const [playing, setPlaying] = useState(!reducedMotion);
  const [mode, setMode] = useState<TimelineMode>(reducedMotion ? 'Paused' : 'Auto-Play');
  const scrollingRef = useRef(false);
  const completedRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (reducedMotion) {
      setPlaying(false);
      setMode('Paused');
    }
  }, [reducedMotion]);

  useEffect(() => {
    if (!enableScrollScrub) return;

    const onScroll = () => {
      if (completedRef.current) return;
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const maxScroll = Math.max(1, el.offsetHeight - window.innerHeight);
      if (rect.top > window.innerHeight * 0.15 || rect.bottom < 0) return;

      const nextP = Math.min(1, Math.max(0, -rect.top / maxScroll));
      setP(nextP);
      if (nextP >= 0.999) {
        completedRef.current = true;
      }
      setPlaying(false);
      setMode(nextP >= 0.999 ? 'Paused' : 'Scroll Scrub');
      scrollingRef.current = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        scrollingRef.current = false;
      }, 180);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [trackRef, enableScrollScrub]);

  useEffect(() => {
    if (!playing || reducedMotion) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!scrollingRef.current) {
        setP((prev) => {
          const next = prev + dt / 42;
          if (next >= 1) {
            completedRef.current = true;
            setPlaying(false);
            setMode('Paused');
            return 1;
          }
          return next;
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, reducedMotion]);

  const togglePlaying = () => {
    if (reducedMotion) return;
    if (!playing) {
      if (completedRef.current || p >= 0.999) {
        completedRef.current = false;
        setP(0);
      }
      setPlaying(true);
      setMode('Auto-Play');
    } else {
      setPlaying(false);
      setMode('Paused');
    }
  };

  const scrubTo = (next: number) => {
    const clamped = Math.min(1, Math.max(0, next));
    completedRef.current = clamped >= 0.999;
    setPlaying(false);
    setMode('Scrubbed');
    setP(clamped);
  };

  // p in [0, 0.19]: white thermal sheet presses & peels, violet stencil stays on skin
  const stencilPeel = Math.min(1, Math.max(0, p / 0.19));
  const stencilResidualAlpha =
    p < 0.55 ? 0.78 : Math.max(0.08, 0.78 - (p - 0.55) * 1.5);

  return {
    p,
    playing,
    mode,
    setPlaying,
    togglePlaying,
    scrubTo,
    stencilPeel,
    stencilResidualAlpha,
  };
}
