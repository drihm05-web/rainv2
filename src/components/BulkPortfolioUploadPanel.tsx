import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { requestAiCaption, uploadAdminMedia } from '../services/bookingApi.ts';
import type { PortfolioEntry } from '../types/cms.ts';

type BulkStage = 'queued' | 'compressing' | 'uploading' | 'captioning' | 'ready' | 'error';

interface BulkItemDraft {
  localId: string;
  originalName: string;
  previewUrl: string;
  stage: BulkStage;
  error?: string;
  imageUrl?: string;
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
const BULK_JPEG_QUALITY = 0.82;
const CONCURRENCY = 2;

function makeBulkId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode compressed photo.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Resizes and compresses any picked image to JPEG on client canvas
 * (max width 1600px, quality 0.82). Never uses WebP in canvas.toBlob()
 * so iPhone Safari / Chrome uploads stay reliable and compact.
 */
async function compressBulkPhotoToJpeg(file: File): Promise<{
  dataUrl: string;
  fileName: string;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode selected image.'));
      img.src = objectUrl;
    });

    const natW = img.naturalWidth || 1;
    const natH = img.naturalHeight || 1;
    const scale = natW > MAX_BULK_WIDTH ? MAX_BULK_WIDTH / natW : 1;
    const outW = Math.max(1, Math.round(natW * scale));
    const outH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas compression is unavailable on this device.');

    // Fill white behind transparent sources before encoding to JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, outW, outH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', BULK_JPEG_QUALITY)
    );
    if (!blob) throw new Error('Could not compress image to JPEG.');

    const dataUrl = await blobToDataUrl(blob);
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'tattoo-piece';
    return {
      dataUrl,
      fileName: `${baseName}.jpg`,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const STAGE_META: Record<
  BulkStage,
  { label: string; step: number; tone: string }
> = {
  queued: { label: 'Waiting', step: 0, tone: 'text-[#C7B897] border-[#D4A857]/25 bg-[#06142B]' },
  compressing: { label: 'Compressing', step: 1, tone: 'text-[#EED084] border-[#D4A857]/45 bg-[#D4A857]/10' },
  uploading: { label: 'Uploading', step: 2, tone: 'text-[#EED084] border-[#D4A857]/45 bg-[#D4A857]/10' },
  captioning: { label: 'Generating SEO', step: 3, tone: 'text-[#EED084] border-[#D4A857]/55 bg-[#D4A857]/15' },
  ready: { label: 'Ready', step: 4, tone: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  error: { label: 'Failed', step: 0, tone: 'text-[#F43F5E] border-[#F43F5E]/40 bg-[#F43F5E]/10' },
};

const STAGE_STEPS = ['Compressing', 'Uploading', 'Generating SEO', 'Ready'];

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
    try {
      // 1. Compress to JPEG on client canvas (iPhone-safe)
      updateItem(localId, { stage: 'compressing', error: undefined });
      const { dataUrl, fileName } = await compressBulkPhotoToJpeg(file);
      if (cancelledIdsRef.current.has(localId)) return;

      // 2. Upload compressed image via existing media endpoint
      updateItem(localId, { stage: 'uploading' });
      const uploadRes = await uploadAdminMedia(dataUrl, fileName);
      if (cancelledIdsRef.current.has(localId)) return;

      // 3. Call Cloudflare Workers AI endpoint for SEO metadata
      updateItem(localId, {
        stage: 'captioning',
        imageUrl: uploadRes.url,
      });
      const caption = await requestAiCaption(dataUrl, safeCategories, fileName);
      if (cancelledIdsRef.current.has(localId)) return;

      updateItem(localId, {
        stage: 'ready',
        imageUrl: uploadRes.url,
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
        previewUrl: URL.createObjectURL(file),
        stage: 'queued',
        title: 'Custom Tattoo Artwork',
        category: defaultCategory,
        alt: 'Custom tattoo design by RainSmiles Ink Midrand',
        description: '',
      };
    });

    setItems((prev) => [...newDrafts, ...prev]);
    void runQueue(jobs);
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
  const processingCount = items.filter((i) =>
    ['queued', 'compressing', 'uploading', 'captioning'].includes(i.stage)
  ).length;
  const errorCount = items.filter((i) => i.stage === 'error').length;

  const handlePublishAll = async () => {
    if (readyItems.length === 0 || publishing) return;
    setPublishing(true);
    setPanelError(null);
    setPanelSuccess(null);
    try {
      const entries: PortfolioEntry[] = readyItems.map((item) => {
        const finalCategory = safeCategories.includes(item.category.trim())
          ? item.category.trim()
          : defaultCategory;
        return {
          id: makeBulkId('pf'),
          title: item.title.trim() || 'Custom Tattoo Artwork',
          category: finalCategory,
          styleLabel: finalCategory === 'Main' ? 'Custom Tattoo' : finalCategory,
          artist: defaultArtist,
          placement: '',
          story: item.description.trim(),
          imageUrl: item.imageUrl!,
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
            Pick multiple tattoo photos from your camera roll. Each photo is resized to JPEG (max 1600px), uploaded, and captioned automatically for quick review.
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
            iPhone-safe JPEG compression · Uploads 2 at a time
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
              disabled={readyItems.length === 0 || publishing}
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
            return (
              <article
                key={item.localId}
                className="flex flex-col overflow-hidden border border-[#D4A857]/25 bg-[#06142B]"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#040D1C]">
                  <img
                    src={item.imageUrl || item.previewUrl}
                    alt={item.alt || item.originalName}
                    className={`h-full w-full object-cover transition-opacity ${
                      isBusy ? 'opacity-65' : 'opacity-100'
                    }`}
                  />
                  <span
                    className={`absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-wide backdrop-blur-sm ${meta.tone}`}
                  >
                    {isBusy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                    {item.stage === 'ready' && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
                    {item.stage === 'error' && <AlertCircle className="h-3 w-3" aria-hidden="true" />}
                    {meta.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(item.localId)}
                    aria-label={`Remove ${item.title || item.originalName} from batch`}
                    className="absolute right-2.5 top-2.5 inline-flex h-9 w-9 items-center justify-center rounded-sm border border-[#F43F5E]/45 bg-[#06142B]/85 text-[#F43F5E] transition-colors hover:bg-[#F43F5E]/20"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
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
            disabled={publishing}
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
