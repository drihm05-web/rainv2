import { Suspense, lazy, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileText,
  Film,
  ImagePlus,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCms } from '../context/CmsContext.tsx';
import {
  fetchAdminCms,
  recoverAdminCmsMedia,
  saveAdminCms,
  uploadAdminMedia,
} from '../services/bookingApi.ts';
import type {
  AboutChapter,
  ArtistProfile,
  CmsContent,
  FaqEntry,
  HealedGalleryItem,
  PortfolioEntry,
} from '../types/cms.ts';
import { AboutPreviewContent } from '../pages/AboutPage.tsx';
import { normalizeGoogleSiteVerification } from '../utils/googleVerification.ts';
import type {
  MediaEditorContextHint,
  MediaMiniEditorResult,
} from './MediaMiniEditorModal.tsx';
import { compressImageForUpload } from '../utils/imageCompress.ts';

const MediaMiniEditorModal = lazy(() =>
  import('./MediaMiniEditorModal.tsx').then((m) => ({ default: m.MediaMiniEditorModal }))
);
const BulkPortfolioUploadPanel = lazy(() =>
  import('./BulkPortfolioUploadPanel.tsx').then((m) => ({
    default: m.BulkPortfolioUploadPanel,
  }))
);
const GalleryAutoOptimizeModal = lazy(() =>
  import('./GalleryAutoOptimizeModal.tsx').then((m) => ({
    default: m.GalleryAutoOptimizeModal,
  }))
);

type CmsSubTab = 'site' | 'settings' | 'scheduling' | 'portfolio' | 'healed' | 'about' | 'faq';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const VIDEO_MIMES = ['video/mp4', 'video/webm'];
const PDF_MIMES = ['application/pdf'];
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });
}

function moveItem<T>(list: T[], index: number, direction: -1 | 1): T[] {
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= list.length) return list;
  const copy = [...list];
  const [moved] = copy.splice(index, 1);
  if (moved !== undefined) {
    copy.splice(nextIndex, 0, moved);
  }
  return copy;
}

function ImageUploadButton({
  label,
  busy,
  accept = 'image/jpeg,image/png,image/webp',
  icon = 'image',
  onSelectFile,
}: {
  label: string;
  busy: boolean;
  accept?: string;
  icon?: 'image' | 'video' | 'pdf';
  onSelectFile: (file: File) => void;
}) {
  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onSelectFile(file);
  };
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#D4A857]/45 bg-[#06142B] px-3 py-1.5 text-[11px] font-medium text-[#EED084] transition-colors hover:border-[#EED084] whitespace-nowrap shrink-0">
      {icon === 'video' ? (
        <Film className="h-3.5 w-3.5" aria-hidden="true" />
      ) : icon === 'pdf' ? (
        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {busy ? 'Uploading…' : label}
      <input
        type="file"
        accept={accept}
        disabled={busy}
        onChange={handleChange}
        className="sr-only"
      />
    </label>
  );
}

export function AdminCmsPanel() {
  const { cms, setCmsLocal } = useCms();
  const [subTab, setSubTab] = useState<CmsSubTab>('site');
  const [draft, setDraft] = useState<CmsContent>(() => structuredClone(cms));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [showAutoOptimizeModal, setShowAutoOptimizeModal] = useState(false);
  const [adminCmsLoaded, setAdminCmsLoaded] = useState(false);
  const draftRef = useRef<CmsContent>(draft);
  draftRef.current = draft;

  // Category editor inputs
  const [newCategory, setNewCategory] = useState('');
  const [renameTargets, setRenameTargets] = useState<Record<string, string>>({});

  // Pending media mini-editor state
  const [pendingMediaEdit, setPendingMediaEdit] = useState<{
    key: string;
    file: File;
    contextHint: MediaEditorContextHint;
    mode: 'image' | 'hero' | 'pdf';
    onUrl: (
      url: string,
      meta?: { mimeType: string; originalName: string; posterUrl?: string }
    ) => void;
  } | null>(null);

  // Schedule editor inputs
  const [newSlotTime, setNewSlotTime] = useState('12:00');
  const [newBlackoutDate, setNewBlackoutDate] = useState('');

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const loadFullCms = (isRetry: boolean) => {
      fetchAdminCms<CmsContent>()
        .then((fullCms) => {
          if (!active) return;
          setDraft(structuredClone(fullCms));
          draftRef.current = fullCms;
          setAdminCmsLoaded(true);
        })
        .catch((err) => {
          if (!active) return;
          if (!isRetry) {
            retryTimer = setTimeout(() => loadFullCms(true), 1200);
            return;
          }
          setAdminCmsLoaded(false);
          setErrorMsg(
            err instanceof Error
              ? `Could not load live admin settings: ${err.message}`
              : 'Could not load live admin settings. Please refresh and try again.'
          );
        });
    };
    loadFullCms(false);
    return () => {
      active = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, []);

  useEffect(() => {
    if (!dirty && !adminCmsLoaded) {
      setDraft(structuredClone(cms));
    }
  }, [cms, dirty, adminCmsLoaded]);

  const mutateDraft = (updater: (prev: CmsContent) => CmsContent) => {
    setDraft((prev) => updater(prev));
    setDirty(true);
    setStatusMsg(null);
  };

  const performUpload = async (
    key: string,
    file: File,
    onUrl: (
      url: string,
      meta?: { mimeType: string; originalName: string; posterUrl?: string }
    ) => void,
    posterDataUrl?: string | null,
    mode: 'image' | 'hero' | 'pdf' = 'image'
  ) => {
    setUploadingKey(key);
    try {
      const uploadFile =
        mode !== 'pdf' && IMAGE_MIMES.includes(file.type)
          ? await compressImageForUpload(
              file,
              mode === 'hero'
                ? { maxWidth: 1280, quality: 0.8 }
                : { maxWidth: 960, quality: 0.78 }
            )
          : file;
      const dataUrl = await readFileAsDataUrl(uploadFile);
      const result = await uploadAdminMedia(dataUrl, uploadFile.name);
      let posterUrl: string | undefined;
      if (posterDataUrl) {
        const posterRes = await uploadAdminMedia(posterDataUrl, `${key}-poster.jpg`);
        posterUrl = posterRes.url;
      }
      onUrl(result.url, {
        mimeType: result.mimeType || uploadFile.type,
        originalName: result.originalName || uploadFile.name,
        posterUrl,
      });
      setDirty(true);
      setStatusMsg('File uploaded. Click "SAVE ALL CHANGES" to publish.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleUpload = async (
    key: string,
    file: File,
    onUrl: (
      url: string,
      meta?: { mimeType: string; originalName: string; posterUrl?: string }
    ) => void,
    mode: 'image' | 'hero' | 'pdf' = 'image'
  ) => {
    setErrorMsg(null);
    const allowed =
      mode === 'pdf'
        ? PDF_MIMES
        : mode === 'hero'
          ? [...IMAGE_MIMES, ...VIDEO_MIMES]
          : IMAGE_MIMES;
    if (!allowed.includes(file.type)) {
      setErrorMsg(
        mode === 'pdf'
          ? 'Please upload a valid PDF consent form.'
          : mode === 'hero'
            ? 'Please upload a JPG, PNG, WebP image or MP4/WebM video.'
            : 'Please upload a JPG, PNG, or WebP image.'
      );
      return;
    }
    const maxBytes = VIDEO_MIMES.includes(file.type)
      ? MAX_VIDEO_BYTES
      : PDF_MIMES.includes(file.type)
        ? MAX_PDF_BYTES
        : MAX_IMAGE_BYTES;
    if (file.size > maxBytes) {
      setErrorMsg(
        `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB upload limit.`
      );
      return;
    }
    if (mode !== 'pdf' && file.type !== 'application/pdf') {
      setPendingMediaEdit({
        key,
        file,
        contextHint: mode === 'hero' ? 'hero' : 'gallery',
        mode,
        onUrl,
      });
      return;
    }
    await performUpload(key, file, onUrl, null, mode);
  };

  const handleConfirmMediaEdit = async (result: MediaMiniEditorResult) => {
    const active = pendingMediaEdit;
    setPendingMediaEdit(null);
    if (!active) return;
    await performUpload(
      active.key,
      result.file,
      active.onUrl,
      result.posterDataUrl,
      active.mode
    );
  };

  const handleSave = async () => {
    if (!adminCmsLoaded) {
      setErrorMsg('Admin settings are still loading. Please wait a moment and try again so your banking details are preserved.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      // Ensure "Main" always exists and uncategorized items fall back to "Main"
      const normalizedCats = Array.from(
        new Set([
          'Main',
          ...draft.portfolioCategories.map((c) => c.trim()).filter(Boolean),
        ])
      );
      const payload: CmsContent = {
        ...draft,
        portfolioCategories: normalizedCats,
        portfolioItems: draft.portfolioItems.map((item) => ({
          ...item,
          category: normalizedCats.includes(item.category.trim())
            ? item.category.trim()
            : 'Main',
        })),
        studioSettings: {
          ...draft.studioSettings,
          googleSiteVerification: normalizeGoogleSiteVerification(
            draft.studioSettings.googleSiteVerification
          ),
        },
      };
      const saved = await saveAdminCms(payload);
      setCmsLocal(saved);
      setDraft(structuredClone(saved));
      setDirty(false);
      setStatusMsg('All CMS changes saved and published live.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save CMS changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setDraft(structuredClone(cms));
    setDirty(false);
    setErrorMsg(null);
    setStatusMsg('Draft reverted to currently published content.');
  };

  const isMissingStoredMedia = (url?: string | null) =>
    Boolean(url && /^\/api\/media\/[^?]+$/.test(url.trim()));

  const missingMediaCount = [
    draft.home.heroBackgroundUrl,
    draft.home.heroPosterUrl,
    draft.about.heroBackgroundUrl,
    draft.about.artistImageUrl,
    ...draft.portfolioItems.map((p) => p.imageUrl),
    ...draft.healedGallery.map((h) => h.imageUrl),
  ].filter(isMissingStoredMedia).length;

  const handleRecoverMedia = async () => {
    setRecovering(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const result = await recoverAdminCmsMedia<CmsContent>();
      setCmsLocal(result.cms);
      setDraft(structuredClone(result.cms));
      setDirty(false);
      if (result.restoredCount > 0) {
        const remainingNote =
          result.stillMissingKeys.length > 0
            ? ` ${result.stillMissingKeys.length} item(s) had no backup snapshot and still need a one-time re-upload.`
            : ' All missing images are restored.';
        setStatusMsg(`Restored ${result.restoredCount} image(s) from backups.${remainingNote}`);
      } else {
        setErrorMsg(
          `Checked ${result.checkedSnapshots} stored backup snapshot(s) — none contained the overwritten image data for the ${result.stillMissingKeys.length} missing item(s). Please re-upload those once; future saves will never overwrite them.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to run image recovery.');
    } finally {
      setRecovering(false);
    }
  };

  // Category CRUD handlers
  const handleAddCategory = () => {
    const clean = newCategory.trim();
    if (!clean) return;
    if (draft.portfolioCategories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setErrorMsg(`Category "${clean}" already exists.`);
      return;
    }
    setErrorMsg(null);
    mutateDraft((prev) => ({
      ...prev,
      portfolioCategories: [...prev.portfolioCategories, clean],
    }));
    setNewCategory('');
  };

  const handleRenameCategory = (oldName: string) => {
    if (oldName === 'Main') return;
    const nextName = (renameTargets[oldName] || '').trim();
    if (!nextName || nextName === oldName) return;
    if (draft.portfolioCategories.some((c) => c.toLowerCase() === nextName.toLowerCase())) {
      setErrorMsg(`Category "${nextName}" already exists.`);
      return;
    }
    setErrorMsg(null);
    mutateDraft((prev) => ({
      ...prev,
      portfolioCategories: prev.portfolioCategories.map((c) => (c === oldName ? nextName : c)),
      portfolioItems: prev.portfolioItems.map((item) =>
        item.category === oldName ? { ...item, category: nextName } : item
      ),
    }));
    setRenameTargets((prev) => {
      const next = { ...prev };
      delete next[oldName];
      return next;
    });
  };

  const handleDeleteCategory = (catName: string) => {
    if (catName === 'Main') return;
    mutateDraft((prev) => ({
      ...prev,
      portfolioCategories: prev.portfolioCategories.filter((c) => c !== catName),
      portfolioItems: prev.portfolioItems.map((item) =>
        item.category === catName ? { ...item, category: 'Main' } : item
      ),
    }));
  };

  const handleAddPortfolioItem = () => {
    const newItem: PortfolioEntry = {
      id: makeId('pf'),
      title: 'New Custom Piece',
      category: 'Main',
      styleLabel: 'Custom Design',
      artist: 'RainSmiles',
      placement: 'Forearm',
      story: 'Describe the story and technique behind this tattoo.',
      imageUrl: draft.home.heroBackgroundUrl,
      alt: 'Custom tattoo artwork by RainSmiles Ink',
    };
    mutateDraft((prev) => ({
      ...prev,
      portfolioItems: [newItem, ...prev.portfolioItems],
    }));
  };

  const handlePublishBulkBatch = async (entries: PortfolioEntry[]) => {
    const normalizedCats = Array.from(
      new Set([
        'Main',
        ...draft.portfolioCategories.map((c) => c.trim()).filter(Boolean),
      ])
    );
    const cleanedEntries = entries.map((entry) => ({
      ...entry,
      category: normalizedCats.includes(entry.category.trim())
        ? entry.category.trim()
        : 'Main',
    }));
    const payload: CmsContent = {
      ...draft,
      portfolioCategories: normalizedCats,
      portfolioItems: [
        ...cleanedEntries,
        ...draft.portfolioItems.map((item) => ({
          ...item,
          category: normalizedCats.includes(item.category.trim())
            ? item.category.trim()
            : 'Main',
        })),
      ],
    };
    const saved = await saveAdminCms(payload);
    setCmsLocal(saved);
    setDraft(structuredClone(saved));
    setDirty(false);
    setErrorMsg(null);
    setStatusMsg(
      `Published ${cleanedEntries.length} new portfolio ${
        cleanedEntries.length === 1 ? 'piece' : 'pieces'
      } live.`
    );
  };

  const handleSaveOptimizedItemImage = async (itemId: string, uploadedUrl: string) => {
    const current = draftRef.current;
    const normalizedCats = Array.from(
      new Set([
        'Main',
        ...current.portfolioCategories.map((c) => c.trim()).filter(Boolean),
      ])
    );
    const payload: CmsContent = {
      ...current,
      portfolioCategories: normalizedCats,
      portfolioItems: current.portfolioItems.map((item) =>
        item.id === itemId
          ? {
              ...item,
              imageUrl: uploadedUrl,
              category: normalizedCats.includes(item.category.trim())
                ? item.category.trim()
                : 'Main',
            }
          : item
      ),
    };
    const saved = await saveAdminCms(payload);
    draftRef.current = saved;
    setCmsLocal(saved);
    setDraft(structuredClone(saved));
    setDirty(false);
    setErrorMsg(null);
  };

  const handleSaveBatchItemImages = async (
    updates: Array<{ itemId: string; uploadedUrl: string }>
  ) => {
    if (updates.length === 0) return;
    const urlById = new Map(updates.map((u) => [u.itemId, u.uploadedUrl]));
    const current = draftRef.current;
    const normalizedCats = Array.from(
      new Set([
        'Main',
        ...current.portfolioCategories.map((c) => c.trim()).filter(Boolean),
      ])
    );
    const payload: CmsContent = {
      ...current,
      portfolioCategories: normalizedCats,
      portfolioItems: current.portfolioItems.map((item) => {
        const nextUrl = urlById.get(item.id);
        return {
          ...item,
          ...(nextUrl ? { imageUrl: nextUrl } : {}),
          category: normalizedCats.includes(item.category.trim())
            ? item.category.trim()
            : 'Main',
        };
      }),
    };
    const saved = await saveAdminCms(payload);
    draftRef.current = saved;
    setCmsLocal(saved);
    setDraft(structuredClone(saved));
    setDirty(false);
    setErrorMsg(null);
    setStatusMsg(
      `Published ${updates.length} optimized portfolio ${
        updates.length === 1 ? 'image' : 'images'
      } live.`
    );
  };

  const handleAddHealedItem = () => {
    const newItem: HealedGalleryItem = {
      id: makeId('hl'),
      title: 'Healed Custom Piece',
      timeframe: 'Healed 6 weeks',
      caption: 'Clean line retention following studio aftercare.',
      imageUrl: draft.home.heroBackgroundUrl,
      alt: 'Healed tattoo result by RainSmiles Ink',
    };
    mutateDraft((prev) => ({
      ...prev,
      healedGallery: [newItem, ...prev.healedGallery],
    }));
  };

  const handleAddChapter = () => {
    const newChapter: AboutChapter = {
      id: makeId('ch'),
      heading: 'New Story Chapter',
      paragraphs: ['Write your narrative paragraph here.'],
    };
    mutateDraft((prev) => ({
      ...prev,
      about: {
        ...prev.about,
        chapters: [...prev.about.chapters, newChapter],
      },
    }));
  };

  const handleAddFaq = () => {
    const newFaq: FaqEntry = {
      id: makeId('faq'),
      category: 'Bookings & Deposits',
      question: 'New frequently asked question?',
      answer: 'Provide a clear, accurate studio answer.',
    };
    mutateDraft((prev) => ({
      ...prev,
      faqItems: [...prev.faqItems, newFaq],
    }));
  };

  return (
    <div className="space-y-6">
      {/* Top Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#D4A857]/30 bg-[#0B1F3D] px-5 py-4">
        <div>
          <h1 className="font-display text-lg font-semibold text-[#F6EFE0]">
            Site Content, Media &amp; Page CMS
          </h1>
          <p className="mt-0.5 text-xs text-[#C7B897]">
            Manage hero images/videos, studio banking &amp; consent PDF, schedules &amp; artists, portfolio &amp; categories, healed gallery, About story, FAQ, legal notes, and conditional AdSense slots.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {dirty && (
            <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#F59E0B]">
              Unsaved Changes
            </span>
          )}
          <button
            type="button"
            disabled={!dirty || saving}
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/35 px-3 py-2 text-xs text-[#F6EFE0] hover:border-[#EED084] disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-sm bg-[#D4A857] px-4 py-2 text-xs font-semibold tracking-[0.06em] text-[#06142B] transition-colors hover:bg-[#EED084] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            {saving ? 'SAVING…' : 'SAVE ALL CHANGES'}
          </button>
        </div>
      </div>

      {missingMediaCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[#F59E0B]/45 bg-[#F59E0B]/10 px-4 py-3 text-xs text-[#F6EFE0]">
          <p>
            <strong className="text-[#F59E0B]">
              {missingMediaCount} missing image{missingMediaCount === 1 ? '' : 's'} detected.
            </strong>{' '}
            Try auto-recovering from stored server snapshots before re-uploading anything manually.
          </p>
          <button
            type="button"
            disabled={recovering || saving}
            onClick={handleRecoverMedia}
            className="min-h-[38px] shrink-0 rounded-sm border border-[#F59E0B]/60 bg-[#F59E0B]/20 px-3.5 py-1.5 font-semibold text-[#FDE68A] hover:bg-[#F59E0B]/30 disabled:opacity-50"
          >
            {recovering ? 'Scanning Backups…' : 'Recover Missing Images'}
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="flex items-center gap-2 border border-[#10B981]/40 bg-[#10B981]/10 px-4 py-2.5 text-xs text-[#F6EFE0]">
          <CheckCircle2 className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-2.5 text-xs text-[#F6EFE0]">
          {errorMsg}
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-[#D4A857]/20">
        {[
          { id: 'site' as const, label: 'Hero, Ads & Legal' },
          { id: 'settings' as const, label: 'Studio & Banking' },
          { id: 'scheduling' as const, label: 'Schedule & Artists' },
          { id: 'portfolio' as const, label: `Portfolio & Categories (${draft.portfolioItems.length})` },
          { id: 'healed' as const, label: `Aftercare Gallery (${draft.healedGallery.length})` },
          { id: 'about' as const, label: 'About Editor (Live Preview)' },
          { id: 'faq' as const, label: `FAQ Manager (${draft.faqItems.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === t.id
                ? 'border-[#D4A857] text-[#EED084]'
                : 'border-transparent text-[#C7B897] hover:text-[#F6EFE0]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. HERO, ADS & LEGAL */}
      {subTab === 'site' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Landing Page Hero
              </h2>
              <div className="flex gap-1 text-[11px]">
                {(['image', 'video'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() =>
                      mutateDraft((prev) => ({
                        ...prev,
                        home: { ...prev.home, heroMediaType: type },
                      }))
                    }
                    className={`rounded-sm border px-2.5 py-1 uppercase ${
                      draft.home.heroMediaType === type
                        ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                        : 'border-[#D4A857]/25 text-[#C7B897]'
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-hidden border border-[#D4A857]/25 bg-[#06142B]">
              {!draft.home.heroBackgroundUrl ? (
                <div className="flex h-40 items-center justify-center text-xs text-[#C7B897]">
                  No hero media set (solid midnight navy canvas).
                </div>
              ) : draft.home.heroMediaType === 'video' ? (
                <video
                  src={draft.home.heroBackgroundUrl}
                  poster={draft.home.heroPosterUrl || undefined}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="h-40 w-full object-cover opacity-80"
                />
              ) : (
                <img
                  src={draft.home.heroBackgroundUrl}
                  alt="Current landing hero preview"
                  className="h-40 w-full object-cover opacity-80"
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <ImageUploadButton
                label="Upload Image or Video"
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                icon={draft.home.heroMediaType === 'video' ? 'video' : 'image'}
                busy={uploadingKey === 'home-hero'}
                onSelectFile={(file) =>
                  handleUpload(
                    'home-hero',
                    file,
                    (url, meta) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        home: {
                          ...prev.home,
                          heroBackgroundUrl: url,
                          heroMediaType: meta?.mimeType?.startsWith('video/') ? 'video' : 'image',
                          heroPosterUrl:
                            meta?.posterUrl ??
                            (meta?.mimeType?.startsWith('video/') ? prev.home.heroPosterUrl : ''),
                        },
                      })),
                    'hero'
                  )
                }
              />
              {draft.home.heroBackgroundUrl && (
                <button
                  type="button"
                  onClick={() =>
                    mutateDraft((prev) => ({
                      ...prev,
                      home: {
                        ...prev.home,
                        heroBackgroundUrl: '',
                        heroMediaType: 'image',
                        heroPosterUrl: '',
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-sm border border-[#F43F5E]/40 px-2.5 py-1.5 text-[11px] text-[#F43F5E] hover:bg-[#F43F5E]/10"
                >
                  <Trash2 className="h-3 w-3" /> Clear Media
                </button>
              )}
              <span className="text-[11px] text-[#C7B897]">
                JPG/PNG/WebP (5 MB) or MP4/WebM (20 MB)
              </span>
            </div>
            <div>
              <label htmlFor="cms-home-hero-url" className="block text-xs text-[#C7B897]">
                Hero Background URL
              </label>
              <input
                id="cms-home-hero-url"
                type="text"
                value={draft.home.heroBackgroundUrl}
                onChange={(e) =>
                  mutateDraft((prev) => ({
                    ...prev,
                    home: { ...prev.home, heroBackgroundUrl: e.target.value },
                  }))
                }
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-xs text-[#F6EFE0]"
              />
            </div>
            <div>
              <label htmlFor="cms-home-subtitle" className="block text-xs text-[#C7B897]">
                Hero Subtitle
              </label>
              <textarea
                id="cms-home-subtitle"
                rows={3}
                value={draft.home.heroSubtitle}
                onChange={(e) =>
                  mutateDraft((prev) => ({
                    ...prev,
                    home: { ...prev.home, heroSubtitle: e.target.value },
                  }))
                }
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
              />
            </div>
          </section>

          <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Conditional Google AdSense Slots
              </h2>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#F6EFE0]">
                <input
                  type="checkbox"
                  checked={draft.ads.enabled}
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      ads: { ...prev.ads, enabled: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 accent-[#D4A857]"
                />
                Enabled
              </label>
            </div>
            <p className="text-xs leading-relaxed text-[#C7B897]">
              When disabled or when any slot ID below is left blank, <strong className="text-[#F6EFE0]">nothing is rendered at all</strong> (zero height, no placeholder box, zero layout shift). Ads never appear inside booking modals, pop-ups, drawers, cookie banners, or the admin portal.
            </p>
            <div>
              <label htmlFor="cms-ad-client" className="block text-xs text-[#C7B897]">
                AdSense Client ID (e.g. ca-pub-1234567890123456)
              </label>
              <input
                id="cms-ad-client"
                type="text"
                value={draft.ads.clientId}
                placeholder="Leave blank to keep completely hidden"
                onChange={(e) =>
                  mutateDraft((prev) => ({
                    ...prev,
                    ads: { ...prev.ads, clientId: e.target.value },
                  }))
                }
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-xs text-[#F6EFE0]"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['homeSlotId', 'Home Editorial Slot ID'],
                  ['aboutSlotId', 'About Page Slot ID'],
                  ['aftercareSlotId', 'Aftercare Page Slot ID'],
                  ['healingSlotId', 'Healing Timeline Slot ID'],
                  ['faqSlotId', 'FAQ Page Slot ID'],
                ] as const
              ).map(([field, label]) => (
                <div key={field}>
                  <label htmlFor={`cms-${field}`} className="block text-[11px] text-[#C7B897]">
                    {label}
                  </label>
                  <input
                    id={`cms-${field}`}
                    type="text"
                    value={draft.ads[field]}
                    placeholder="Blank = hidden"
                    onChange={(e) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        ads: { ...prev.ads, [field]: e.target.value },
                      }))
                    }
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 font-mono text-xs text-[#F6EFE0]"
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6 lg:col-span-2">
            <h2 className="font-display text-base font-semibold text-[#EED084]">
              Optional Additional Legal Notes
            </h2>
            <p className="text-xs text-[#C7B897]">
              Canonical studio details, POPIA/GDPR clauses, AdSense disclosures, and EFT deposit rules remain synced automatically from studio configuration. Add optional supplemental notes below.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="cms-privacy-note" className="block text-xs text-[#C7B897]">
                  Additional Privacy Policy Note
                </label>
                <textarea
                  id="cms-privacy-note"
                  rows={4}
                  value={draft.legalNotes.privacyAdditionalNote}
                  placeholder="Optional supplemental clause appended to /privacy-policy"
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      legalNotes: { ...prev.legalNotes, privacyAdditionalNote: e.target.value },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
                />
              </div>
              <div>
                <label htmlFor="cms-terms-note" className="block text-xs text-[#C7B897]">
                  Additional Terms &amp; Conditions Note
                </label>
                <textarea
                  id="cms-terms-note"
                  rows={4}
                  value={draft.legalNotes.termsAdditionalNote}
                  placeholder="Optional supplemental clause appended to /terms"
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      legalNotes: { ...prev.legalNotes, termsAdditionalNote: e.target.value },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
                />
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 1B. STUDIO SETTINGS, BANKING & CONSENT PDF */}
      {subTab === 'settings' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <h2 className="font-display text-base font-semibold text-[#EED084]">
              Manual EFT Banking Details
            </h2>
            <p className="text-xs text-[#C7B897]">
              Banking details stay hidden until a client accepts their tattoo quotation on <code>/track</code>. Then they see these exact values and their mandatory <code>Tattoo-XXXXXX</code> reference.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['bankName', 'Bank Name', 'e.g. First National Bank (FNB)'],
                  ['accountHolder', 'Account Holder', 'RainSmiles Ink (Pty) Ltd'],
                  ['accountNumber', 'Account Number', 'Enter account number'],
                  ['branchCode', 'Branch Code', 'e.g. 250655'],
                  ['accountType', 'Account Type', 'e.g. Business Cheque'],
                ] as const
              ).map(([field, label, placeholder]) => (
                <div key={field} className={field === 'accountHolder' ? 'sm:col-span-2' : ''}>
                  <label htmlFor={`st-${field}`} className="block text-[11px] text-[#C7B897]">
                    {label}
                  </label>
                  <input
                    id={`st-${field}`}
                    type="text"
                    value={draft.studioSettings[field]}
                    placeholder={placeholder}
                    onChange={(e) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        studioSettings: { ...prev.studioSettings, [field]: e.target.value },
                      }))
                    }
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
                  />
                </div>
              ))}
              <div>
                <label htmlFor="st-deposit-pct" className="block text-[11px] text-[#C7B897]">
                  Required Deposit Percent (%)
                </label>
                <input
                  id="st-deposit-pct"
                  type="number"
                  min={10}
                  max={100}
                  value={draft.studioSettings.depositPercent}
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      studioSettings: {
                        ...prev.studioSettings,
                        depositPercent: Math.max(10, Math.min(100, Number(e.target.value) || 50)),
                      },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-xs text-[#F6EFE0]"
                />
              </div>
            </div>
          </section>

          <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <h2 className="font-display text-base font-semibold text-[#EED084]">
              Notifications, WhatsApp, Reg No &amp; Consent Form
            </h2>
            <div className="space-y-3">
              <div>
                <label htmlFor="st-notify-email" className="block text-[11px] text-[#C7B897]">
                  Admin Notification Email
                </label>
                <input
                  id="st-notify-email"
                  type="email"
                  value={draft.studioSettings.adminNotificationEmail}
                  placeholder="studio@rainsmilesink.co.za"
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      studioSettings: {
                        ...prev.studioSettings,
                        adminNotificationEmail: e.target.value,
                      },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 text-xs text-[#F6EFE0]"
                />
              </div>
              <div>
                <label htmlFor="st-whatsapp" className="block text-[11px] text-[#C7B897]">
                  WhatsApp Business Number (country code digits, e.g. 27821234567)
                </label>
                <input
                  id="st-whatsapp"
                  type="tel"
                  value={draft.studioSettings.whatsappNumber}
                  placeholder="27821234567"
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      studioSettings: {
                        ...prev.studioSettings,
                        whatsappNumber: e.target.value.replace(/[^\d]/g, ''),
                      },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-xs text-[#F6EFE0]"
                />
                <p className="mt-1 text-[10px] text-[#C7B897]">
                  Powers the bottom-left floating WhatsApp button and quote follow-up links. Leave blank to hide the floating button.
                </p>
              </div>
              <div>
                <label htmlFor="st-reg" className="block text-[11px] text-[#C7B897]">
                  Business Registration Number (displayed in footer &amp; quotes)
                </label>
                <input
                  id="st-reg"
                  type="text"
                  value={draft.studioSettings.businessRegNumber}
                  placeholder="e.g. 2024/123456/07"
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      studioSettings: {
                        ...prev.studioSettings,
                        businessRegNumber: e.target.value,
                      },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-xs text-[#F6EFE0]"
                />
              </div>

              <div>
                <label htmlFor="st-gcal-client-id" className="block text-[11px] text-[#C7B897]">
                  Google OAuth Client ID (Optional Live Calendar Sync)
                </label>
                <input
                  id="st-gcal-client-id"
                  type="text"
                  value={draft.studioSettings.googleCalendarClientId}
                  placeholder="xxxxxxxxxxxx-xxxxxxxxxxxxxxxx.apps.googleusercontent.com"
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      studioSettings: {
                        ...prev.studioSettings,
                        googleCalendarClientId: e.target.value,
                      },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-xs text-[#F6EFE0]"
                />
                <p className="mt-1 text-[10px] text-[#C7B897]">
                  Optional. Enables direct Google Sign-In inside the Google Calendar tab (requires <code className="text-[#EED084]">https://rainsmilesink.co.za</code> as an authorized JavaScript origin). Instant Calendar links and .ics exports always work without this.
                </p>
              </div>

              <div>
                <label htmlFor="st-gsc-verification" className="block text-[11px] text-[#C7B897]">
                  Google Search Console Verification
                </label>
                <input
                  id="st-gsc-verification"
                  type="text"
                  value={draft.studioSettings.googleSiteVerification ?? ''}
                  placeholder='Paste verification token or full <meta name="google-site-verification" ...> tag'
                  onChange={(e) => {
                    const nextRaw = e.target.value;
                    const normalized =
                      /[<>]/.test(nextRaw) || /\bcontent\s*=/i.test(nextRaw)
                        ? normalizeGoogleSiteVerification(nextRaw)
                        : nextRaw;
                    mutateDraft((prev) => ({
                      ...prev,
                      studioSettings: {
                        ...prev.studioSettings,
                        googleSiteVerification: normalized,
                      },
                    }));
                  }}
                  onBlur={(e) => {
                    const normalized = normalizeGoogleSiteVerification(e.target.value);
                    if (normalized !== (draft.studioSettings.googleSiteVerification ?? '')) {
                      mutateDraft((prev) => ({
                        ...prev,
                        studioSettings: {
                          ...prev.studioSettings,
                          googleSiteVerification: normalized,
                        },
                      }));
                    }
                  }}
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2 font-mono text-xs text-[#F6EFE0]"
                />
                <p className="mt-1 text-[10px] text-[#C7B897]">
                  Accepts either the full HTML meta tag from Google Search Console or just the content token. Saves to the global homepage &lt;head&gt;. No DNS changes required.
                </p>
              </div>

              <div className="border-t border-[#D4A857]/15 pt-4">
                <p className="text-[11px] font-medium text-[#EED084]">
                  Global Blank Disclosure &amp; Consent Form Template (PDF)
                </p>
                {draft.studioSettings.consentFormUrl ? (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border border-[#D4A857]/25 bg-[#06142B] px-3 py-2 text-xs">
                    {draft.studioSettings.consentFormUrl.startsWith('data:') ? (
                      <a
                        href={draft.studioSettings.consentFormUrl}
                        download={draft.studioSettings.consentFormName || 'consent-form.pdf'}
                        className="text-[#EED084] hover:underline"
                      >
                        {draft.studioSettings.consentFormName || 'Consent Form PDF'}
                      </a>
                    ) : (
                      <a
                        href={draft.studioSettings.consentFormUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#EED084] hover:underline"
                      >
                        {draft.studioSettings.consentFormName || 'Consent Form PDF'}
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          studioSettings: {
                            ...prev.studioSettings,
                            consentFormUrl: '',
                            consentFormName: '',
                          },
                        }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] text-[#F43F5E]"
                    >
                      <Trash2 className="h-3 w-3" /> Remove
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-[11px] text-[#C7B897]">No consent form uploaded yet.</p>
                )}
                <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                  <ImageUploadButton
                    label="Upload Consent PDF"
                    accept="application/pdf"
                    icon="pdf"
                    busy={uploadingKey === 'consent-pdf'}
                    onSelectFile={(file) =>
                      handleUpload(
                        'consent-pdf',
                        file,
                        (url, meta) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            studioSettings: {
                              ...prev.studioSettings,
                              consentFormUrl: url,
                              consentFormName: meta?.originalName || file.name,
                            },
                          })),
                        'pdf'
                      )
                    }
                  />
                  <span className="text-[11px] text-[#C7B897]">PDF only (max 10 MB)</span>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 1C. SCHEDULE & ARTISTS */}
      {subTab === 'scheduling' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-5 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <div>
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Booking Time Slots (HH:mm)
              </h2>
              <div className="mt-3 flex flex-wrap gap-2">
                <input
                  type="time"
                  value={newSlotTime}
                  onChange={(e) => setNewSlotTime(e.target.value)}
                  className="rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-1.5 font-mono text-xs text-[#F6EFE0]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const t = newSlotTime.trim();
                    if (!/^\d{2}:\d{2}$/.test(t)) return;
                    if (draft.scheduling.slotTimes.includes(t)) return;
                    mutateDraft((prev) => ({
                      ...prev,
                      scheduling: {
                        ...prev.scheduling,
                        slotTimes: [...prev.scheduling.slotTimes, t].sort(),
                      },
                    }));
                  }}
                  className="inline-flex items-center gap-1 rounded-sm bg-[#D4A857] px-3 py-1.5 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Time
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {draft.scheduling.slotTimes.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1 font-mono text-xs text-[#EED084]"
                  >
                    {t}
                    <button
                      type="button"
                      aria-label={`Remove ${t}`}
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          scheduling: {
                            ...prev.scheduling,
                            slotTimes: prev.scheduling.slotTimes.filter((x) => x !== t),
                          },
                        }))
                      }
                      className="text-[#C7B897] hover:text-[#F43F5E]"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="border-t border-[#D4A857]/15 pt-4">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Open Days of Week
              </h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {DAY_LABELS.map((label, dayIdx) => {
                  const active = draft.scheduling.availableDays.includes(dayIdx);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() =>
                        mutateDraft((prev) => {
                          const exists = prev.scheduling.availableDays.includes(dayIdx);
                          const next = exists
                            ? prev.scheduling.availableDays.filter((d) => d !== dayIdx)
                            : [...prev.scheduling.availableDays, dayIdx].sort();
                          return {
                            ...prev,
                            scheduling: { ...prev.scheduling, availableDays: next },
                          };
                        })
                      }
                      className={`rounded-sm border px-3 py-1.5 text-xs font-medium ${
                        active
                          ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                          : 'border-[#D4A857]/20 bg-[#06142B] text-[#C7B897]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-[#D4A857]/15 pt-4">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Blackout / Closed Dates
              </h2>
              <div className="mt-3 flex flex-wrap gap-2">
                <input
                  type="date"
                  value={newBlackoutDate}
                  onChange={(e) => setNewBlackoutDate(e.target.value)}
                  className="rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-1.5 font-mono text-xs text-[#F6EFE0]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(newBlackoutDate)) return;
                    if (draft.scheduling.blackoutDates.includes(newBlackoutDate)) return;
                    mutateDraft((prev) => ({
                      ...prev,
                      scheduling: {
                        ...prev.scheduling,
                        blackoutDates: [...prev.scheduling.blackoutDates, newBlackoutDate].sort(),
                      },
                    }));
                    setNewBlackoutDate('');
                  }}
                  className="inline-flex items-center gap-1 rounded-sm bg-[#D4A857] px-3 py-1.5 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
                >
                  <Plus className="h-3.5 w-3.5" /> Close Date
                </button>
              </div>
              {draft.scheduling.blackoutDates.length === 0 ? (
                <p className="mt-2 text-xs text-[#C7B897]">No blackout dates added.</p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {draft.scheduling.blackoutDates.map((d) => (
                    <span
                      key={d}
                      className="inline-flex items-center gap-1.5 rounded-sm border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-2.5 py-1 font-mono text-xs text-[#F6EFE0]"
                    >
                      {d}
                      <button
                        type="button"
                        aria-label={`Remove ${d}`}
                        onClick={() =>
                          mutateDraft((prev) => ({
                            ...prev,
                            scheduling: {
                              ...prev.scheduling,
                              blackoutDates: prev.scheduling.blackoutDates.filter((x) => x !== d),
                            },
                          }))
                        }
                        className="text-[#F43F5E] hover:text-white"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Studio Artists
              </h2>
              <button
                type="button"
                onClick={() => {
                  const newArtist: ArtistProfile = {
                    id: makeId('artist'),
                    name: 'Guest Artist',
                    role: 'Tattoo Artist',
                    specialtyLabel: 'Custom Design',
                    active: true,
                  };
                  mutateDraft((prev) => ({
                    ...prev,
                    scheduling: {
                      ...prev.scheduling,
                      artists: [...prev.scheduling.artists, newArtist],
                    },
                  }));
                }}
                className="inline-flex items-center gap-1 rounded-sm bg-[#D4A857] px-3 py-1.5 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Artist
              </button>
            </div>
            <div className="space-y-3">
              {draft.scheduling.artists.map((artist, idx) => (
                <div
                  key={artist.id}
                  className="space-y-2.5 border border-[#D4A857]/20 bg-[#06142B] p-4"
                >
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <div>
                      <label className="block text-[10px] text-[#C7B897]">Name</label>
                      <input
                        type="text"
                        value={artist.name}
                        placeholder="Artist name"
                        onChange={(e) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            scheduling: {
                              ...prev.scheduling,
                              artists: prev.scheduling.artists.map((a) =>
                                a.id === artist.id ? { ...a, name: e.target.value } : a
                              ),
                            },
                          }))
                        }
                        className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#C7B897]">Role</label>
                      <input
                        type="text"
                        value={artist.role}
                        placeholder="e.g. Lead Custom Tattoo Artist"
                        onChange={(e) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            scheduling: {
                              ...prev.scheduling,
                              artists: prev.scheduling.artists.map((a) =>
                                a.id === artist.id ? { ...a, role: e.target.value } : a
                              ),
                            },
                          }))
                        }
                        className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#C7B897]">Booking Specialty Label</label>
                      <input
                        type="text"
                        value={artist.specialtyLabel}
                        placeholder="Specialty"
                        onChange={(e) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            scheduling: {
                              ...prev.scheduling,
                              artists: prev.scheduling.artists.map((a) =>
                                a.id === artist.id ? { ...a, specialtyLabel: e.target.value } : a
                              ),
                            },
                          }))
                        }
                        className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-[#C7B897]">
                      <input
                        type="checkbox"
                        checked={artist.active}
                        onChange={(e) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            scheduling: {
                              ...prev.scheduling,
                              artists: prev.scheduling.artists.map((a) =>
                                a.id === artist.id ? { ...a, active: e.target.checked } : a
                              ),
                            },
                          }))
                        }
                        className="accent-[#D4A857]"
                      />
                      Active in booking form
                    </label>
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          mutateDraft((prev) => ({
                            ...prev,
                            scheduling: {
                              ...prev.scheduling,
                              artists: prev.scheduling.artists.filter((a) => a.id !== artist.id),
                            },
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-[#F43F5E]"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* 2. PORTFOLIO & CATEGORIES */}
      {subTab === 'portfolio' && (
        <div className="space-y-6">
          <section className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6">
            <h2 className="font-display text-base font-semibold text-[#EED084]">
              Portfolio Categories
            </h2>
            <p className="mt-1 text-xs text-[#C7B897]">
              “Main” is protected as the default fallback category so items never show an empty category label.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <input
                type="text"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="New category name…"
                className="w-60 rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-1.5 text-xs text-[#F6EFE0]"
              />
              <button
                type="button"
                onClick={handleAddCategory}
                className="inline-flex items-center gap-1 rounded-sm bg-[#D4A857] px-3.5 py-1.5 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Category
              </button>
            </div>
            <ul className="mt-4 space-y-2">
              {draft.portfolioCategories.map((cat) => (
                <li
                  key={cat}
                  className="flex flex-wrap items-center justify-between gap-2 border border-[#D4A857]/15 bg-[#06142B] px-3 py-2 text-xs"
                >
                  <span className="font-medium text-[#F6EFE0]">
                    {cat}
                    {cat === 'Main' && (
                      <span className="ml-2 font-mono text-[10px] text-[#D4A857]">(Default)</span>
                    )}
                  </span>
                  {cat !== 'Main' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={renameTargets[cat] ?? ''}
                        onChange={(e) =>
                          setRenameTargets((prev) => ({ ...prev, [cat]: e.target.value }))
                        }
                        placeholder="Rename to…"
                        className="w-40 rounded-sm border border-[#D4A857]/25 bg-[#0B1F3D] px-2 py-1 text-[11px] text-[#F6EFE0]"
                      />
                      <button
                        type="button"
                        onClick={() => handleRenameCategory(cat)}
                        className="border border-[#D4A857]/35 px-2.5 py-1 text-[11px] text-[#EED084] hover:border-[#EED084]"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(cat)}
                        className="inline-flex items-center gap-1 border border-[#F43F5E]/40 px-2.5 py-1 text-[11px] text-[#F43F5E] hover:bg-[#F43F5E]/10"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Portfolio Posts
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAutoOptimizeModal(true)}
                  disabled={draft.portfolioItems.length === 0}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border border-[#D4A857]/45 bg-[#06142B] px-3.5 py-2 text-xs font-semibold text-[#EED084] transition-colors hover:border-[#EED084] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  Auto-Optimize Existing Gallery
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkUpload((v) => !v)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-sm border px-3.5 py-2 text-xs font-semibold transition-colors ${
                    showBulkUpload
                      ? 'border-[#EED084] bg-[#D4A857]/15 text-[#EED084]'
                      : 'border-[#D4A857]/45 bg-[#06142B] text-[#EED084] hover:border-[#EED084]'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {showBulkUpload ? 'Hide Bulk Upload' : 'Bulk Upload'}
                </button>
                <button
                  type="button"
                  onClick={handleAddPortfolioItem}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-sm bg-[#D4A857] px-3.5 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Portfolio Item
                </button>
              </div>
            </div>

            {showAutoOptimizeModal && (
              <Suspense fallback={null}>
                <GalleryAutoOptimizeModal
                  items={draft.portfolioItems}
                  onSaveItemImage={handleSaveOptimizedItemImage}
                  onSaveBatchItemImages={handleSaveBatchItemImages}
                  onClose={() => setShowAutoOptimizeModal(false)}
                />
              </Suspense>
            )}

            {showBulkUpload && (
              <Suspense
                fallback={
                  <div className="border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-6 text-center text-xs text-[#C7B897]">
                    Loading bulk upload tool…
                  </div>
                }
              >
                <BulkPortfolioUploadPanel
                  categories={draft.portfolioCategories}
                  defaultArtist={
                    draft.scheduling.artists.find((a) => a.active)?.name || 'RainSmiles'
                  }
                  onPublishBatch={handlePublishBulkBatch}
                  onClose={() => setShowBulkUpload(false)}
                />
              </Suspense>
            )}

            {draft.portfolioItems.length === 0 ? (
              <div className="border border-[#D4A857]/20 bg-[#0B1F3D]/60 p-8 text-center text-xs text-[#C7B897]">
                No portfolio items yet. Click “Add Portfolio Item” to publish your first work.
              </div>
            ) : (
              draft.portfolioItems.map((item, idx) => (
              <div
                key={item.id}
                className="grid gap-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5 md:grid-cols-12"
              >
                <div className="space-y-2 md:col-span-3">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt={item.alt}
                      className="h-44 w-full border border-[#D4A857]/25 bg-[#06142B] object-cover"
                    />
                  ) : (
                    <div className="flex h-44 w-full items-center justify-center border border-[#D4A857]/25 bg-[#06142B] p-3 text-center text-[11px] text-[#C7B897]">
                      No photo set
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <ImageUploadButton
                      label="Swap Photo"
                      busy={uploadingKey === item.id}
                      onSelectFile={(file) =>
                        handleUpload(item.id, file, (url) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            portfolioItems: prev.portfolioItems.map((p) =>
                              p.id === item.id ? { ...p, imageUrl: url } : p
                            ),
                          }))
                        )
                      }
                    />
                    {item.imageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          mutateDraft((prev) => ({
                            ...prev,
                            portfolioItems: prev.portfolioItems.map((p) =>
                              p.id === item.id ? { ...p, imageUrl: '' } : p
                            ),
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-sm border border-[#F43F5E]/40 px-2.5 py-1.5 text-[11px] text-[#F43F5E] hover:bg-[#F43F5E]/10"
                      >
                        <Trash2 className="h-3 w-3" /> Clear Photo
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 md:col-span-9">
                  <div>
                    <label className="block text-[11px] text-[#C7B897]">Title</label>
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.map((p) =>
                            p.id === item.id ? { ...p, title: e.target.value } : p
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#C7B897]">Category</label>
                    <select
                      value={draft.portfolioCategories.includes(item.category) ? item.category : 'Main'}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.map((p) =>
                            p.id === item.id ? { ...p, category: e.target.value || 'Main' } : p
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    >
                      {draft.portfolioCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#C7B897]">Style Label</label>
                    <input
                      type="text"
                      value={item.styleLabel}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.map((p) =>
                            p.id === item.id ? { ...p, styleLabel: e.target.value } : p
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#C7B897]">Artist</label>
                    <input
                      type="text"
                      value={item.artist}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.map((p) =>
                            p.id === item.id ? { ...p, artist: e.target.value } : p
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#C7B897]">Placement</label>
                    <input
                      type="text"
                      value={item.placement}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.map((p) =>
                            p.id === item.id ? { ...p, placement: e.target.value } : p
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#C7B897]">Story / Caption</label>
                    <textarea
                      rows={2}
                      value={item.story}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.map((p) =>
                            p.id === item.id ? { ...p, story: e.target.value } : p
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#C7B897]">Image Alt Text</label>
                    <input
                      type="text"
                      value={item.alt}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.map((p) =>
                            p.id === item.id ? { ...p, alt: e.target.value } : p
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: moveItem(prev.portfolioItems, idx, -1),
                        }))
                      }
                      className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#C7B897] hover:text-[#F6EFE0] disabled:opacity-40"
                    >
                      <ArrowUp className="h-3 w-3" /> Up
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.portfolioItems.length - 1}
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: moveItem(prev.portfolioItems, idx, 1),
                        }))
                      }
                      className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#C7B897] hover:text-[#F6EFE0] disabled:opacity-40"
                    >
                      <ArrowDown className="h-3 w-3" /> Down
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          portfolioItems: prev.portfolioItems.filter((p) => p.id !== item.id),
                        }))
                      }
                      className="inline-flex items-center gap-1 border border-[#F43F5E]/40 px-2.5 py-1 text-[11px] text-[#F43F5E] hover:bg-[#F43F5E]/10"
                    >
                      <Trash2 className="h-3 w-3" /> Delete Post
                    </button>
                  </div>
                </div>
              </div>
              ))
            )}
          </section>
        </div>
      )}

      {/* 3. AFTERCARE HEALED GALLERY */}
      {subTab === 'healed' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                Finished &amp; Healed Tattoos Gallery (/aftercare)
              </h2>
              <p className="text-xs text-[#C7B897]">
                Showcase healed client tattoos directly on the Aftercare Guide page.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddHealedItem}
              className="inline-flex items-center gap-1.5 rounded-sm bg-[#D4A857] px-3.5 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Healed Photo
            </button>
          </div>

          {draft.healedGallery.length === 0 ? (
            <div className="border border-[#D4A857]/20 bg-[#0B1F3D]/60 p-8 text-center text-xs text-[#C7B897]">
              No healed tattoo photos yet. Click “Add Healed Photo” to publish your first gallery entry.
            </div>
          ) : (
            draft.healedGallery.map((item, idx) => (
              <div
                key={item.id}
                className="grid gap-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5 md:grid-cols-12"
              >
                <div className="space-y-2 md:col-span-3">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt={item.alt}
                      className="h-40 w-full border border-[#D4A857]/25 bg-[#06142B] object-cover"
                    />
                  ) : (
                    <div className="flex h-40 w-full items-center justify-center border border-[#D4A857]/25 bg-[#06142B] p-3 text-center text-[11px] text-[#C7B897]">
                      No photo set
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <ImageUploadButton
                      label="Swap Photo"
                      busy={uploadingKey === item.id}
                      onSelectFile={(file) =>
                        handleUpload(item.id, file, (url) =>
                          mutateDraft((prev) => ({
                            ...prev,
                            healedGallery: prev.healedGallery.map((h) =>
                              h.id === item.id ? { ...h, imageUrl: url } : h
                            ),
                          }))
                        )
                      }
                    />
                    {item.imageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          mutateDraft((prev) => ({
                            ...prev,
                            healedGallery: prev.healedGallery.map((h) =>
                              h.id === item.id ? { ...h, imageUrl: '' } : h
                            ),
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-sm border border-[#F43F5E]/40 px-2.5 py-1.5 text-[11px] text-[#F43F5E] hover:bg-[#F43F5E]/10"
                      >
                        <Trash2 className="h-3 w-3" /> Clear Photo
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 md:col-span-9">
                  <div>
                    <label className="block text-[11px] text-[#C7B897]">Title</label>
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          healedGallery: prev.healedGallery.map((h) =>
                            h.id === item.id ? { ...h, title: e.target.value } : h
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#C7B897]">Timeframe</label>
                    <input
                      type="text"
                      value={item.timeframe}
                      placeholder="e.g. Healed 6 weeks"
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          healedGallery: prev.healedGallery.map((h) =>
                            h.id === item.id ? { ...h, timeframe: e.target.value } : h
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#C7B897]">Caption</label>
                    <textarea
                      rows={2}
                      value={item.caption}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          healedGallery: prev.healedGallery.map((h) =>
                            h.id === item.id ? { ...h, caption: e.target.value } : h
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#C7B897]">Image Alt Text</label>
                    <input
                      type="text"
                      value={item.alt}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          healedGallery: prev.healedGallery.map((h) =>
                            h.id === item.id ? { ...h, alt: e.target.value } : h
                          ),
                        }))
                      }
                      className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 sm:col-span-2">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          healedGallery: moveItem(prev.healedGallery, idx, -1),
                        }))
                      }
                      className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#C7B897] disabled:opacity-40"
                    >
                      <ArrowUp className="h-3 w-3" /> Up
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.healedGallery.length - 1}
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          healedGallery: moveItem(prev.healedGallery, idx, 1),
                        }))
                      }
                      className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#C7B897] disabled:opacity-40"
                    >
                      <ArrowDown className="h-3 w-3" /> Down
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          healedGallery: prev.healedGallery.filter((h) => h.id !== item.id),
                        }))
                      }
                      className="inline-flex items-center gap-1 border border-[#F43F5E]/40 px-2.5 py-1 text-[11px] text-[#F43F5E]"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. ABOUT EDITOR WITH LIVE SPLIT PREVIEW */}
      {subTab === 'about' && (
        <div className="grid gap-6 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-6">
            <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5">
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                About Hero &amp; Artist Portrait
              </h2>
              <div className="flex flex-wrap items-center gap-2.5">
                <ImageUploadButton
                  label="Swap About Hero (Image / Video)"
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                  icon={draft.about.heroMediaType === 'video' ? 'video' : 'image'}
                  busy={uploadingKey === 'about-hero'}
                  onSelectFile={(file) =>
                    handleUpload(
                      'about-hero',
                      file,
                      (url, meta) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          about: {
                            ...prev.about,
                            heroBackgroundUrl: url,
                            heroMediaType: meta?.mimeType?.startsWith('video/') ? 'video' : 'image',
                            heroPosterUrl:
                              meta?.posterUrl ??
                              (meta?.mimeType?.startsWith('video/') ? prev.about.heroPosterUrl : ''),
                          },
                        })),
                      'hero'
                    )
                  }
                />
                {draft.about.heroBackgroundUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      mutateDraft((prev) => ({
                        ...prev,
                        about: {
                          ...prev.about,
                          heroBackgroundUrl: '',
                          heroMediaType: 'image',
                          heroPosterUrl: '',
                        },
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-sm border border-[#F43F5E]/40 px-2.5 py-1.5 text-[11px] text-[#F43F5E] hover:bg-[#F43F5E]/10"
                  >
                    <Trash2 className="h-3 w-3" /> Clear Hero
                  </button>
                )}
                <ImageUploadButton
                  label="Swap Artist Portrait"
                  busy={uploadingKey === 'about-artist'}
                  onSelectFile={(file) =>
                    handleUpload('about-artist', file, (url) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        about: { ...prev.about, artistImageUrl: url },
                      }))
                    )
                  }
                />
                {draft.about.artistImageUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      mutateDraft((prev) => ({
                        ...prev,
                        about: { ...prev.about, artistImageUrl: '' },
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-sm border border-[#F43F5E]/40 px-2.5 py-1.5 text-[11px] text-[#F43F5E] hover:bg-[#F43F5E]/10"
                  >
                    <Trash2 className="h-3 w-3" /> Clear Portrait
                  </button>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] text-[#C7B897]">Artist Title</label>
                  <input
                    type="text"
                    value={draft.about.artistTitle}
                    onChange={(e) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        about: { ...prev.about, artistTitle: e.target.value },
                      }))
                    }
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#C7B897]">Portrait Alt Text</label>
                  <input
                    type="text"
                    value={draft.about.artistImageAlt}
                    onChange={(e) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        about: { ...prev.about, artistImageAlt: e.target.value },
                      }))
                    }
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B897]">Intro Subtitle</label>
                <textarea
                  rows={2}
                  value={draft.about.introSubtitle}
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      about: { ...prev.about, introSubtitle: e.target.value },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B897]">Partnerships Disclaimer</label>
                <textarea
                  rows={3}
                  value={draft.about.partnershipsDisclaimer}
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      about: { ...prev.about, partnershipsDisclaimer: e.target.value },
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                />
              </div>
            </section>

            <section className="space-y-4 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-[#EED084]">
                  Story Chapters
                </h2>
                <button
                  type="button"
                  onClick={handleAddChapter}
                  className="inline-flex items-center gap-1 rounded-sm bg-[#D4A857] px-3 py-1.5 text-[11px] font-semibold text-[#06142B] hover:bg-[#EED084]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Chapter
                </button>
              </div>
              {draft.about.chapters.map((chapter, idx) => (
                <div
                  key={chapter.id}
                  className="space-y-2.5 border border-[#D4A857]/20 bg-[#06142B] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={chapter.heading}
                      onChange={(e) =>
                        mutateDraft((prev) => ({
                          ...prev,
                          about: {
                            ...prev.about,
                            chapters: prev.about.chapters.map((c) =>
                              c.id === chapter.id ? { ...c, heading: e.target.value } : c
                            ),
                          },
                        }))
                      }
                      className="flex-1 rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-1.5 text-xs font-semibold text-[#EED084]"
                    />
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          about: {
                            ...prev.about,
                            chapters: moveItem(prev.about.chapters, idx, -1),
                          },
                        }))
                      }
                      className="border border-[#D4A857]/25 p-1 text-[#C7B897] disabled:opacity-30"
                      aria-label="Move chapter up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === draft.about.chapters.length - 1}
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          about: {
                            ...prev.about,
                            chapters: moveItem(prev.about.chapters, idx, 1),
                          },
                        }))
                      }
                      className="border border-[#D4A857]/25 p-1 text-[#C7B897] disabled:opacity-30"
                      aria-label="Move chapter down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        mutateDraft((prev) => ({
                          ...prev,
                          about: {
                            ...prev.about,
                            chapters: prev.about.chapters.filter((c) => c.id !== chapter.id),
                          },
                        }))
                      }
                      className="border border-[#F43F5E]/40 p-1 text-[#F43F5E]"
                      aria-label="Delete chapter"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <label className="block text-[10px] text-[#C7B897]">
                    Paragraphs (separate paragraphs with a blank line)
                  </label>
                  <textarea
                    rows={5}
                    value={chapter.paragraphs.join('\n\n')}
                    onChange={(e) => {
                      const nextParas = e.target.value
                        .split(/\n{2,}/)
                        .map((p) => p.trim())
                        .filter(Boolean);
                      mutateDraft((prev) => ({
                        ...prev,
                        about: {
                          ...prev.about,
                          chapters: prev.about.chapters.map((c) =>
                            c.id === chapter.id
                              ? { ...c, paragraphs: nextParas.length > 0 ? nextParas : [''] }
                              : c
                          ),
                        },
                      }));
                    }}
                    className="w-full rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D] px-2.5 py-2 text-xs leading-relaxed text-[#F6EFE0]"
                  />
                </div>
              ))}
            </section>
          </div>

          {/* Live Split Preview */}
          <div className="xl:col-span-6">
            <div className="sticky top-6 overflow-hidden border border-[#D4A857]/40 bg-[#06142B]">
              <div className="border-b border-[#D4A857]/25 bg-[#051024] px-4 py-2 text-[11px] font-mono uppercase tracking-[0.12em] text-[#EED084]">
                Live About Page Preview (Unsaved Draft)
              </div>
              <div className="max-h-[75vh] overflow-y-auto">
                <AboutPreviewContent about={draft.about} previewMode />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. FAQ MANAGER */}
      {subTab === 'faq' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#EED084]">
                FAQ Manager (/faq &amp; Schema JSON-LD)
              </h2>
              <p className="text-xs text-[#C7B897]">
                Changes sync automatically to the public /faq page and search-engine FAQPage structured data.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddFaq}
              className="inline-flex items-center gap-1.5 rounded-sm bg-[#D4A857] px-3.5 py-2 text-xs font-semibold text-[#06142B] hover:bg-[#EED084]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add FAQ Item
            </button>
          </div>

          {draft.faqItems.length === 0 ? (
            <div className="border border-[#D4A857]/20 bg-[#0B1F3D]/60 p-8 text-center text-xs text-[#C7B897]">
              No FAQ entries currently published. Click “Add FAQ Item” to create one.
            </div>
          ) : (
            draft.faqItems.map((entry, idx) => (
            <div
              key={entry.id}
              className="space-y-3 border border-[#D4A857]/25 bg-[#0B1F3D]/80 p-5"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] text-[#C7B897]">Category</label>
                  <input
                    type="text"
                    value={entry.category}
                    onChange={(e) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        faqItems: prev.faqItems.map((f) =>
                          f.id === entry.id ? { ...f, category: e.target.value } : f
                        ),
                      }))
                    }
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-[#C7B897]">Question</label>
                  <input
                    type="text"
                    value={entry.question}
                    onChange={(e) =>
                      mutateDraft((prev) => ({
                        ...prev,
                        faqItems: prev.faqItems.map((f) =>
                          f.id === entry.id ? { ...f, question: e.target.value } : f
                        ),
                      }))
                    }
                    className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-[#C7B897]">Answer</label>
                <textarea
                  rows={3}
                  value={entry.answer}
                  onChange={(e) =>
                    mutateDraft((prev) => ({
                      ...prev,
                      faqItems: prev.faqItems.map((f) =>
                        f.id === entry.id ? { ...f, answer: e.target.value } : f
                      ),
                    }))
                  }
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-2.5 py-1.5 text-xs text-[#F6EFE0]"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() =>
                    mutateDraft((prev) => ({
                      ...prev,
                      faqItems: moveItem(prev.faqItems, idx, -1),
                    }))
                  }
                  className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#C7B897] disabled:opacity-40"
                >
                  <ArrowUp className="h-3 w-3" /> Up
                </button>
                <button
                  type="button"
                  disabled={idx === draft.faqItems.length - 1}
                  onClick={() =>
                    mutateDraft((prev) => ({
                      ...prev,
                      faqItems: moveItem(prev.faqItems, idx, 1),
                    }))
                  }
                  className="inline-flex items-center gap-1 border border-[#D4A857]/30 px-2.5 py-1 text-[11px] text-[#C7B897] disabled:opacity-40"
                >
                  <ArrowDown className="h-3 w-3" /> Down
                </button>
                <button
                  type="button"
                  onClick={() =>
                    mutateDraft((prev) => ({
                      ...prev,
                      faqItems: prev.faqItems.filter((f) => f.id !== entry.id),
                    }))
                  }
                  className="inline-flex items-center gap-1 border border-[#F43F5E]/40 px-2.5 py-1 text-[11px] text-[#F43F5E]"
                >
                  <Trash2 className="h-3 w-3" /> Delete FAQ
                </button>
              </div>
            </div>
            ))
          )}
        </div>
      )}

      {pendingMediaEdit?.file && (
        <Suspense fallback={null}>
          <MediaMiniEditorModal
            file={pendingMediaEdit.file}
            title={
              pendingMediaEdit.contextHint === 'hero'
                ? 'Edit Hero Background / Video Poster'
                : 'Edit Studio Gallery Photo'
            }
            contextHint={pendingMediaEdit.contextHint}
            onCancel={() => setPendingMediaEdit(null)}
            onConfirm={handleConfirmMediaEdit}
          />
        </Suspense>
      )}
    </div>
  );
}
