import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Loader2,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { requestAiCaption, uploadAdminMedia } from '../services/bookingApi.ts';
import type { PortfolioEntry } from '../types/cms.ts';
import {
  adaptiveEnhanceImage,
  formatAdaptiveSummary,
  resizeRawToJpeg,
  type AdaptiveEnhanceStats,
} from '../utils/adaptiveEnhance.ts';

type BulkStage = 'queued' | 'compressing' | 'uploading' | 'captioning' | 'ready' | 'error';

interface BulkItemDraft {
  localId: string;
  originalName: string;
  originalFile: File;
  previewUrl: string;
  stage: BulkStage;
  error?: string;
  /** Currently selected URL to publish */
  imageUrl?: string;
  enhancedDataUrl?: string;
  enhancedUploadedUrl?: string;
  rawDataUrl?: string;
  rawUploadedUrl?: string;
  enhanceStats?: AdaptiveEnhanceStats;
  previewMode: 'after' | 'before';
  skipEnhance: boolean;
  switchingVersion?: boolean;
  usedFallback?: boolean;
  title: string;
  category: string;
  alt: string;
  description: string;
}

interface BulkPortfolioUploadPanelProps {
  categories: string[];
  defaultArtist?: string;
  onPublishBatch: (items: PortfolioEntry[]) => Promise<void>;
  onClose?: () => void;
}

const MAX_BULK_WIDTH = 1600;
const BULK_JPEG_QUALITY = 0.85;
const CONCURRENCY = 2;

function makeBulkId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const STAGE_META: Record<
  BulkStage,
  { label: string; step: number; tone: string }
> = {
  queued: { label: 'Waiting', step: 0, tone: 'text-[#C7B897] border-[#D4A857]/25 bg-[#06142B]' },
  compressing: { label: 'Optimizing', step: 1, tone: 'text-[#EED084] border-[#D4A857]/45 bg-[#D4A857]/10' },
  uploading: { label: 'Uploading', step: 2, tone: 'text-[#EED084] border-[#D4A857]/45 bg-[#D4A857]/10' },
  captioning: { label: 'Generating SEO', step: 3, tone: 'text-[#EED084] border-[#D4A857]/55 bg-[#D4A857]/15' },
  ready: { label: 'Ready', step: 4, tone: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  error: { label: 'Failed', step: 0, tone: 'text-[#F43F5E] border-[#F43F5E]/40 bg-[#F43F5E]/10' },
};

const STAGE_STEPS = ['Optimizing', 'Uploading', 'Generating SEO', 'Ready'];

export function BulkPortfolioUploadPanel({
  categories,
  defaultArtist = 'RainSmiles',
  onPublishBatch,
  onClose,
}: BulkPortfolioUploadPanelProps) {
  const safeCategories = Array.from(
    new Set(['Main', ...categories.map((c) => c.trim()).filter(Boolean)])
  );
  const defaultCategory = safeCategories.includes('Main') ? 'Main' : safeCategories[0]!;

  const [items, setItems] = useState<BulkItemDraft[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelSuccess, setPanelSuccess] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const itemsRef = useRef<BulkItemDraft[]>([]);
  itemsRef.current = items;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const item of itemsRef.current) {
        if (item.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  const updateItem = (localId: string, patch: Partial<BulkItemDraft>) => {
    if (!mountedRef.current || cancelledIdsRef.current.has(localId)) return;
    setItems((prev) =>
      prev.map((entry) => (entry.localId === localId ? { ...entry, ...patch } : entry))
    );
  };

  const processSingleFile = async (localId: string, file: File) => {
    if (cancelledIdsRef.current.has(localId)) return;
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'tattoo-piece';
    const fileName = `${baseName}.jpg`;

    try {
      // 1. Resize + Adaptive Canvas Enhancement -> iPhone-safe JPEG (quality 0.85, max 1600px)
      updateItem(localId, { stage: 'compressing', error: undefined });
      const enhanced = await adaptiveEnhanceImage(file, {
        maxWidth: MAX_BULK_WIDTH,
        jpegQuality: BULK_JPEG_QUALITY,
      });
      if (cancelledIdsRef.current.has(localId)) return;

      // 2. Upload enhanced JPEG via existing media endpoint
      updateItem(localId, {
        stage: 'uploading',
        enhancedDataUrl: enhanced.dataUrl,
        enhanceStats: enhanced.stats,
        previewMode: 'after',
      });
      const uploadRes = await uploadAdminMedia(enhanced.dataUrl, fileName);
      if (cancelledIdsRef.current.has(localId)) return;

      // 3. Call Cloudflare Workers AI endpoint for SEO metadata
      updateItem(localId, {
        stage: 'captioning',
        imageUrl: uploadRes.url,
        enhancedUploadedUrl: uploadRes.url,
      });
      const caption = await requestAiCaption(enhanced.dataUrl, safeCategories, fileName);
      if (cancelledIdsRef.current.has(localId)) return;

      updateItem(localId, {
        stage: 'ready',
        imageUrl: uploadRes.url,
        enhancedUploadedUrl: uploadRes.url,
        title: caption.title,
        category: safeCategories.includes(caption.category)
          ? caption.category
          : defaultCategory,
        alt: caption.alt,
        description: caption.description,
        usedFallback: Boolean(caption.fallback),
      });
    } catch (err) {
      updateItem(localId, {
        stage: 'error',
        error: err instanceof Error ? err.message : 'Unable to process this photo.',
      });
    }
  };

  const runQueue = async (jobs: Array<{ localId: string; file: File }>) => {
    let cursor = 0;
    const worker = async () => {
      while (cursor < jobs.length) {
        const job = jobs[cursor++];
        if (!job) break;
        await processSingleFile(job.localId, job.file);
      }
    };
    const count = Math.min(CONCURRENCY, jobs.length);
    await Promise.all(Array.from({ length: count }, () => worker()));
  };

  const handleFilesSelected = (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0) return;

    setPanelError(null);
    setPanelSuccess(null);

    const imageFiles = fileList.filter(
      (f) => !f.type || f.type.startsWith('image/')
    );
    if (imageFiles.length === 0) {
      setPanelError('Please choose one or more image files.');
      return;
    }

    const jobs: Array<{ localId: string; file: File }> = [];
    const newDrafts: BulkItemDraft[] = imageFiles.map((file) => {
      const localId = makeBulkId('bulk');
      jobs.push({ localId, file });
      return {
        localId,
        originalName: file.name,
        originalFile: file,
        previewUrl: URL.createObjectURL(file),
        stage: 'queued',
        previewMode: 'before',
        skipEnhance: false,
        title: 'Custom Tattoo Artwork',
        category: defaultCategory,
        alt: 'Custom tattoo design by RainSmiles Ink Midrand',
        description: '',
      };
    });

    setItems((prev) => [...newDrafts, ...prev]);
    void runQueue(jobs);
  };

  const handleToggleSkipEnhance = async (localId: string, skip: boolean) => {
    const current = itemsRef.current.find((i) => i.localId === localId);
    if (!current || current.stage !== 'ready') return;

    if (!skip) {
      // Switch back to the already-uploaded enhanced version
      updateItem(localId, {
        skipEnhance: false,
        previewMode: 'after',
        imageUrl: current.enhancedUploadedUrl || current.imageUrl,
        switchingVersion: false,
        error: undefined,
      });
      return;
    }

    // Switching to raw original JPEG (reuse if already encoded/uploaded)
    if (current.rawUploadedUrl) {
      updateItem(localId, {
        skipEnhance: true,
        previewMode: 'before',
        imageUrl: current.rawUploadedUrl,
        switchingVersion: false,
        error: undefined,
      });
      return;
    }

    updateItem(localId, {
      skipEnhance: true,
      previewMode: 'before',
      switchingVersion: true,
      error: undefined,
    });

    try {
      const baseName = current.originalName.replace(/\.[^.]+$/, '') || 'tattoo-piece';
      const rawDataUrl =
        current.rawDataUrl ||
        (
          await resizeRawToJpeg(current.originalFile, {
            maxWidth: MAX_BULK_WIDTH,
            jpegQuality: BULK_JPEG_QUALITY,
          })
        ).dataUrl;
      if (cancelledIdsRef.current.has(localId)) return;

      const uploadRes = await uploadAdminMedia(rawDataUrl, `${baseName}-raw.jpg`);
      if (cancelledIdsRef.current.has(localId)) return;

      const latest = itemsRef.current.find((i) => i.localId === localId);
      updateItem(localId, {
        rawDataUrl,
        rawUploadedUrl: uploadRes.url,
        imageUrl: latest?.skipEnhance ? uploadRes.url : latest?.enhancedUploadedUrl || uploadRes.url,
        switchingVersion: false,
      });
    } catch (err) {
      updateItem(localId, {
        skipEnhance: false,
        previewMode: 'after',
        switchingVersion: false,
        error:
          err instanceof Error
            ? `Could not switch to raw original: ${err.message}`
            : 'Could not switch to raw original.',
      });
    }
  };

  const handleRemove = (localId: string) => {
    cancelledIdsRef.current.add(localId);
    setItems((prev) => {
      const target = prev.find((i) => i.localId === localId);
      if (target?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((i) => i.localId !== localId);
    });
  };

  const handleClearAll = () => {
    for (const item of items) {
      cancelledIdsRef.current.add(item.localId);
      if (item.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
    setItems([]);
    setPanelError(null);
    setPanelSuccess(null);
  };

  const readyItems = items.filter((i) => i.stage === 'ready' && i.imageUrl);
  const switchingCount = items.filter((i) => i.switchingVersion).length;
  const processingCount = items.filter((i) =>
    ['queued', 'compressing', 'uploading', 'captioning'].includes(i.stage)
  ).length;
  const errorCount = items.filter((i) => i.stage === 'error').length;

  const handlePublishAll = async () => {
    if (readyItems.length === 0 || publishing || switchingCount > 0) return;
    setPublishing(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const entries: PortfolioEntry[] = readyItems.map((item) => {
        const finalCategory = safeCategories.includes(item.category.trim())
          ? item.category.trim()
          : defaultCategory;
        const chosenUrl = item.skipEnhance
          ? item.rawUploadedUrl || item.imageUrl!
          : item.enhancedUploadedUrl || item.imageUrl!;
        return {
          id: makeBulkId('pf'),
          title: item.title.trim() || 'Custom Tattoo Artwork',
          category: finalCategory,
          styleLabel: finalCategory === 'Main' ? 'Custom Tattoo' : finalCategory,
          artist: defaultArtist,
          placement: '',
          story: item.description.trim(),
          imageUrl: chosenUrl,
          alt: item.alt.trim() || `${item.title.trim() || 'Custom tattoo'} — RainSmiles Ink Midrand`,
        };
      });

      await onPublishBatch(entries);
      for (const item of readyItems) {
        if (item.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      setItems((prev) => prev.filter((i) => i.stage !== 'ready'));
      setPanelSuccess(
        `Published ${entries.length} ${entries.length === 1 ? 'piece' : 'pieces'} to the portfolio.`
      );
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Unable to publish batch.');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <section className="space-y-5 border border-[#D4A857]/35 bg-[#0B1F3D]/90 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#D4A857]" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold text-[#EED084]">
              Bulk Portfolio Upload &amp; Auto-SEO
            </h3>
          </div>
          <p className="mt-1 text-xs text-[#C7B897]">
            Pick multiple tattoo photos from your camera roll. Each photo is analyzed on-device for balanced lighting, contrast, white balance, and edge clarity (zero external APIs), exported as JPEG, and captioned automatically.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bulk upload panel"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-[#D4A857]/30 text-[#C7B897] transition-colors hover:border-[#EED084] hover:text-[#F6EFE0]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Picker Dropzone */}
      <div className="flex flex-col items-center justify-center gap-3 rounded-sm border border-dashed border-[#D4A857]/45 bg-[#06142B]/80 px-4 py-6 text-center">
        <UploadCloud className="h-7 w-7 text-[#D4A857]" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#F6EFE0]">
            Select multiple photos from your phone or computer
          </p>
          <p className="text-[11px] text-[#C7B897]">
            Per-image adaptive enhance · iPhone-safe JPEG (1600px, q=0.85) · Uploads 2 at a time
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-sm bg-[#D4A857] px-5 py-2.5 text-xs font-semibold text-[#06142B] transition-colors hover:bg-[#EED084] active:scale-[0.99]"
        >
          <UploadCloud className="h-4 w-4" aria-hidden="true" />
          Choose Photos
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*"
          onChange={handleFilesSelected}
          className="sr-only"
        />
      </div>

      {/* Status alerts */}
      {panelSuccess && (
        <div className="flex items-center gap-2 border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          {panelSuccess}
        </div>
      )}
      {panelError && (
        <div role="alert" className="flex items-center gap-2 border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3.5 py-2.5 text-xs text-[#F6EFE0]">
          <AlertCircle className="h-4 w-4 shrink-0 text-[#F43F5E]" aria-hidden="true" />
          {panelError}
        </div>
      )}

      {/* Batch Toolbar */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[#D4A857]/20 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-mono text-[#EED084]">
              {readyItems.length} / {items.length} ready
            </span>
            {processingCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[#C7B897]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D4A857]" aria-hidden="true" />
                Processing {processingCount}…
              </span>
            )}
            {switchingCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[#EED084]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Updating original…
              </span>
            )}
            {errorCount > 0 && (
              <span className="text-[#F43F5E]">{errorCount} failed</span>
            )}
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={handleClearAll}
              disabled={publishing}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-sm border border-[#D4A857]/30 px-3.5 py-2 text-xs text-[#C7B897] transition-colors hover:border-[#F43F5E]/50 hover:text-[#F43F5E] disabled:opacity-50 sm:flex-none"
            >
              Clear Batch
            </button>
            <button
              type="button"
              onClick={handlePublishAll}
              disabled={readyItems.length === 0 || publishing || switchingCount > 0}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-sm bg-[#D4A857] px-5 py-2 text-xs font-semibold text-[#06142B] transition-colors hover:bg-[#EED084] disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
            >
              {publishing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Publishing…
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Publish All ({readyItems.length})
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Quick Review Card Grid */}
      {items.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const meta = STAGE_META[item.stage];
            const isBusy = ['queued', 'compressing', 'uploading', 'captioning'].includes(item.stage);
            const hasEnhanced = Boolean(item.enhancedDataUrl);
            const showingAfter = hasEnhanced && !item.skipEnhance && item.previewMode === 'after';
            const displaySrc = showingAfter
              ? item.enhancedDataUrl!
              : item.rawDataUrl || item.previewUrl;

            return (
              <article
                key={item.localId}
                className="flex flex-col overflow-hidden border border-[#D4A857]/25 bg-[#06142B]"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#040D1C]">
                  <img
                    src={displaySrc}
                    alt={item.alt || item.originalName}
                    className={`h-full w-full object-cover transition-opacity ${
                      isBusy || item.switchingVersion ? 'opacity-65' : 'opacity-100'
                    }`}
                  />
                  <span
                    className={`absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-wide backdrop-blur-sm ${meta.tone}`}
                  >
                    {(isBusy || item.switchingVersion) && (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    )}
                    {item.stage === 'ready' && !item.switchingVersion && (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    )}
                    {item.stage === 'error' && <AlertCircle className="h-3 w-3" aria-hidden="true" />}
                    {item.switchingVersion ? 'Updating' : meta.label}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleRemove(item.localId)}
                    aria-label={`Remove ${item.title || item.originalName} from batch`}
                    className="absolute right-2.5 top-2.5 inline-flex h-9 w-9 items-center justify-center rounded-sm border border-[#F43F5E]/45 bg-[#06142B]/85 text-[#F43F5E] transition-colors hover:bg-[#F43F5E]/20"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>

                  {/* Before / After toggle overlay */}
                  {hasEnhanced && (
                    <button
                      type="button"
                      onClick={() =>
                        updateItem(item.localId, {
                          previewMode: item.previewMode === 'after' ? 'before' : 'after',
                        })
                      }
                      className="absolute bottom-2.5 left-2.5 inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border border-[#D4A857]/60 bg-[#06142B]/90 px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#EED084] backdrop-blur-sm transition-colors hover:border-[#EED084] hover:bg-[#0B1F3D]"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      {showingAfter ? 'After · Tap for Before' : 'Before · Tap for After'}
                    </button>
                  )}
                </div>

                {/* Step Progress Bar */}
                <div className="border-b border-[#D4A857]/15 bg-[#0B1F3D]/50 px-3 py-2">
                  <div className="grid grid-cols-4 gap-1">
                    {STAGE_STEPS.map((label, idx) => {
                      const active = meta.step >= idx + 1;
                      return (
                        <div key={label} className="space-y-1">
                          <div
                            className={`h-1 rounded-full transition-colors ${
                              item.stage === 'error'
                                ? 'bg-[#F43F5E]/40'
                                : active
                                  ? item.stage === 'ready'
                                    ? 'bg-emerald-400'
                                    : 'bg-[#D4A857]'
                                  : 'bg-[#D4A857]/15'
                            }`}
                          />
                          <p
                            className={`truncate text-center text-[9px] ${
                              active ? 'text-[#F6EFE0]' : 'text-[#C7B897]/50'
                            }`}
                          >
                            {label}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Per-image Adaptive Summary & Skip Checkbox */}
                {item.enhanceStats && item.stage !== 'error' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D4A857]/15 bg-[#040D1C]/80 px-3.5 py-2">
                    <span className="text-[10px] text-[#C7B897]">
                      {item.skipEnhance
                        ? 'Using raw original (no enhancement)'
                        : formatAdaptiveSummary(item.enhanceStats)}
                    </span>
                    <label className="inline-flex min-h-[28px] cursor-pointer items-center gap-1.5 text-[11px] text-[#EED084] select-none">
                      <input
                        type="checkbox"
                        checked={item.skipEnhance}
                        disabled={item.stage !== 'ready' || Boolean(item.switchingVersion) || publishing}
                        onChange={(e) => void handleToggleSkipEnhance(item.localId, e.target.checked)}
                        className="h-3.5 w-3.5 rounded-sm border-[#D4A857]/50 bg-[#0B1F3D] accent-[#D4A857]"
                      />
                      Skip Auto-Enhance
                    </label>
                  </div>
                )}

                {/* Editable Review Fields */}
                <div className="flex flex-1 flex-col gap-3 p-3.5">
                  {item.stage === 'error' ? (
                    <div className="flex flex-1 flex-col justify-between gap-3">
                      <p className="text-xs text-[#F43F5E]">
                        {item.error || 'Failed to upload this image.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleRemove(item.localId)}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-sm border border-[#F43F5E]/40 px-3 py-2 text-xs text-[#F43F5E] hover:bg-[#F43F5E]/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove Photo
                      </button>
                    </div>
                  ) : (
                    <>
                      {item.error && (
                        <p className="text-[11px] text-[#F43F5E]">{item.error}</p>
                      )}
                      {item.stage === 'ready' && item.usedFallback && (
                        <p className="text-[11px] text-[#EED084]/85">
                          Default SEO copy applied — edit below before publishing.
                        </p>
                      )}
                      <div>
                        <label className="block text-[11px] text-[#C7B897]">Title</label>
                        <input
                          type="text"
                          value={item.title}
                          disabled={isBusy || publishing}
                          onChange={(e) => updateItem(item.localId, { title: e.target.value })}
                          className="mt-1 min-h-[40px] w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-2 text-base text-[#F6EFE0] disabled:opacity-60 sm:min-h-[34px] sm:py-1.5 sm:text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#C7B897]">Category</label>
                        <select
                          value={safeCategories.includes(item.category) ? item.category : defaultCategory}
                          disabled={isBusy || publishing}
                          onChange={(e) =>
                            updateItem(item.localId, { category: e.target.value || defaultCategory })
                          }
                          className="mt-1 min-h-[40px] w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-2 text-base text-[#F6EFE0] disabled:opacity-60 sm:min-h-[34px] sm:py-1.5 sm:text-xs"
                        >
                          {safeCategories.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#C7B897]">Alt Text</label>
                        <input
                          type="text"
                          value={item.alt}
                          disabled={isBusy || publishing}
                          onChange={(e) => updateItem(item.localId, { alt: e.target.value })}
                          className="mt-1 min-h-[40px] w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-2 text-base text-[#F6EFE0] disabled:opacity-60 sm:min-h-[34px] sm:py-1.5 sm:text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#C7B897]">Description</label>
                        <textarea
                          rows={2}
                          value={item.description}
                          disabled={isBusy || publishing}
                          onChange={(e) =>
                            updateItem(item.localId, { description: e.target.value })
                          }
                          className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-2 text-base text-[#F6EFE0] disabled:opacity-60 sm:py-1.5 sm:text-xs"
                        />
                      </div>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Bottom sticky-friendly Publish button for tall mobile batches */}
      {items.length > 2 && readyItems.length > 0 && (
        <div className="sticky bottom-3 z-10 flex justify-end border border-[#D4A857]/40 bg-[#06142B]/95 p-3 shadow-lg backdrop-blur-sm">
          <button
            type="button"
            onClick={handlePublishAll}
            disabled={publishing || switchingCount > 0}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-sm bg-[#D4A857] px-6 py-2.5 text-xs font-semibold text-[#06142B] transition-colors hover:bg-[#EED084] disabled:opacity-50 sm:w-auto"
          >
            {publishing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Publishing Batch…
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Publish All ({readyItems.length})
              </>
            )}
          </button>
        </div>
      )}
    </section>
  );
}
