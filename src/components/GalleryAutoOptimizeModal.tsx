import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FastForward,
  Loader2,
  Pause,
  Play,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { uploadAdminMedia } from '../services/bookingApi.ts';
import type { PortfolioEntry } from '../types/cms.ts';
import {
  adaptiveEnhanceImage,
  formatAdaptiveSummary,
  type AdaptiveEnhanceResult,
} from '../utils/adaptiveEnhance.ts';

interface GalleryAutoOptimizeModalProps {
  items: PortfolioEntry[];
  onSaveItemImage: (itemId: string, uploadedUrl: string) => Promise<void>;
  onSaveBatchItemImages?: (updates: Array<{ itemId: string; uploadedUrl: string }>) => Promise<void>;
  onClose: () => void;
}

type ItemPhase = 'idle' | 'fetching' | 'analyzing' | 'review' | 'saving' | 'publishing' | 'done';

interface ActivePreview {
  item: PortfolioEntry;
  beforeUrl: string;
  beforeBytes: number;
  enhanced: AdaptiveEnhanceResult;
}

function isOptimizableUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  // Only process same-origin /api/media/ assets or inline data:image/ URIs
  return trimmed.startsWith('/api/media/') || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(trimmed);
}

function formatKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  return `${Math.round(bytes / 1024)} KB`;
}

export function GalleryAutoOptimizeModal({
  items,
  onSaveItemImage,
  onSaveBatchItemImages,
  onClose,
}: GalleryAutoOptimizeModalProps) {
  // Snapshot eligible items when modal opens so saving doesn't shift indices
  const [queue] = useState<PortfolioEntry[]>(() =>
    items.filter((i) => isOptimizableUrl(i.imageUrl))
  );
  const [skippedExternalCount] = useState<number>(
    () => items.filter((i) => !isOptimizableUrl(i.imageUrl)).length
  );

  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<ItemPhase>('idle');
  const [preview, setPreview] = useState<ActivePreview | null>(null);
  const [previewMode, setPreviewMode] = useState<'after' | 'before'>('after');
  const [autoMode, setAutoMode] = useState(false);
  const [paused, setPaused] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [logLines, setLogLines] = useState<Array<{ id: string; label: string; detail: string; tone: 'ok' | 'skip' | 'err' }>>([]);

  const cancelledRef = useRef(false);
  const pausedRef = useRef(false);
  const autoModeRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeBeforeUrlRef = useRef<string | null>(null);
  const pendingSavesRef = useRef<Array<{ itemId: string; uploadedUrl: string }>>([]);
  const prefetchRef = useRef<{ url: string; promise: Promise<Blob> } | null>(null);

  pausedRef.current = paused;
  autoModeRef.current = autoMode;

  const revokeActiveBeforeUrl = () => {
    if (activeBeforeUrlRef.current && activeBeforeUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(activeBeforeUrlRef.current);
    }
    activeBeforeUrlRef.current = null;
  };

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
      abortRef.current?.abort();
      revokeActiveBeforeUrl();
    };
  }, []);

  const appendLog = (id: string, label: string, detail: string, tone: 'ok' | 'skip' | 'err') => {
    setLogLines((prev) => [{ id: `${id}-${Date.now()}`, label, detail, tone }, ...prev].slice(0, 12));
  };

  const fetchAndAnalyze = async (idx: number): Promise<ActivePreview | null> => {
    const item = queue[idx];
    if (!item || cancelledRef.current) return null;

    revokeActiveBeforeUrl();
    setPreview(null);
    setStatusError(null);
    setPhase('fetching');

    if (!abortRef.current || abortRef.current.signal.aborted) {
      abortRef.current = new AbortController();
    }
    const controller = abortRef.current;

    try {
      let blob: Blob;
      const prefetched = prefetchRef.current;
      prefetchRef.current = null;
      if (prefetched && prefetched.url === item.imageUrl) {
        blob = await prefetched.promise;
      } else {
        const res = await fetch(item.imageUrl, {
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading stored image`);
        }
        blob = await res.blob();
      }
      if (cancelledRef.current) return null;
      if (!blob.type.startsWith('image/')) {
        throw new Error('Stored file is not a valid image');
      }

      // Prefetch only network bytes for the next image while current canvas work runs
      // (keeps peak decoded Image/Canvas memory strictly at 1 photo for iPhone safety)
      const nextItem = queue[idx + 1];
      if (nextItem && nextItem.imageUrl.startsWith('/api/media/') && !cancelledRef.current) {
        const nextPromise = fetch(nextItem.imageUrl, {
          credentials: 'same-origin',
          signal: controller.signal,
        }).then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} loading stored image`);
          return r.blob();
        });
        nextPromise.catch(() => {});
        prefetchRef.current = { url: nextItem.imageUrl, promise: nextPromise };
      }

      const beforeUrl = URL.createObjectURL(blob);
      activeBeforeUrlRef.current = beforeUrl;

      setPhase('analyzing');
      // Yield one frame so progress UI updates cleanly on iPhone Safari
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      if (cancelledRef.current) {
        revokeActiveBeforeUrl();
        return null;
      }

      const enhanced = await adaptiveEnhanceImage(blob, {
        maxWidth: 1200,
        jpegQuality: 0.84,
      });
      if (cancelledRef.current) {
        revokeActiveBeforeUrl();
        return null;
      }

      const nextPreview: ActivePreview = {
        item,
        beforeUrl,
        beforeBytes: blob.size,
        enhanced,
      };
      setPreview(nextPreview);
      setPreviewMode('after');
      return nextPreview;
    } catch (err) {
      if (cancelledRef.current || (err instanceof DOMException && err.name === 'AbortError')) {
        return null;
      }
      setFailedCount((c) => c + 1);
      appendLog(
        item.id,
        item.title || 'Portfolio piece',
        err instanceof Error ? err.message : 'Unable to analyze image',
        'err'
      );
      setStatusError(err instanceof Error ? err.message : 'Unable to analyze image.');
      return null;
    }
  };

  const flushPendingSaves = async (): Promise<boolean> => {
    const batch = pendingSavesRef.current;
    if (batch.length === 0 || !onSaveBatchItemImages) return true;
    pendingSavesRef.current = [];
    setPhase('publishing');
    setStatusError(null);
    try {
      await onSaveBatchItemImages(batch);
      return true;
    } catch (err) {
      pendingSavesRef.current = batch;
      const msg =
        err instanceof Error ? err.message : 'Failed to publish optimized gallery batch.';
      setStatusError(msg);
      return false;
    }
  };

  const commitEnhanced = async (active: ActivePreview): Promise<boolean> => {
    setPhase('saving');
    setStatusError(null);
    try {
      const slug =
        active.item.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 40) || active.item.id;
      const uploadRes = await uploadAdminMedia(active.enhanced.dataUrl, `${slug}-opt.jpg`);
      if (cancelledRef.current) return false;
      if (onSaveBatchItemImages) {
        pendingSavesRef.current = [
          ...pendingSavesRef.current.filter((entry) => entry.itemId !== active.item.id),
          { itemId: active.item.id, uploadedUrl: uploadRes.url },
        ];
      } else {
        await onSaveItemImage(active.item.id, uploadRes.url);
      }
      setSavedCount((c) => c + 1);
      appendLog(
        active.item.id,
        active.item.title || 'Portfolio piece',
        `Optimized · ${formatAdaptiveSummary(active.enhanced.stats)} (${formatKb(active.beforeBytes)} → ${formatKb(active.enhanced.stats.outputBytes)})`,
        'ok'
      );
      return true;
    } catch (err) {
      setFailedCount((c) => c + 1);
      const msg = err instanceof Error ? err.message : 'Failed to save optimized image.';
      setStatusError(msg);
      appendLog(active.item.id, active.item.title || 'Portfolio piece', msg, 'err');
      return false;
    }
  };

  const advanceTo = async (nextIdx: number) => {
    if (cancelledRef.current) return;
    if (nextIdx >= queue.length) {
      revokeActiveBeforeUrl();
      prefetchRef.current = null;
      const publishedOk = await flushPendingSaves();
      setPreview(null);
      setAutoMode(false);
      setPaused(false);
      setPhase(publishedOk ? 'done' : 'review');
      return;
    }

    setIndex(nextIdx);
    const analyzed = await fetchAndAnalyze(nextIdx);
    if (cancelledRef.current) return;

    if (!analyzed) {
      if (autoModeRef.current && !pausedRef.current) {
        await advanceTo(nextIdx + 1);
      } else {
        if (pausedRef.current) {
          await flushPendingSaves();
        }
        setPhase('review');
      }
      return;
    }

    if (autoModeRef.current && !pausedRef.current) {
      // Skip saving if already well balanced and already reasonably sized
      if (
        analyzed.enhanced.stats.alreadyBalanced &&
        analyzed.beforeBytes <= analyzed.enhanced.stats.outputBytes * 1.05
      ) {
        setSkippedCount((c) => c + 1);
        appendLog(
          analyzed.item.id,
          analyzed.item.title || 'Portfolio piece',
          'Already well balanced — kept original',
          'skip'
        );
        await advanceTo(nextIdx + 1);
        return;
      }
      await commitEnhanced(analyzed);
      if (!cancelledRef.current && !pausedRef.current && autoModeRef.current) {
        await advanceTo(nextIdx + 1);
      } else if (!cancelledRef.current) {
        await flushPendingSaves();
        setPhase('review');
      }
      return;
    }

    setPhase('review');
  };

  const handleStartReview = () => {
    if (queue.length === 0) return;
    setAutoMode(false);
    setPaused(false);
    void advanceTo(index);
  };

  const handleStartAuto = () => {
    if (queue.length === 0) return;
    setAutoMode(true);
    setPaused(false);
    autoModeRef.current = true;
    pausedRef.current = false;

    if (phase === 'review' && preview) {
      void (async () => {
        if (!preview.enhanced.stats.alreadyBalanced) {
          await commitEnhanced(preview);
        } else {
          setSkippedCount((c) => c + 1);
          appendLog(
            preview.item.id,
            preview.item.title || 'Portfolio piece',
            'Already well balanced — kept original',
            'skip'
          );
        }
        if (!cancelledRef.current && !pausedRef.current) {
          await advanceTo(index + 1);
        }
      })();
      return;
    }
    void advanceTo(index);
  };

  const handlePauseToggle = () => {
    if (paused) {
      setPaused(false);
      pausedRef.current = false;
      if (autoMode && phase === 'review') {
        void advanceTo(index + 1);
      }
    } else {
      setPaused(true);
      pausedRef.current = true;
    }
  };

  const handleCancel = async () => {
    if (phase === 'publishing') return;
    cancelledRef.current = true;
    abortRef.current?.abort();
    prefetchRef.current = null;
    revokeActiveBeforeUrl();
    setAutoMode(false);
    setPaused(false);
    if (pendingSavesRef.current.length > 0 && onSaveBatchItemImages) {
      await flushPendingSaves();
    }
    onClose();
  };

  const handleConfirmCurrent = async () => {
    if (!preview || phase !== 'review') return;
    const ok = await commitEnhanced(preview);
    if (ok && !cancelledRef.current) {
      await advanceTo(index + 1);
    } else {
      setPhase('review');
    }
  };

  const handleSkipCurrent = () => {
    const item = queue[index];
    if (item) {
      setSkippedCount((c) => c + 1);
      appendLog(item.id, item.title || 'Portfolio piece', 'Skipped by admin', 'skip');
    }
    void advanceTo(index + 1);
  };

  const completed = savedCount + skippedCount + failedCount;
  const pct = queue.length > 0 ? Math.min(100, Math.round((completed / queue.length) * 100)) : 100;
  const isBusy = phase === 'fetching' || phase === 'analyzing' || phase === 'saving' || phase === 'publishing';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Auto-Optimize Existing Gallery"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden border border-[#D4A857]/40 bg-[#0B1F3D] shadow-2xl sm:rounded-sm">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#D4A857]/25 bg-[#06142B] px-4 py-3.5 sm:px-5">
          <div>
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[#D4A857]" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-[#EED084] sm:text-base">
                Auto-Optimize Existing Gallery
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] text-[#C7B897]">
              Processes one photo at a time on your device (iPhone-safe) — zero external APIs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCancel()}
            disabled={phase === 'publishing'}
            aria-label="Close optimizer"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-[#D4A857]/30 text-[#C7B897] hover:border-[#EED084] hover:text-[#F6EFE0] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {queue.length === 0 ? (
            <div className="border border-[#D4A857]/20 bg-[#06142B] p-6 text-center text-xs text-[#C7B897]">
              No stored gallery images found in <code>/api/media/</code> to optimize.
            </div>
          ) : (
            <>
              {/* Progress Bar */}
              <div className="space-y-2 border border-[#D4A857]/20 bg-[#06142B] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[#EED084]">
                    {completed} / {queue.length} processed ({pct}%)
                  </span>
                  <span className="text-[11px] text-[#C7B897]">
                    {savedCount} saved · {skippedCount} skipped
                    {failedCount > 0 ? ` · ${failedCount} failed` : ''}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#0B1F3D]">
                  <div
                    className="h-full rounded-full bg-[#D4A857] transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {skippedExternalCount > 0 && (
                  <p className="text-[10px] text-[#C7B897]/80">
                    Skipping {skippedExternalCount} external URL item(s) outside <code>/api/media/</code>.
                  </p>
                )}
              </div>

              {/* Idle start panel */}
              {phase === 'idle' && (
                <div className="space-y-4 border border-[#D4A857]/25 bg-[#06142B]/80 p-5 text-center">
                  <p className="text-xs text-[#F6EFE0]">
                    Found <strong>{queue.length}</strong> stored portfolio{' '}
                    {queue.length === 1 ? 'image' : 'images'} ready for adaptive histogram,
                    contrast, gamma, white balance, and edge-aware sharpening.
                  </p>
                  <p className="text-[11px] text-[#C7B897]">
                    Review each Before/After preview one by one, or auto-process and save with
                    Pause &amp; Cancel controls at any time.
                  </p>
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                    <button
                      type="button"
                      onClick={handleStartReview}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
                    >
                      <Eye className="h-4 w-4" aria-hidden="true" />
                      Review One by One
                    </button>
                    <button
                      type="button"
                      onClick={handleStartAuto}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-sm border border-[#D4A857]/50 bg-[#0B1F3D] px-5 py-2.5 text-xs font-semibold text-[#EED084] hover:border-[#EED084]"
                    >
                      <FastForward className="h-4 w-4" aria-hidden="true" />
                      Auto-Process &amp; Save All
                    </button>
                  </div>
                </div>
              )}

              {/* Busy Indicator */}
              {isBusy && (
                <div className="flex items-center gap-3 border border-[#D4A857]/25 bg-[#06142B] px-4 py-3 text-xs text-[#EED084]">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                  <span>
                    {phase === 'fetching' && `Fetching "${queue[index]?.title || 'image'}" (${index + 1}/${queue.length})…`}
                    {phase === 'analyzing' && `Analyzing histogram & enhancing "${queue[index]?.title || 'image'}"…`}
                    {phase === 'saving' && `Uploading optimized JPEG for "${queue[index]?.title || 'image'}"…`}
                    {phase === 'publishing' && 'Publishing optimized gallery updates live…'}
                  </span>
                </div>
              )}

              {statusError && (
                <div role="alert" className="flex items-center gap-2 border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3.5 py-2.5 text-xs text-[#F6EFE0]">
                  <AlertCircle className="h-4 w-4 shrink-0 text-[#F43F5E]" aria-hidden="true" />
                  {statusError}
                </div>
              )}

              {/* Before / After Preview */}
              {preview && phase !== 'done' && (
                <div className="space-y-3 border border-[#D4A857]/25 bg-[#06142B] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[#F6EFE0]">
                        {preview.item.title || 'Portfolio Piece'}
                      </p>
                      <p className="text-[11px] text-[#C7B897]">
                        {formatAdaptiveSummary(preview.enhanced.stats)} ·{' '}
                        {formatKb(preview.beforeBytes)} → {formatKb(preview.enhanced.stats.outputBytes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewMode((m) => (m === 'after' ? 'before' : 'after'))}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-sm border border-[#D4A857]/55 bg-[#0B1F3D] px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#EED084] hover:border-[#EED084] sm:hidden"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      {previewMode === 'after' ? 'Showing After' : 'Showing Before'}
                    </button>
                  </div>

                  {/* Mobile single-toggle preview */}
                  <div className="relative aspect-[4/3] w-full overflow-hidden border border-[#D4A857]/20 bg-[#040D1C] sm:hidden">
                    <img
                      src={previewMode === 'after' ? preview.enhanced.dataUrl : preview.beforeUrl}
                      alt={preview.item.alt}
                      className="h-full w-full object-contain"
                    />
                    <span className="absolute left-2 top-2 rounded-sm border border-[#D4A857]/50 bg-[#06142B]/90 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#EED084]">
                      {previewMode === 'after' ? 'After' : 'Before'}
                    </span>
                  </div>

                  {/* Desktop side-by-side comparison */}
                  <div className="hidden gap-3 sm:grid sm:grid-cols-2">
                    <div className="relative aspect-[4/3] overflow-hidden border border-[#D4A857]/20 bg-[#040D1C]">
                      <img
                        src={preview.beforeUrl}
                        alt={`Before optimization: ${preview.item.alt}`}
                        className="h-full w-full object-contain"
                      />
                      <span className="absolute left-2 top-2 rounded-sm border border-[#D4A857]/40 bg-[#06142B]/90 px-2 py-0.5 font-mono text-[10px] uppercase text-[#C7B897]">
                        Before
                      </span>
                    </div>
                    <div className="relative aspect-[4/3] overflow-hidden border border-[#D4A857]/45 bg-[#040D1C]">
                      <img
                        src={preview.enhanced.dataUrl}
                        alt={`After optimization: ${preview.item.alt}`}
                        className="h-full w-full object-contain"
                      />
                      <span className="absolute left-2 top-2 rounded-sm border border-emerald-500/50 bg-[#06142B]/90 px-2 py-0.5 font-mono text-[10px] uppercase text-emerald-300">
                        After
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Completion Summary */}
              {phase === 'done' && (
                <div className="space-y-2 border border-emerald-500/40 bg-emerald-500/10 p-5 text-center">
                  <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-400" aria-hidden="true" />
                  <p className="font-display text-sm font-semibold text-emerald-200">
                    Gallery Optimization Complete
                  </p>
                  <p className="text-xs text-[#F6EFE0]">
                    {savedCount} optimized &amp; saved · {skippedCount} skipped
                    {failedCount > 0 ? ` · ${failedCount} failed` : ''}
                  </p>
                </div>
              )}

              {/* Recent Activity Log */}
              {logLines.length > 0 && (
                <ul className="max-h-36 space-y-1.5 overflow-y-auto border border-[#D4A857]/15 bg-[#06142B]/70 p-3 text-[11px]">
                  {logLines.map((line) => (
                    <li key={line.id} className="flex items-start justify-between gap-2">
                      <span className="font-medium text-[#F6EFE0]">{line.label}</span>
                      <span
                        className={`text-right ${
                          line.tone === 'ok'
                            ? 'text-emerald-300'
                            : line.tone === 'err'
                              ? 'text-[#F43F5E]'
                              : 'text-[#C7B897]'
                        }`}
                      >
                        {line.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D4A857]/25 bg-[#06142B] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            {phase !== 'idle' && phase !== 'done' && (
              <>
                {autoMode ? (
                  <button
                    type="button"
                    onClick={handlePauseToggle}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-[#D4A857]/45 px-3.5 py-2 text-xs font-medium text-[#EED084] hover:border-[#EED084]"
                  >
                    {paused ? (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        Pause
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartAuto}
                    disabled={isBusy}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-[#D4A857]/45 px-3.5 py-2 text-xs font-medium text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
                  >
                    <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                    Auto-Save Remaining
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => void handleCancel()}
              disabled={phase === 'publishing'}
              className="inline-flex min-h-[42px] items-center rounded-sm border border-[#D4A857]/25 px-3.5 py-2 text-xs text-[#C7B897] hover:border-[#F43F5E]/50 hover:text-[#F43F5E] disabled:opacity-50"
            >
              {phase === 'done' ? 'Close' : 'Cancel'}
            </button>
          </div>

          {phase === 'review' && (
            <div className="flex w-full items-center gap-2 sm:w-auto">
              {preview ? (
                <>
                  <button
                    type="button"
                    onClick={handleSkipCurrent}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-sm border border-[#D4A857]/35 px-4 py-2 text-xs text-[#C7B897] hover:border-[#EED084] hover:text-[#F6EFE0] sm:flex-none"
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmCurrent()}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-sm bg-[#D4A857] px-5 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084] sm:flex-none"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Save &amp; Next
                  </button>
                </>
              ) : pendingSavesRef.current.length > 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    void (async () => {
                      const ok = await flushPendingSaves();
                      if (ok) setPhase('done');
                    })()
                  }
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-sm bg-[#D4A857] px-5 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084] sm:flex-none"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Retry Publish ({pendingSavesRef.current.length})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSkipCurrent}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-sm border border-[#D4A857]/35 px-4 py-2 text-xs text-[#C7B897] hover:border-[#EED084] hover:text-[#F6EFE0] sm:flex-none"
                >
                  Skip to Next
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
