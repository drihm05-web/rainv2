import { useCallback, useEffect, useRef, useState } from 'react';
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

  const progressRef = useRef(0);
  const lastUiPRef = useRef(0);
  const playingRef = useRef(!reducedMotion);
  const scrollingRef = useRef(false);
  const completedRef = useRef(false);
  const isScrollAnchoredRef = useRef(false);
  const wasInsideTrackRef = useRef(false);
  const scrollAnchorRef = useRef(0);
  const pAnchorRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    playingRef.current = playing && !reducedMotion;
  }, [playing, reducedMotion]);

  useEffect(() => {
    if (reducedMotion) {
      playingRef.current = false;
      setPlaying(false);
      setMode('Paused');
    }
  }, [reducedMotion]);

  const commitUiProgress = useCallback((next: number, force = false) => {
    if (force || Math.abs(next - lastUiPRef.current) >= 0.005 || next === 0 || next >= 0.999) {
      lastUiPRef.current = next;
      setP(next);
    }
  }, []);

  useEffect(() => {
    if (!enableScrollScrub) return;

    const onScroll = () => {
      if (completedRef.current) return;
      const el = trackRef.current;
      if (!el) return;

      const stickyOffset = 64; // Matches sticky top-16 header height
      const rect = el.getBoundingClientRect();
      const stageHeight = Math.max(240, window.innerHeight - stickyOffset);
      const maxScroll = Math.max(1, el.offsetHeight - stageHeight);
      const scrolled = stickyOffset - rect.top;

      if (rect.top > stickyOffset + 48 || rect.bottom < stageHeight * 0.3) {
        isScrollAnchoredRef.current = false;
        return;
      }

      if (scrolled <= 2 && !wasInsideTrackRef.current) {
        return;
      }

      wasInsideTrackRef.current = true;
      const rawScrollP = Math.min(1, Math.max(0, scrolled / maxScroll));

      if (!isScrollAnchoredRef.current) {
        scrollAnchorRef.current = rawScrollP;
        pAnchorRef.current = progressRef.current;
        isScrollAnchoredRef.current = true;
      }

      let mappedP: number;
      if (rawScrollP >= scrollAnchorRef.current) {
        const denom = Math.max(0.0001, 1 - scrollAnchorRef.current);
        mappedP =
          pAnchorRef.current +
          ((rawScrollP - scrollAnchorRef.current) / denom) * (1 - pAnchorRef.current);
      } else {
        const denom = Math.max(0.0001, scrollAnchorRef.current);
        mappedP = (rawScrollP / denom) * pAnchorRef.current;
      }
      mappedP = Math.min(1, Math.max(0, mappedP));

      progressRef.current = mappedP;
      if (mappedP >= 0.999) {
        completedRef.current = true;
      }

      playingRef.current = false;
      setPlaying(false);
      setMode(mappedP >= 0.999 ? 'Paused' : 'Scroll Scrub');
      commitUiProgress(mappedP, true);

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
  }, [trackRef, enableScrollScrub, commitUiProgress]);

  const stepAutoPlay = useCallback(
    (dt: number) => {
      if (!playingRef.current || reducedMotion || scrollingRef.current) return;
      const next = progressRef.current + dt / 42;
      if (next >= 1) {
        progressRef.current = 1;
        completedRef.current = true;
        playingRef.current = false;
        setPlaying(false);
        setMode('Paused');
        commitUiProgress(1, true);
        return;
      }
      progressRef.current = next;
      commitUiProgress(next, false);
    },
    [reducedMotion, commitUiProgress]
  );

  const togglePlaying = useCallback(() => {
    if (reducedMotion) return;
    isScrollAnchoredRef.current = false;
    if (!playingRef.current) {
      if (completedRef.current || progressRef.current >= 0.999) {
        completedRef.current = false;
        progressRef.current = 0;
        commitUiProgress(0, true);
      }
      playingRef.current = true;
      setPlaying(true);
      setMode('Auto-Play');
    } else {
      playingRef.current = false;
      setPlaying(false);
      setMode('Paused');
      commitUiProgress(progressRef.current, true);
    }
  }, [reducedMotion, commitUiProgress]);

  const scrubTo = useCallback(
    (next: number) => {
      const clamped = Math.min(1, Math.max(0, next));
      isScrollAnchoredRef.current = false;
      completedRef.current = clamped >= 0.999;
      progressRef.current = clamped;
      playingRef.current = false;
      setPlaying(false);
      setMode('Scrubbed');
      commitUiProgress(clamped, true);
    },
    [commitUiProgress]
  );

  const stencilPeel = Math.min(1, Math.max(0, p / 0.19));
  const stencilResidualAlpha =
    p < 0.55 ? 0.78 : Math.max(0.08, 0.78 - (p - 0.55) * 1.5);

  return {
    p,
    playing,
    mode,
    progressRef,
    playingRef,
    stepAutoPlay,
    setPlaying,
    togglePlaying,
    scrubTo,
    stencilPeel,
    stencilResidualAlpha,
  };
}
