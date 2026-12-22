import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Camera,
  Check,
  Crop,
  FlipHorizontal,
  FlipVertical,
  Hand,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';
import { hasCanvasTransparentPixels } from '../utils/imageCompress.ts';

export interface MediaMiniEditorResult {
  file: File;
  bypassed: boolean;
  posterDataUrl?: string | null;
}

export type MediaEditorContextHint = 'gallery' | 'hero' | 'reference' | 'receipt' | 'disclosure';

interface MediaMiniEditorModalProps {
  file: File | null;
  title?: string;
  contextHint?: MediaEditorContextHint;
  onCancel: () => void;
  onConfirm: (result: MediaMiniEditorResult) => void;
}

type AspectPreset = 'free' | '1:1' | '4:5' | '4:3' | '16:9';
type MobileTab = 'crop' | 'rotate' | 'light';

interface CropRect {
  x: number; // 0..1 relative to canvas width
  y: number; // 0..1 relative to canvas height
  w: number; // min..1
  h: number; // min..1
}

interface ImageBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ASPECT_VALUES: Record<AspectPreset, number | null> = {
  free: null,
  '1:1': 1,
  '4:5': 4 / 5,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
};

const MAX_WORKING_EDGE = 2048;
const PORTFOLIO_MAX_WIDTH = 960;
const HERO_MAX_WIDTH = 1280;
const PORTFOLIO_JPEG_QUALITY = 0.78;
const HERO_JPEG_QUALITY = 0.8;
const MIN_CROP_NORM = 0.14;
const TOUCH_HIT_RADIUS_CSS_PX = 34;

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const mins = Math.floor(sec / 60);
  const rem = (sec % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${rem}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function supportsCanvasFilter(ctx: CanvasRenderingContext2D): boolean {
  try {
    if (!('filter' in ctx)) return false;
    const prev = ctx.filter;
    ctx.filter = 'brightness(110%)';
    const supported = ctx.filter === 'brightness(110%)';
    ctx.filter = prev;
    return supported;
  } catch {
    return false;
  }
}

/** Fast 256-entry lookup table fallback for browsers without ctx.filter (older iOS Safari) */
function applyBrightnessContrastLUT(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  brightnessPct: number,
  contrastPct: number
) {
  if (brightnessPct === 100 && contrastPct === 100) return;
  const lut = new Uint8Array(256);
  const b = brightnessPct / 100;
  const c = contrastPct / 100;
  for (let i = 0; i < 256; i++) {
    const v = (i * b - 128) * c + 128;
    lut[i] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
  }
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lut[data[i]!]!;
    data[i + 1] = lut[data[i + 1]!]!;
    data[i + 2] = lut[data[i + 2]!]!;
  }
  ctx.putImageData(imgData, 0, 0);
}

/** Compute preview canvas dimensions matched to the current photo orientation */
function computeStageSize(
  natW: number,
  natH: number,
  rotation: 0 | 90 | 180 | 270
): { w: number; h: number } {
  const swap = rotation === 90 || rotation === 270;
  const srcW = Math.max(1, swap ? natH : natW);
  const srcH = Math.max(1, swap ? natW : natH);
  const ratio = clamp(srcW / srcH, 0.56, 1.85);
  if (ratio >= 1) {
    const w = 720;
    const h = Math.round(w / ratio);
    return { w, h };
  }
  const h = 720;
  const w = Math.round(h * ratio);
  return { w, h };
}

/** Fit the photo cleanly inside the stage with minimal breathing margin */
function computeBaseFit(
  srcW: number,
  srcH: number,
  stageW: number,
  stageH: number,
  pad = 16
): number {
  return Math.min((stageW - pad * 2) / Math.max(1, srcW), (stageH - pad * 2) / Math.max(1, srcH));
}

function getImageBoundsNorm(
  natW: number,
  natH: number,
  rotation: 0 | 90 | 180 | 270,
  stageW: number,
  stageH: number,
  zoom: number,
  panX: number,
  panY: number
): ImageBounds {
  const swap = rotation === 90 || rotation === 270;
  const srcW = swap ? natH : natW;
  const srcH = swap ? natW : natH;
  const scale = computeBaseFit(srcW, srcH, stageW, stageH) * zoom;
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const x = clamp((stageW / 2 + panX - drawW / 2) / stageW, 0, 1);
  const y = clamp((stageH / 2 + panY - drawH / 2) / stageH, 0, 1);
  const r = clamp((stageW / 2 + panX + drawW / 2) / stageW, 0, 1);
  const b = clamp((stageH / 2 + panY + drawH / 2) / stageH, 0, 1);
  return {
    x,
    y,
    w: Math.max(MIN_CROP_NORM, r - x),
    h: Math.max(MIN_CROP_NORM, b - y),
  };
}

function computePresetCrop(
  preset: AspectPreset,
  stageW: number,
  stageH: number,
  bounds?: ImageBounds
): CropRect {
  const box = bounds || { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
  const ratio = ASPECT_VALUES[preset];
  if (!ratio) {
    return { x: box.x, y: box.y, w: box.w, h: box.h };
  }
  const boxPxW = box.w * stageW;
  const boxPxH = box.h * stageH;
  let cropPxW = boxPxW;
  let cropPxH = cropPxW / ratio;
  if (cropPxH > boxPxH) {
    cropPxH = boxPxH;
    cropPxW = cropPxH * ratio;
  }
  const wNorm = clamp(cropPxW / stageW, MIN_CROP_NORM, 1);
  const hNorm = clamp(cropPxH / stageH, MIN_CROP_NORM, 1);
  return {
    x: clamp(box.x + (box.w - wNorm) / 2, 0, 1 - wNorm),
    y: clamp(box.y + (box.h - hNorm) / 2, 0, 1 - hNorm),
    w: wNorm,
    h: hNorm,
  };
}

/** Decode and optionally downscale very large phone photos once so editing stays instant */
async function loadWorkingSource(
  file: File
): Promise<{ source: HTMLCanvasElement | HTMLImageElement; width: number; height: number; cleanup?: () => void }> {
  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = 'async';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Unable to decode image preview.'));
    img.src = objectUrl;
  });

  const natW = img.naturalWidth || 1;
  const natH = img.naturalHeight || 1;
  const maxEdge = Math.max(natW, natH);
  if (maxEdge <= MAX_WORKING_EDGE) {
    return { source: img, width: natW, height: natH, cleanup: () => URL.revokeObjectURL(objectUrl) };
  }

  // Downscale once onto a reusable working canvas so mobile Safari never lags on 12MP–48MP photos
  const scale = MAX_WORKING_EDGE / maxEdge;
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));
  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d');
  if (!ctx) {
    return { source: img, width: natW, height: natH, cleanup: () => URL.revokeObjectURL(objectUrl) };
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(objectUrl);
  return { source: work, width: w, height: h };
}

export function MediaMiniEditorModal({
  file,
  title,
  contextHint = 'gallery',
  onCancel,
  onConfirm,
}: MediaMiniEditorModalProps) {
  const isVideo = Boolean(file?.type.startsWith('video/'));
  const isPdf = Boolean(file?.type === 'application/pdf');
  const bypassRecommended = contextHint === 'receipt' || contextHint === 'disclosure';

  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('crop');

  // Image editor state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const workingSourceRef = useRef<{
    source: HTMLCanvasElement | HTMLImageElement;
    width: number;
    height: number;
    cleanup?: () => void;
  } | null>(null);
  const [imgMeta, setImgMeta] = useState<{ w: number; h: number } | null>(null);
  const [aspect, setAspect] = useState<AspectPreset>('free');
  const [dragTool, setDragTool] = useState<'crop' | 'pan'>('crop');
  const [crop, setCrop] = useState<CropRect>({ x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);

  // Video editor state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [posterDataUrl, setPosterDataUrl] = useState<string | null>(null);

  // Pointer & pinch tracking refs
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const dragStateRef = useRef<{
    kind: 'move' | 'pan' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    startCrop: CropRect;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  const stage = useMemo(() => {
    if (!imgMeta) return { w: 640, h: 480 };
    return computeStageSize(imgMeta.w, imgMeta.h, rotation);
  }, [imgMeta, rotation]);

  // Pass PDFs straight through
  useEffect(() => {
    if (file && isPdf) {
      onConfirm({ file, bypassed: true });
    }
  }, [file, isPdf, onConfirm]);

  // Lock background scroll while modal is open
  useEffect(() => {
    if (!file || isPdf) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [file, isPdf]);

  // Reset controls & load media on file change
  useEffect(() => {
    if (!file || isPdf) {
      setObjectUrl(null);
      setImgMeta(null);
      return;
    }

    setEditorError(null);
    setBusy(false);
    setMobileTab('crop');
    setAspect('free');
    setDragTool('crop');
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setBrightness(100);
    setContrast(100);
    setVideoDuration(0);
    setVideoPlaying(false);
    setCurrentTime(0);
    setTrimStart(0);
    setTrimEnd(0);
    setPosterDataUrl(null);
    activePointersRef.current.clear();
    pinchStateRef.current = null;
    dragStateRef.current = null;

    if (isVideo) {
      const url = URL.createObjectURL(file);
      setObjectUrl(url);
      setImgMeta(null);
      return () => {
        URL.revokeObjectURL(url);
      };
    }

    setObjectUrl(null);
    let cancelled = false;
    loadWorkingSource(file)
      .then((loaded) => {
        if (cancelled) {
          loaded.cleanup?.();
          return;
        }
        workingSourceRef.current?.cleanup?.();
        workingSourceRef.current = loaded;
        setImgMeta({ w: loaded.width, h: loaded.height });
        const nextStage = computeStageSize(loaded.width, loaded.height, 0);
        const bounds = getImageBoundsNorm(loaded.width, loaded.height, 0, nextStage.w, nextStage.h, 1, 0, 0);
        setCrop(computePresetCrop('free', nextStage.w, nextStage.h, bounds));
      })
      .catch(() => {
        if (!cancelled) {
          setEditorError('Unable to decode image preview. Tap "Use Original" to upload as-is.');
        }
      });

    return () => {
      cancelled = true;
      workingSourceRef.current?.cleanup?.();
      workingSourceRef.current = null;
    };
  }, [file, isVideo, isPdf]);

  // Refit crop cleanly when rotating so the frame always matches the oriented photo
  const applyRotation = (delta: 90 | 270) => {
    setRotation((prev) => {
      const next = ((prev + delta) % 360) as 0 | 90 | 180 | 270;
      if (imgMeta) {
        const nextStage = computeStageSize(imgMeta.w, imgMeta.h, next);
        const bounds = getImageBoundsNorm(imgMeta.w, imgMeta.h, next, nextStage.w, nextStage.h, 1, 0, 0);
        setCrop(computePresetCrop(aspect, nextStage.w, nextStage.h, bounds));
      }
      return next;
    });
    setPanX(0);
    setPanY(0);
  };

  // Draw crisp preview (brightness/contrast applied via GPU CSS filter during editing for 60fps mobile speed)
  const drawImageCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const loaded = workingSourceRef.current;
    if (!canvas || !loaded || !imgMeta) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { w: stageW, h: stageH } = stage;
    if (canvas.width !== stageW || canvas.height !== stageH) {
      canvas.width = stageW;
      canvas.height = stageH;
    }

    ctx.save();
    ctx.clearRect(0, 0, stageW, stageH);
    ctx.fillStyle = '#051024';
    ctx.fillRect(0, 0, stageW, stageH);

    const rotRad = (rotation * Math.PI) / 180;
    const swapDims = rotation === 90 || rotation === 270;
    const srcW = swapDims ? loaded.height : loaded.width;
    const srcH = swapDims ? loaded.width : loaded.height;
    const drawScale = computeBaseFit(srcW, srcH, stageW, stageH) * zoom;

    ctx.save();
    ctx.translate(stageW / 2 + panX, stageH / 2 + panY);
    ctx.rotate(rotRad);
    ctx.scale(flipH ? -drawScale : drawScale, flipV ? -drawScale : drawScale);
    ctx.drawImage(loaded.source, -loaded.width / 2, -loaded.height / 2);
    ctx.restore();

    // Dim area outside crop frame
    const cx = Math.round(crop.x * stageW);
    const cy = Math.round(crop.y * stageH);
    const cw = Math.round(crop.w * stageW);
    const ch = Math.round(crop.h * stageH);

    ctx.fillStyle = 'rgba(5, 16, 36, 0.58)';
    ctx.fillRect(0, 0, stageW, cy);
    ctx.fillRect(0, cy + ch, stageW, stageH - (cy + ch));
    ctx.fillRect(0, cy, cx, ch);
    ctx.fillRect(cx + cw, cy, stageW - (cx + cw), ch);

    // Crisp outline + rule-of-thirds guides
    ctx.strokeStyle = '#EED084';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(cx, cy, cw, ch);

    ctx.strokeStyle = 'rgba(238, 208, 132, 0.32)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(cx + cw / 3, cy);
    ctx.lineTo(cx + cw / 3, cy + ch);
    ctx.moveTo(cx + (2 * cw) / 3, cy);
    ctx.lineTo(cx + (2 * cw) / 3, cy + ch);
    ctx.moveTo(cx, cy + ch / 3);
    ctx.lineTo(cx + cw, cy + ch / 3);
    ctx.moveTo(cx, cy + (2 * ch) / 3);
    ctx.lineTo(cx + cw, cy + (2 * ch) / 3);
    ctx.stroke();

    // Bold touch-friendly L-bracket corner handles + grab dots
    const arm = Math.max(22, Math.min(34, Math.min(cw, ch) * 0.22));
    const drawBracket = (hx: number, hy: number, dx: number, dy: number) => {
      ctx.strokeStyle = '#EED084';
      ctx.lineWidth = 5;
      ctx.lineCap = 'square';
      ctx.beginPath();
      ctx.moveTo(hx + dx * arm, hy);
      ctx.lineTo(hx, hy);
      ctx.lineTo(hx, hy + dy * arm);
      ctx.stroke();

      ctx.fillStyle = '#D4A857';
      ctx.strokeStyle = '#06142B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };
    drawBracket(cx, cy, 1, 1);
    drawBracket(cx + cw, cy, -1, 1);
    drawBracket(cx, cy + ch, 1, -1);
    drawBracket(cx + cw, cy + ch, -1, -1);

    ctx.restore();
  }, [imgMeta, stage, rotation, zoom, panX, panY, flipH, flipV, crop]);

  useEffect(() => {
    const raf = requestAnimationFrame(drawImageCanvas);
    return () => cancelAnimationFrame(raf);
  }, [drawImageCanvas]);

  const toStagePoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = stage.w / Math.max(1, rect.width);
    const scaleY = stage.h / Math.max(1, rect.height);
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
      hitRadius: TOUCH_HIT_RADIUS_CSS_PX * Math.max(scaleX, scaleY),
    };
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!imgMeta) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger pinch to zoom
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      pinchStateRef.current = { startDist: Math.max(10, dist), startZoom: zoom };
      dragStateRef.current = null;
      return;
    }

    const pt = toStagePoint(e.clientX, e.clientY);
    const cx = crop.x * stage.w;
    const cy = crop.y * stage.h;
    const cw = crop.w * stage.w;
    const ch = crop.h * stage.h;

    if (dragTool === 'crop') {
      const corners: Array<{ kind: 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number }> = [
        { kind: 'nw', x: cx, y: cy },
        { kind: 'ne', x: cx + cw, y: cy },
        { kind: 'sw', x: cx, y: cy + ch },
        { kind: 'se', x: cx + cw, y: cy + ch },
      ];
      let nearest: { kind: 'nw' | 'ne' | 'sw' | 'se'; dist: number } | null = null;
      for (const corner of corners) {
        const d = Math.hypot(pt.x - corner.x, pt.y - corner.y);
        if (d <= pt.hitRadius && (!nearest || d < nearest.dist)) {
          nearest = { kind: corner.kind, dist: d };
        }
      }
      if (nearest) {
        dragStateRef.current = {
          kind: nearest.kind,
          startX: pt.x,
          startY: pt.y,
          startCrop: { ...crop },
          startPanX: panX,
          startPanY: panY,
        };
        return;
      }
    }

    const insideCrop = pt.x >= cx && pt.x <= cx + cw && pt.y >= cy && pt.y <= cy + ch;
    dragStateRef.current = {
      kind: dragTool === 'crop' && insideCrop ? 'move' : 'pan',
      startX: pt.x,
      startY: pt.y,
      startCrop: { ...crop },
      startPanX: panX,
      startPanY: panY,
    };
  };

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Pinch-to-zoom handler
    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      const nextZoom = clamp(
        (dist / pinchStateRef.current.startDist) * pinchStateRef.current.startZoom,
        1,
        3
      );
      setZoom(nextZoom);
      return;
    }

    const drag = dragStateRef.current;
    if (!drag) return;
    const pt = toStagePoint(e.clientX, e.clientY);
    const dxNorm = (pt.x - drag.startX) / stage.w;
    const dyNorm = (pt.y - drag.startY) / stage.h;
    const ratio = ASPECT_VALUES[aspect];

    if (drag.kind === 'pan') {
      setPanX(clamp(drag.startPanX + (pt.x - drag.startX), -stage.w * 0.7, stage.w * 0.7));
      setPanY(clamp(drag.startPanY + (pt.y - drag.startY), -stage.h * 0.7, stage.h * 0.7));
      return;
    }

    if (drag.kind === 'move') {
      setCrop({
        ...drag.startCrop,
        x: clamp(drag.startCrop.x + dxNorm, 0, 1 - drag.startCrop.w),
        y: clamp(drag.startCrop.y + dyNorm, 0, 1 - drag.startCrop.h),
      });
      return;
    }

    let left = drag.startCrop.x;
    let top = drag.startCrop.y;
    let right = drag.startCrop.x + drag.startCrop.w;
    let bottom = drag.startCrop.y + drag.startCrop.h;

    if (drag.kind === 'nw' || drag.kind === 'sw') {
      left = clamp(left + dxNorm, 0, right - MIN_CROP_NORM);
    } else {
      right = clamp(right + dxNorm, left + MIN_CROP_NORM, 1);
    }

    if (drag.kind === 'nw' || drag.kind === 'ne') {
      top = clamp(top + dyNorm, 0, bottom - MIN_CROP_NORM);
    } else {
      bottom = clamp(bottom + dyNorm, top + MIN_CROP_NORM, 1);
    }

    let w = right - left;
    let h = bottom - top;
    if (ratio) {
      const stageRatio = stage.w / stage.h;
      h = (w * stageRatio) / ratio;
      if (h > 1) {
        h = 1;
        w = (h * ratio) / stageRatio;
      }
      if (drag.kind === 'nw' || drag.kind === 'sw') {
        left = right - w;
        if (left < 0) {
          left = 0;
          w = right;
          h = (w * stageRatio) / ratio;
        }
      } else if (left + w > 1) {
        w = 1 - left;
        h = (w * stageRatio) / ratio;
      }
      if (drag.kind === 'nw' || drag.kind === 'ne') {
        top = bottom - h;
        if (top < 0) {
          top = 0;
          h = bottom;
          w = (h * ratio) / stageRatio;
          if (drag.kind === 'nw') left = clamp(right - w, 0, 1 - w);
        }
      } else if (top + h > 1) {
        h = 1 - top;
        w = (h * ratio) / stageRatio;
        if (drag.kind === 'sw') left = clamp(right - w, 0, 1 - w);
      }
    }

    setCrop({
      x: clamp(left, 0, 1 - MIN_CROP_NORM),
      y: clamp(top, 0, 1 - MIN_CROP_NORM),
      w: clamp(w, MIN_CROP_NORM, 1),
      h: clamp(h, MIN_CROP_NORM, 1),
    });
  };

  const handleCanvasPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    if (activePointersRef.current.size === 0) {
      dragStateRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const handleReset = () => {
    setEditorError(null);
    if (isVideo) {
      setTrimStart(0);
      setTrimEnd(videoDuration);
      setPosterDataUrl(null);
      if (videoRef.current) videoRef.current.currentTime = 0;
      return;
    }
    setAspect('free');
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setBrightness(100);
    setContrast(100);
    if (imgMeta) {
      const nextStage = computeStageSize(imgMeta.w, imgMeta.h, 0);
      const bounds = getImageBoundsNorm(imgMeta.w, imgMeta.h, 0, nextStage.w, nextStage.h, 1, 0, 0);
      setCrop(computePresetCrop('free', nextStage.w, nextStage.h, bounds));
    }
  };

  const handleApplyImage = async () => {
    const loaded = workingSourceRef.current;
    if (!file || !loaded || !imgMeta) return;
    setBusy(true);
    setEditorError(null);
    try {
      // Let React paint the "Saving…" state before doing canvas export work
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

      const rotRad = (rotation * Math.PI) / 180;
      const swapDims = rotation === 90 || rotation === 270;
      const srcW = swapDims ? loaded.height : loaded.width;
      const srcH = swapDims ? loaded.width : loaded.height;
      const previewScale = computeBaseFit(srcW, srcH, stage.w, stage.h) * zoom;

      const cx = crop.x * stage.w;
      const cy = crop.y * stage.h;
      const cw = crop.w * stage.w;
      const ch = crop.h * stage.h;

      const isHero = contextHint === 'hero';
      const targetMaxWidth = isHero ? HERO_MAX_WIDTH : PORTFOLIO_MAX_WIDTH;
      const targetQuality = isHero ? HERO_JPEG_QUALITY : PORTFOLIO_JPEG_QUALITY;

      const idealMultiplier = Math.max(1, Math.min(3.5, 1 / previewScale));
      const exportWidth = cw * idealMultiplier;
      const finalMultiplier =
        exportWidth > targetMaxWidth ? targetMaxWidth / cw : idealMultiplier;

      const outW = Math.max(120, Math.round(cw * finalMultiplier));
      const outH = Math.max(120, Math.round(ch * finalMultiplier));

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) throw new Error('Canvas export is unavailable in this browser.');

      // Preserve PNG only if the source PNG actually contains transparent pixels;
      // otherwise encode as JPEG (never 'image/webp' due to iOS Safari fallback to PNG).
      const preserveAlpha =
        file.type === 'image/png' &&
        hasCanvasTransparentPixels(loaded.source, loaded.width, loaded.height);
      const outMime = preserveAlpha ? 'image/png' : 'image/jpeg';

      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = 'high';
      outCtx.fillStyle = preserveAlpha ? 'rgba(0,0,0,0)' : '#ffffff';
      outCtx.fillRect(0, 0, outW, outH);

      const hasExportFilter = supportsCanvasFilter(outCtx);
      outCtx.save();
      outCtx.scale(finalMultiplier, finalMultiplier);
      outCtx.translate(stage.w / 2 + panX - cx, stage.h / 2 + panY - cy);
      outCtx.rotate(rotRad);
      outCtx.scale(flipH ? -previewScale : previewScale, flipV ? -previewScale : previewScale);
      if (hasExportFilter && (brightness !== 100 || contrast !== 100)) {
        outCtx.filter = `brightness(${brightness}%) contrast(${contrast}%)`;
      }
      outCtx.drawImage(loaded.source, -loaded.width / 2, -loaded.height / 2);
      outCtx.restore();

      if (!hasExportFilter && (brightness !== 100 || contrast !== 100)) {
        applyBrightnessContrastLUT(outCtx, outW, outH, brightness, contrast);
      }

      const ext = outMime === 'image/png' ? '.png' : '.jpg';
      const blob: Blob | null = await new Promise((resolve) =>
        outCanvas.toBlob(
          (b) => resolve(b),
          outMime,
          outMime === 'image/jpeg' ? targetQuality : undefined
        )
      );
      if (!blob) throw new Error('Could not export edited image.');

      const baseName = file.name.replace(/\.[^.]+$/, '') || 'edited-media';
      const editedFile = new File([blob], `${baseName}-edited${ext}`, {
        type: outMime,
        lastModified: Date.now(),
      });
      onConfirm({ file: editedFile, bypassed: false });
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Unable to save edited image.');
    } finally {
      setBusy(false);
    }
  };

  const handleCapturePoster = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const w = Math.min(1280, video.videoWidth);
    const h = Math.round((w * video.videoHeight) / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    setPosterDataUrl(canvas.toDataURL('image/jpeg', 0.86));
  };

  const handleApplyVideo = async () => {
    if (!file) return;
    const isTrimmed = trimStart > 0.1 || (videoDuration > 0 && trimEnd < videoDuration - 0.15);
    if (!isTrimmed) {
      onConfirm({ file, bypassed: false, posterDataUrl });
      return;
    }

    const video = videoRef.current;
    if (!video || typeof MediaRecorder === 'undefined') {
      setEditorError('Browser video trimming is unavailable; tap Use Original to upload as-is.');
      return;
    }

    setBusy(true);
    setEditorError(null);
    try {
      const capW = Math.min(1280, video.videoWidth || 1280);
      const capH = Math.max(
        240,
        Math.round((capW * (video.videoHeight || 720)) / (video.videoWidth || 1280))
      );
      const offscreen = document.createElement('canvas');
      offscreen.width = capW;
      offscreen.height = capH;
      const ctx = offscreen.getContext('2d');
      if (!ctx || typeof offscreen.captureStream !== 'function') {
        throw new Error('Video trimming requires Canvas captureStream support. Use Original instead.');
      }

      const stream = offscreen.captureStream(30);
      const mimeCandidate = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : 'video/mp4';

      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: mimeCandidate,
        videoBitsPerSecond: 2_500_000,
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const recordingDone = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeCandidate.split(';')[0] || 'video/webm' }));
        };
      });

      video.pause();
      video.currentTime = trimStart;
      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
      });

      let rafId = 0;
      const renderLoop = () => {
        ctx.drawImage(video, 0, 0, capW, capH);
        if (video.currentTime >= trimEnd || video.ended) {
          video.pause();
          if (recorder.state !== 'inactive') recorder.stop();
          cancelAnimationFrame(rafId);
          return;
        }
        rafId = requestAnimationFrame(renderLoop);
      };

      recorder.start(200);
      await video.play();
      renderLoop();

      const outBlob = await recordingDone;
      if (outBlob.size > 19.5 * 1024 * 1024) {
        throw new Error('Trimmed video exceeded 20 MB limit. Choose a shorter trim range.');
      }
      const ext = outBlob.type.includes('mp4') ? '.mp4' : '.webm';
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'studio-clip';
      const trimmedFile = new File([outBlob], `${baseName}-trimmed${ext}`, {
        type: outBlob.type || 'video/webm',
        lastModified: Date.now(),
      });
      onConfirm({ file: trimmedFile, bypassed: false, posterDataUrl });
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Unable to trim video. Try Use Original.');
    } finally {
      setBusy(false);
    }
  };

  if (!file || isPdf) return null;

  const previewFilter =
    brightness !== 100 || contrast !== 100
      ? `brightness(${brightness}%) contrast(${contrast}%)`
      : undefined;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || (isVideo ? 'Video Trim & Poster Editor' : 'Image Crop & Adjust Editor')}
      data-native-cursor="true"
      className="fixed inset-0 z-[70] flex items-end justify-center overscroll-contain bg-black/85 p-0 sm:items-center sm:p-4 md:backdrop-blur-sm"
    >
      <div className="animate-sheet-up flex h-[96svh] max-h-[96svh] w-full max-w-4xl flex-col overflow-hidden rounded-t-xl border border-[#D4A857]/45 bg-[#0B1F3D] text-[#F6EFE0] shadow-[0_28px_80px_rgba(0,0,0,0.85)] sm:h-auto sm:max-h-[92svh] sm:rounded-none">
        {/* Compact Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#D4A857]/25 bg-[#051024] px-4 py-2.5 sm:px-5 sm:py-3.5">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#D4A857]">
              {isVideo ? 'VIDEO EDITOR' : 'PHOTO EDITOR'}
            </p>
            <h2 className="truncate font-display text-sm font-semibold text-[#F6EFE0] sm:text-base">
              {title || file.name}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close media editor"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-sm text-[#C7B897] hover:bg-white/5 hover:text-[#F6EFE0]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Protection Banner for Receipts & Legal Docs */}
        {bypassRecommended && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[#F6EFE0]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
              <span className="truncate sm:whitespace-normal">
                <strong className="text-[#34D399]">
                  {contextHint === 'receipt' ? 'Receipt:' : 'Document:'}
                </strong>{' '}
                Keep unaltered or trim edges only.
              </span>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm({ file, bypassed: true })}
              className="min-h-[36px] shrink-0 rounded-sm bg-[#10B981] px-3 py-1 text-[11px] font-semibold text-[#06142B] hover:bg-[#34D399]"
            >
              Use Original
            </button>
          </div>
        )}

        {/* Body: Preview + Controls */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-12 lg:gap-5 lg:overflow-y-auto lg:p-5">
          {/* Preview Stage — fills phone width & stays tall enough for accurate finger cropping */}
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-[#051024] p-2.5 sm:p-3 lg:col-span-8 lg:border lg:border-[#D4A857]/25">
            {isVideo ? (
              <div className="w-full space-y-2.5">
                {objectUrl && (
                  <video
                    ref={videoRef}
                    src={objectUrl}
                    playsInline
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration || 0;
                      setVideoDuration(d);
                      setTrimStart(0);
                      setTrimEnd(d);
                    }}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      setCurrentTime(v.currentTime);
                      if (trimEnd > trimStart && v.currentTime >= trimEnd && !v.paused) {
                        v.currentTime = trimStart;
                      }
                    }}
                    onPlay={() => setVideoPlaying(true)}
                    onPause={() => setVideoPlaying(false)}
                    className="mx-auto max-h-[42svh] w-full bg-black object-contain lg:max-h-[360px]"
                  />
                )}
                <div className="flex items-center gap-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      const v = videoRef.current;
                      if (!v) return;
                      if (v.paused) {
                        if (v.currentTime < trimStart || v.currentTime >= trimEnd) {
                          v.currentTime = trimStart;
                        }
                        v.play().catch(() => {});
                      } else {
                        v.pause();
                      }
                    }}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-sm border border-[#D4A857]/40 bg-[#0B1F3D] px-3 py-1.5 text-[#EED084]"
                  >
                    {videoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {videoPlaying ? 'Pause' : 'Play'}
                  </button>
                  <input
                    type="range"
                    aria-label="Scrub video position"
                    min={0}
                    max={Math.max(0.1, videoDuration)}
                    step={0.05}
                    value={currentTime}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      setCurrentTime(t);
                      if (videoRef.current) videoRef.current.currentTime = t;
                    }}
                    className="h-8 flex-1 accent-[#D4A857]"
                  />
                  <span className="shrink-0 font-mono text-[11px] text-[#C7B897]">
                    {formatSeconds(currentTime)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5">
                {!imgMeta && !editorError ? (
                  <div className="flex h-48 w-full items-center justify-center text-xs text-[#C7B897]">
                    Loading photo…
                  </div>
                ) : (
                  <canvas
                    ref={canvasRef}
                    width={stage.w}
                    height={stage.h}
                    style={{ filter: previewFilter }}
                    onPointerDown={handleCanvasPointerDown}
                    onPointerMove={handleCanvasPointerMove}
                    onPointerUp={handleCanvasPointerUp}
                    onPointerCancel={handleCanvasPointerUp}
                    className="block max-h-[44svh] w-auto max-w-full cursor-crosshair touch-none select-none bg-[#051024] sm:max-h-[48svh] lg:max-h-[480px]"
                  />
                )}
                <p className="text-center text-[11px] text-[#C7B897]">
                  Drag gold corners to crop · Pinch to zoom · Drag inside to{' '}
                  {dragTool === 'crop' ? 'move frame' : 'pan photo'}
                </p>
              </div>
            )}
          </div>

          {/* Mobile Tab Strip (< lg, image only) */}
          {!isVideo && (
            <div className="grid shrink-0 grid-cols-3 border-y border-[#D4A857]/25 bg-[#06142B] lg:hidden">
              {(
                [
                  { id: 'crop', label: 'Crop', Icon: Crop },
                  { id: 'rotate', label: 'Rotate', Icon: RotateCw },
                  { id: 'light', label: 'Light', Icon: Sliders },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMobileTab(id)}
                  className={`flex min-h-[44px] items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
                    mobileTab === id
                      ? 'border-b-2 border-[#EED084] bg-[#D4A857]/12 text-[#EED084]'
                      : 'text-[#C7B897]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* Controls Area (scrollable, compact on mobile, full sidebar on lg+) */}
          <div className="shrink-0 overflow-y-auto overscroll-contain border-t border-[#D4A857]/15 bg-[#0B1F3D] p-3.5 text-xs sm:p-4 lg:col-span-4 lg:border-t-0 lg:bg-transparent lg:p-0 lg:space-y-4">
            {editorError && (
              <div
                role="alert"
                className="mb-3 border border-[#F43F5E]/40 bg-[#F43F5E]/10 p-2.5 text-[11px] text-[#F6EFE0]"
              >
                {editorError}
              </div>
            )}

            {isVideo ? (
              <div className="space-y-3">
                <div className="space-y-2.5 border border-[#D4A857]/25 bg-[#06142B] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084]">
                    Trim Start &amp; End ({formatSeconds(Math.max(0, trimEnd - trimStart))})
                  </p>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#C7B897]">
                      <span>Start</span>
                      <span className="font-mono text-[#EED084]">{formatSeconds(trimStart)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, trimEnd - 0.5)}
                      step={0.1}
                      value={trimStart}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setTrimStart(v);
                        if (videoRef.current) videoRef.current.currentTime = v;
                      }}
                      className="h-8 w-full accent-[#D4A857]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#C7B897]">
                      <span>End</span>
                      <span className="font-mono text-[#EED084]">{formatSeconds(trimEnd)}</span>
                    </div>
                    <input
                      type="range"
                      min={Math.min(videoDuration, trimStart + 0.5)}
                      max={Math.max(0.5, videoDuration)}
                      step={0.1}
                      value={trimEnd}
                      onChange={(e) => setTrimEnd(Number(e.target.value))}
                      className="h-8 w-full accent-[#D4A857]"
                    />
                  </div>
                </div>

                <div className="space-y-2 border border-[#D4A857]/25 bg-[#06142B] p-3">
                  <button
                    type="button"
                    onClick={handleCapturePoster}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-sm border border-[#D4A857]/45 bg-[#0B1F3D] px-3 py-2 text-xs font-medium text-[#EED084]"
                  >
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    Capture Frame as Poster
                  </button>
                  {posterDataUrl && (
                    <img
                      src={posterDataUrl}
                      alt="Selected video poster frame"
                      className="h-20 w-full border border-[#D4A857]/30 object-cover"
                    />
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3 lg:space-y-4">
                {/* Crop Aspect Presets */}
                <div
                  className={`${
                    mobileTab === 'crop' ? 'block' : 'hidden'
                  } space-y-2.5 border border-[#D4A857]/25 bg-[#06142B] p-3 lg:block lg:p-3.5`}
                >
                  <p className="hidden items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084] lg:flex">
                    <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                    Aspect Ratio &amp; Mode
                  </p>
                  <div className="grid grid-cols-5 gap-1.5">
                    {(['free', '1:1', '4:5', '4:3', '16:9'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setAspect(preset);
                          if (imgMeta) {
                            const bounds = getImageBoundsNorm(
                              imgMeta.w,
                              imgMeta.h,
                              rotation,
                              stage.w,
                              stage.h,
                              zoom,
                              panX,
                              panY
                            );
                            setCrop(computePresetCrop(preset, stage.w, stage.h, bounds));
                          }
                        }}
                        className={`min-h-[40px] rounded-sm border font-mono text-[11px] uppercase ${
                          aspect === preset
                            ? 'border-[#EED084] bg-[#D4A857] font-semibold text-[#06142B]'
                            : 'border-[#D4A857]/25 text-[#C7B897] hover:text-[#F6EFE0]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDragTool('crop')}
                      className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border text-xs font-medium ${
                        dragTool === 'crop'
                          ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                          : 'border-[#D4A857]/20 text-[#C7B897]'
                      }`}
                    >
                      <Crop className="h-3.5 w-3.5" /> Crop Frame
                    </button>
                    <button
                      type="button"
                      onClick={() => setDragTool('pan')}
                      className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-sm border text-xs font-medium ${
                        dragTool === 'pan'
                          ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                          : 'border-[#D4A857]/20 text-[#C7B897]'
                      }`}
                    >
                      <Hand className="h-3.5 w-3.5" /> Pan Photo
                    </button>
                  </div>
                </div>

                {/* Transform: Rotate & Flip */}
                <div
                  className={`${
                    mobileTab === 'rotate' ? 'block' : 'hidden'
                  } space-y-2 border border-[#D4A857]/25 bg-[#06142B] p-3 lg:block lg:p-3.5`}
                >
                  <p className="hidden font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084] lg:block">
                    Rotate &amp; Flip
                  </p>
                  <div className="grid grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => applyRotation(270)}
                      aria-label="Rotate left 90 degrees"
                      className="inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-sm border border-[#D4A857]/30 text-[10px] text-[#EED084]"
                    >
                      <RotateCcw className="h-4 w-4" />
                      <span>Left</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyRotation(90)}
                      aria-label="Rotate right 90 degrees"
                      className="inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-sm border border-[#D4A857]/30 text-[10px] text-[#EED084]"
                    >
                      <RotateCw className="h-4 w-4" />
                      <span>Right</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlipH((f) => !f)}
                      aria-label="Flip horizontally"
                      className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-sm border text-[10px] ${
                        flipH
                          ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                          : 'border-[#D4A857]/30 text-[#C7B897]'
                      }`}
                    >
                      <FlipHorizontal className="h-4 w-4" />
                      <span>Flip H</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlipV((f) => !f)}
                      aria-label="Flip vertically"
                      className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-sm border text-[10px] ${
                        flipV
                          ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                          : 'border-[#D4A857]/30 text-[#C7B897]'
                      }`}
                    >
                      <FlipVertical className="h-4 w-4" />
                      <span>Flip V</span>
                    </button>
                  </div>
                </div>

                {/* Zoom & Light Adjustments */}
                <div
                  className={`${
                    mobileTab === 'light' ? 'block' : 'hidden'
                  } space-y-2 border border-[#D4A857]/25 bg-[#06142B] p-3 lg:block lg:p-3.5`}
                >
                  <p className="hidden items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084] lg:flex">
                    <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
                    Zoom, Brightness &amp; Contrast
                  </p>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#C7B897]">
                      <span>Zoom</span>
                      <span className="font-mono text-[#EED084]">{zoom.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={0.05}
                      value={zoom}
                      onChange={(e) => setZoom(Number(e.target.value))}
                      className="h-8 w-full accent-[#D4A857]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#C7B897]">
                      <span>Brightness</span>
                      <span className="font-mono text-[#EED084]">{brightness}%</span>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={200}
                      step={2}
                      value={brightness}
                      onChange={(e) => setBrightness(Number(e.target.value))}
                      className="h-8 w-full accent-[#D4A857]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#C7B897]">
                      <span>Contrast</span>
                      <span className="font-mono text-[#EED084]">{contrast}%</span>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={160}
                      step={2}
                      value={contrast}
                      onChange={(e) => setContrast(Number(e.target.value))}
                      className="h-8 w-full accent-[#D4A857]"
                    />
                  </div>
                  {contextHint === 'hero' && (
                    <button
                      type="button"
                      onClick={() => {
                        setBrightness(130);
                        setContrast(112);
                      }}
                      className="min-h-[40px] w-full rounded-sm border border-[#D4A857]/40 bg-[#0B1F3D] px-2.5 py-1.5 text-[11px] font-medium text-[#EED084]"
                    >
                      Lift Dark Studio Photo (130% / 112%)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Thumb-Friendly Footer */}
        <div className="shrink-0 border-t border-[#D4A857]/25 bg-[#051024] px-3.5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] text-xs sm:px-5 sm:py-3.5">
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:justify-between">
            <div className="contents sm:flex sm:items-center sm:gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleReset}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-sm border border-[#D4A857]/30 px-3 py-2 text-[#C7B897] hover:text-[#F6EFE0] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onConfirm({ file, bypassed: true })}
                className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#10B981]/50 bg-[#10B981]/10 px-3 py-2 font-medium text-[#34D399] hover:bg-[#10B981]/20 disabled:opacity-50"
              >
                Use Original
              </button>
            </div>
            <div className="contents sm:flex sm:items-center sm:gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#D4A857]/25 px-3 py-2 text-[#C7B897] hover:text-[#F6EFE0] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || (!isVideo && !imgMeta)}
                onClick={isVideo ? handleApplyVideo : handleApplyImage}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-sm bg-[#D4A857] px-4 py-2 font-semibold text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                {busy ? 'Saving…' : isVideo ? 'Save Video' : 'Crop & Save'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
