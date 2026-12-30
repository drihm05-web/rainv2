import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Film, Image as ImageIcon } from 'lucide-react';
import {
  RSI_PROGRESSION_STAGES,
  type RsiStage,
  getRsiStageForProgress,
} from '../config/rsiProgression.ts';
import { BUSINESS_CONFIG } from '../config/business.ts';

export interface RsiRealProgressionProps {
  /** Optional object/blob URLs keyed by stage.id while testing raw uploads in AI Studio */
  overrideUrls?: Partial<Record<RsiStage['id'], string>>;
  useProdMedia?: boolean;
  /** Optional callback to open the studio Request Quote modal */
  onOpenBooking?: () => void;
}

export const RsiRealProgression: React.FC<RsiRealProgressionProps> = ({
  overrideUrls,
  useProdMedia = true,
  onOpenBooking,
}) => {
  const [p, setP] = useState(0);
  const [missingStages, setMissingStages] = useState<Partial<Record<RsiStage['id'], boolean>>>({});
  const videoEls = useRef<Partial<Record<RsiStage['id'], HTMLVideoElement | null>>>({});
  const rafRef = useRef<number | null>(null);

  const active = useMemo(() => getRsiStageForProgress(p), [p]);

  const syncVideoTimes = useCallback((progress: number) => {
    for (const stage of RSI_PROGRESSION_STAGES) {
      if (stage.kind !== 'video') continue;
      const el = videoEls.current[stage.id];
      if (!el || !Number.isFinite(el.duration) || el.duration <= 0) continue;
      const [start, end] = stage.range;
      const local = Math.min(1, Math.max(0, (progress - start) / Math.max(0.0001, end - start)));
      const target = local * Math.max(0, el.duration - 0.05);
      if (Math.abs(el.currentTime - target) > 0.05) {
        try {
          el.currentTime = target;
        } catch {
          // Ignore seek errors before video frame data is buffered on mobile Safari
        }
      }
    }
  }, []);

  useEffect(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = requestAnimationFrame(() => {
      syncVideoTimes(p);
      rafRef.current = null;
    });
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [p, syncVideoTimes]);

  const resolveSrc = useCallback(
    (stage: RsiStage) =>
      overrideUrls?.[stage.id] ?? (useProdMedia ? stage.prodSrc : stage.rawUploadName),
    [overrideUrls, useProdMedia]
  );

  // Clear missing flag when an override URL or media mode changes
  useEffect(() => {
    setMissingStages({});
  }, [overrideUrls, useProdMedia]);

  const markMissing = useCallback((id: RsiStage['id']) => {
    setMissingStages((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }, []);

  const clearMissing = useCallback((id: RsiStage['id']) => {
    setMissingStages((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const jumpToStage = (stage: RsiStage) => {
    const [start, end] = stage.range;
    const target = stage.id === 'print' ? 0 : Math.min(1, Number((start + (end - start) * 0.15).toFixed(3)));
    setP(target);
  };

  return (
    <section
      aria-label="RainSmiles Ink Real Session Progression"
      className="mx-auto w-full max-w-md rounded-2xl border border-[#c8a962]/30 bg-[#0b1224] p-4 text-[#f5efe2] shadow-[0_20px_50px_rgba(0,0,0,0.45)] sm:p-5"
    >
      {/* Top HUD */}
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <picture className="h-9 w-9 shrink-0">
            <source
              srcSet="/assets/rainsmiles-logo-44.webp 1x, /assets/rainsmiles-logo-88.webp 2x"
              type="image/webp"
            />
            <img
              src="/assets/rainsmiles-logo-88.png"
              alt={`${BUSINESS_CONFIG.brandName} logo`}
              width={36}
              height={36}
              decoding="async"
              className="h-full w-full rounded-full object-cover ring-1 ring-[#c8a962]/40"
            />
          </picture>
          <div>
            <div className="font-display text-xs font-semibold tracking-[0.2em] text-[#c8a962]">
              {BUSINESS_CONFIG.brandName.toUpperCase()}
            </div>
            <div className="text-[10px] tracking-[0.16em] text-[#f5efe2]/75">
              {BUSINESS_CONFIG.primaryTagline}
            </div>
          </div>
        </div>

        <div className="text-right">
          <span className="inline-block rounded-full border border-[#c8a962]/50 bg-[#070b16]/80 px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-[#c8a962]">
            p = {p.toFixed(2)}
          </span>
          <div className="mt-1 font-display text-2xl font-light leading-none tracking-[0.06em] text-[#f5efe2] tabular-nums sm:text-[1.75rem]">
            {active.timecode}
          </div>
          <div className="mt-1 text-[10px] font-medium tracking-[0.18em] text-[#c8a962]">
            {active.hudLabel}
          </div>
        </div>
      </header>

      {/* Locked aspect-[3/4] Media Viewport (GPU-composited opacity crossfades only) */}
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border border-[#c8a962]/30 bg-[#070b16]">
        {RSI_PROGRESSION_STAGES.map((stage) => {
          const visible = stage.id === active.id;
          const isMissing = Boolean(missingStages[stage.id]);
          const mediaCls = `absolute inset-0 h-full w-full object-cover transition-opacity duration-200 will-change-[opacity] ${
            visible && !isMissing ? 'z-10 opacity-100' : 'pointer-events-none z-0 opacity-0'
          }`;
          const src = resolveSrc(stage);

          return (
            <React.Fragment key={stage.id}>
              {stage.kind === 'video' ? (
                <video
                  ref={(node) => {
                    videoEls.current[stage.id] = node;
                  }}
                  src={src}
                  poster={stage.prodPoster}
                  muted
                  playsInline
                  preload="metadata"
                  aria-label={`${stage.hudLabel}: ${stage.summary}`}
                  onLoadedMetadata={() => {
                    clearMissing(stage.id);
                    syncVideoTimes(p);
                  }}
                  onError={() => markMissing(stage.id)}
                  className={mediaCls}
                />
              ) : (
                <img
                  src={src}
                  alt={stage.summary}
                  width={900}
                  height={1200}
                  decoding="async"
                  onLoad={() => clearMissing(stage.id)}
                  onError={() => markMissing(stage.id)}
                  className={mediaCls}
                />
              )}

              {/* Honest binding slot shown only when real studio media has not been placed yet */}
              {visible && isMissing && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#070b16] p-6 text-center transition-opacity duration-200 will-change-[opacity]">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-[#c8a962]/40 bg-[#0b1224] text-[#c8a962]">
                    {stage.kind === 'video' ? (
                      <Film className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <ImageIcon className="h-5 w-5" aria-hidden="true" />
                    )}
                  </div>
                  <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#c8a962]">
                    {stage.hudLabel} · {stage.timecode}
                  </p>
                  <p className="mt-2 max-w-[26ch] text-sm leading-relaxed text-[#f5efe2]/90">
                    {stage.summary}
                  </p>
                  <div className="mt-4 w-full rounded-lg border border-[#c8a962]/20 bg-[#0b1224]/90 p-3 text-left">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-[#c8a962]/85">
                      Media Slot Target
                    </p>
                    <p className="mt-0.5 break-all font-mono text-[11px] text-[#f5efe2]">
                      {stage.prodSrc}
                    </p>
                    <p className="mt-2 text-[10px] uppercase tracking-[0.14em] text-[#c8a962]/85">
                      Source Capture
                    </p>
                    <p className="mt-0.5 break-all font-mono text-[10px] text-[#f5efe2]/70">
                      {stage.rawUploadName}
                    </p>
                    <p className="mt-2 text-[11px] leading-snug text-[#f5efe2]/65">
                      {stage.cropNote}
                    </p>
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}

        {/* Radial #0b1224 edge mask */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 bg-[radial-gradient(circle_at_center,transparent_54%,rgba(11,18,36,0.82)_100%)]"
        />
      </div>

      {/* Stage Quick Jump Rail */}
      <nav aria-label="Session progression stages" className="mt-3 grid grid-cols-4 gap-1.5">
        {RSI_PROGRESSION_STAGES.map((stage) => {
          const isActive = stage.id === active.id;
          return (
            <button
              key={stage.id}
              type="button"
              onClick={() => jumpToStage(stage)}
              aria-current={isActive ? 'step' : undefined}
              className={`rounded-md border px-2 py-1.5 text-center transition-colors ${
                isActive
                  ? 'border-[#c8a962] bg-[#c8a962]/15 text-[#c8a962]'
                  : 'border-[#c8a962]/20 bg-[#070b16]/60 text-[#f5efe2]/70 hover:border-[#c8a962]/50 hover:text-[#f5efe2]'
              }`}
            >
              <span className="block text-[10px] font-semibold uppercase tracking-[0.12em]">
                {stage.shortLabel}
              </span>
              <span className="block font-mono text-[9px] tabular-nums opacity-75">
                {stage.timecode}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Scrubber & CTA Footer */}
      <div className="mt-3 rounded-xl border border-[#c8a962]/25 bg-[#070b16]/85 p-3">
        <div className="mb-2 flex items-baseline justify-between gap-2 text-xs">
          <span className="truncate text-[#f5efe2]/90">{active.summary}</span>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#c8a962]">
            {Math.round(p * 100)}%
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={p}
          onChange={(e) => setP(parseFloat(e.target.value))}
          aria-label="Tattoo session progression"
          className="h-1.5 w-full cursor-pointer accent-[#c8a962]"
        />

        {onOpenBooking && (
          <button
            type="button"
            onClick={onOpenBooking}
            className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-sm border border-[#c8a962]/60 bg-[#c8a962] px-4 py-2 text-xs font-semibold tracking-[0.1em] text-[#0b1224] transition-colors hover:bg-[#e2c67f]"
          >
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            REQUEST QUOTE
          </button>
        )}

        <p className="mt-2.5 text-[10px] leading-snug text-[#f5efe2]/60">
          General care walkthrough only — not a substitute for professional medical advice. Seek
          medical attention for spreading redness, worsening swelling, fever, or unusual discharge.
        </p>
      </div>
    </section>
  );
};

export const HealingVisualizer = RsiRealProgression;
