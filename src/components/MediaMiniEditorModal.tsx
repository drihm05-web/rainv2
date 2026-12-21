import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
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

type AspectPreset = 'free' | '1:1' | '4:3' | '4:5' | '16:9';

interface CropRect {
  x: number; // 0..1 relative to canvas width
  y: number; // 0..1 relative to canvas height
  w: number; // 0.1..1
  h: number; // 0.1..1
}

const ASPECT_VALUES: Record<AspectPreset, number | null> = {
  free: null,
  '1:1': 1,
  '4:3': 4 / 3,
  '4:5': 4 / 5,
  '16:9': 16 / 9,
};

const CANVAS_W = 640;
const CANVAS_H = 400;
const HANDLE_RADIUS = 16;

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

function applyBrightnessContrastPixels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  brightnessPct: number,
  contrastPct: number
) {
  if (brightnessPct === 100 && contrastPct === 100) return;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const b = brightnessPct / 100;
  const c = contrastPct / 100;
  for (let i = 0; i < data.length; i += 4) {
    for (let ch = 0; ch < 3; ch++) {
      let v = data[i + ch] * b;
      v = (v - 128) * c + 128;
      data[i + ch] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function computePresetCrop(preset: AspectPreset, canvasW: number, canvasH: number): CropRect {
  const ratio = ASPECT_VALUES[preset];
  if (!ratio) {
    return { x: 0.06, y: 0.06, w: 0.88, h: 0.88 };
  }
  const canvasRatio = canvasW / canvasH;
  let wNorm = 0.84;
  let hNorm = (wNorm * canvasRatio) / ratio;
  if (hNorm > 0.86) {
    hNorm = 0.86;
    wNorm = (hNorm * ratio) / canvasRatio;
  }
  return {
    x: (1 - wNorm) / 2,
    y: (1 - hNorm) / 2,
    w: wNorm,
    h: hNorm,
  };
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

  // Object URL for previewing local file cleanly
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Image editor state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [aspect, setAspect] = useState<AspectPreset>('free');
  const [dragTool, setDragTool] = useState<'crop' | 'pan'>('crop');
  const [crop, setCrop] = useState<CropRect>(() => computePresetCrop('free', CANVAS_W, CANVAS_H));
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0); // pixels in canvas space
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

  // Active pointer drag ref for image canvas
  const dragStateRef = useRef<{
    kind: 'move' | 'pan' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    startCrop: CropRect;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  // Immediately pass through PDFs untouched
  useEffect(() => {
    if (file && isPdf) {
      onConfirm({ file, bypassed: true });
    }
  }, [file, isPdf, onConfirm]);

  // Lock background scroll while editor modal is open
  useEffect(() => {
    if (!file || isPdf) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [file, isPdf]);

  // Manage local object URL & reset controls on file change
  useEffect(() => {
    if (!file || isPdf) {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    setEditorError(null);
    setBusy(false);
    setImgLoaded(false);
    setAspect('free');
    setDragTool('crop');
    setCrop(computePresetCrop('free', CANVAS_W, CANVAS_H));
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
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file, isPdf]);

  // Load image element
  useEffect(() => {
    if (!objectUrl || isVideo || isPdf) {
      imgRef.current = null;
      return;
    }
    let active = true;
    const img = new Image();
    img.onload = () => {
      if (!active) return;
      imgRef.current = img;
      setImgLoaded(true);
    };
    img.onerror = () => {
      if (!active) return;
      setEditorError('Unable to decode image preview. You can still upload the original file.');
    };
    img.src = objectUrl;
    return () => {
      active = false;
    };
  }, [objectUrl, isVideo, isPdf]);

  // Render image + crop overlay onto canvas
  const drawImageCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !imgLoaded) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = '#051024';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Draw transformed photo centered
    const rotRad = (rotation * Math.PI) / 180;
    const swapDims = rotation === 90 || rotation === 270;
    const srcW = swapDims ? img.naturalHeight : img.naturalWidth;
    const srcH = swapDims ? img.naturalWidth : img.naturalHeight;
    const baseFit = Math.min((CANVAS_W - 24) / srcW, (CANVAS_H - 24) / srcH);
    const drawScale = baseFit * zoom;

    const hasFilter = supportsCanvasFilter(ctx);
    ctx.save();
    ctx.translate(CANVAS_W / 2 + panX, CANVAS_H / 2 + panY);
    ctx.rotate(rotRad);
    ctx.scale(flipH ? -drawScale : drawScale, flipV ? -drawScale : drawScale);
    if (hasFilter) {
      ctx.filter = `brightness(${brightness}%) contrast(${contrast}%)`;
    }
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();
    if (!hasFilter && (brightness !== 100 || contrast !== 100)) {
      applyBrightnessContrastPixels(ctx, CANVAS_W, CANVAS_H, brightness, contrast);
    }

    // Darken region outside crop frame
    const cx = Math.round(crop.x * CANVAS_W);
    const cy = Math.round(crop.y * CANVAS_H);
    const cw = Math.round(crop.w * CANVAS_W);
    const ch = Math.round(crop.h * CANVAS_H);

    ctx.fillStyle = 'rgba(5, 16, 36, 0.62)';
    ctx.fillRect(0, 0, CANVAS_W, cy);
    ctx.fillRect(0, cy + ch, CANVAS_W, CANVAS_H - (cy + ch));
    ctx.fillRect(0, cy, cx, ch);
    ctx.fillRect(cx + cw, cy, CANVAS_W - (cx + cw), ch);

    // Gold crop outline + rule-of-thirds guides
    ctx.strokeStyle = '#EED084';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx, cy, cw, ch);

    ctx.strokeStyle = 'rgba(238, 208, 132, 0.28)';
    ctx.lineWidth = 1;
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

    // Corner handles
    const corners: Array<[number, number]> = [
      [cx, cy],
      [cx + cw, cy],
      [cx, cy + ch],
      [cx + cw, cy + ch],
    ];
    ctx.fillStyle = '#D4A857';
    ctx.strokeStyle = '#06142B';
    ctx.lineWidth = 1.5;
    for (const [hx, hy] of corners) {
      ctx.beginPath();
      ctx.rect(hx - 5, hy - 5, 10, 10);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }, [imgLoaded, rotation, zoom, panX, panY, flipH, flipV, brightness, contrast, crop]);

  useEffect(() => {
    drawImageCanvas();
  }, [drawImageCanvas]);

  const toCanvasPoint = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_W,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_H,
    };
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!imgLoaded) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const pt = toCanvasPoint(e);
    const cx = crop.x * CANVAS_W;
    const cy = crop.y * CANVAS_H;
    const cw = crop.w * CANVAS_W;
    const ch = crop.h * CANVAS_H;

    const corners: Array<{ kind: 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number }> = [
      { kind: 'nw', x: cx, y: cy },
      { kind: 'ne', x: cx + cw, y: cy },
      { kind: 'sw', x: cx, y: cy + ch },
      { kind: 'se', x: cx + cw, y: cy + ch },
    ];
    for (const corner of corners) {
      if (Math.hypot(pt.x - corner.x, pt.y - corner.y) <= HANDLE_RADIUS) {
        dragStateRef.current = {
          kind: corner.kind,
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
    const drag = dragStateRef.current;
    if (!drag) return;
    const pt = toCanvasPoint(e);
    const dxNorm = (pt.x - drag.startX) / CANVAS_W;
    const dyNorm = (pt.y - drag.startY) / CANVAS_H;
    const minSize = 0.14;
    const ratio = ASPECT_VALUES[aspect];

    if (drag.kind === 'pan') {
      setPanX(clamp(drag.startPanX + (pt.x - drag.startX), -CANVAS_W * 0.75, CANVAS_W * 0.75));
      setPanY(clamp(drag.startPanY + (pt.y - drag.startY), -CANVAS_H * 0.75, CANVAS_H * 0.75));
      return;
    }

    if (drag.kind === 'move') {
      const nextX = clamp(drag.startCrop.x + dxNorm, 0, 1 - drag.startCrop.w);
      const nextY = clamp(drag.startCrop.y + dyNorm, 0, 1 - drag.startCrop.h);
      setCrop({ ...drag.startCrop, x: nextX, y: nextY });
      return;
    }

    let left = drag.startCrop.x;
    let top = drag.startCrop.y;
    let right = drag.startCrop.x + drag.startCrop.w;
    let bottom = drag.startCrop.y + drag.startCrop.h;

    if (drag.kind === 'nw' || drag.kind === 'sw') {
      left = clamp(left + dxNorm, 0, right - minSize);
    } else {
      right = clamp(right + dxNorm, left + minSize, 1);
    }

    if (drag.kind === 'nw' || drag.kind === 'ne') {
      top = clamp(top + dyNorm, 0, bottom - minSize);
    } else {
      bottom = clamp(bottom + dyNorm, top + minSize, 1);
    }

    let w = right - left;
    let h = bottom - top;
    if (ratio) {
      const canvasRatio = CANVAS_W / CANVAS_H;
      h = (w * canvasRatio) / ratio;
      if (top + h > 1) {
        h = 1 - top;
        w = (h * ratio) / canvasRatio;
      }
      if (drag.kind === 'nw' || drag.kind === 'sw') {
        left = clamp(right - w, 0, 1 - minSize);
      }
      if (drag.kind === 'nw' || drag.kind === 'ne') {
        top = clamp(bottom - h, 0, 1 - minSize);
      }
    }

    setCrop({
      x: clamp(left, 0, 1 - minSize),
      y: clamp(top, 0, 1 - minSize),
      w: clamp(w, minSize, 1),
      h: clamp(h, minSize, 1),
    });
  };

  const handleCanvasPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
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
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
      }
      return;
    }
    setAspect('free');
    setCrop(computePresetCrop('free', CANVAS_W, CANVAS_H));
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setBrightness(100);
    setContrast(100);
  };

  const handleApplyImage = async () => {
    if (!file || !imgRef.current) return;
    setBusy(true);
    setEditorError(null);
    try {
      const img = imgRef.current;
      const rotRad = (rotation * Math.PI) / 180;
      const swapDims = rotation === 90 || rotation === 270;
      const srcW = swapDims ? img.naturalHeight : img.naturalWidth;
      const srcH = swapDims ? img.naturalWidth : img.naturalHeight;
      const baseFit = Math.min((CANVAS_W - 24) / srcW, (CANVAS_H - 24) / srcH);
      const previewScale = baseFit * zoom;

      // Render high-res cropped region matching preview coordinates
      const cx = crop.x * CANVAS_W;
      const cy = crop.y * CANVAS_H;
      const cw = crop.w * CANVAS_W;
      const ch = crop.h * CANVAS_H;

      // Compute native pixel density ratio (clamped up to 1920px max edge for fast 5MB-safe uploads)
      const idealMultiplier = Math.max(1, Math.min(4, 1 / previewScale));
      const maxEdge = Math.max(cw * idealMultiplier, ch * idealMultiplier);
      const finalMultiplier = maxEdge > 1920 ? (1920 / Math.max(cw, ch)) : idealMultiplier;

      const outW = Math.max(120, Math.round(cw * finalMultiplier));
      const outH = Math.max(120, Math.round(ch * finalMultiplier));

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) throw new Error('Canvas export is unavailable in this browser.');

      outCtx.fillStyle = file.type === 'image/png' ? 'rgba(0,0,0,0)' : '#ffffff';
      outCtx.fillRect(0, 0, outW, outH);

      const hasExportFilter = supportsCanvasFilter(outCtx);
      outCtx.save();
      outCtx.scale(finalMultiplier, finalMultiplier);
      outCtx.translate(CANVAS_W / 2 + panX - cx, CANVAS_H / 2 + panY - cy);
      outCtx.rotate(rotRad);
      outCtx.scale(
        flipH ? -previewScale : previewScale,
        flipV ? -previewScale : previewScale
      );
      if (hasExportFilter) {
        outCtx.filter = `brightness(${brightness}%) contrast(${contrast}%)`;
      }
      outCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      outCtx.restore();
      if (!hasExportFilter && (brightness !== 100 || contrast !== 100)) {
        applyBrightnessContrastPixels(outCtx, outW, outH, brightness, contrast);
      }

      const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const ext = outMime === 'image/png' ? '.png' : '.jpg';
      let blob: Blob | null = await new Promise((resolve) =>
        outCanvas.toBlob((b) => resolve(b), outMime, outMime === 'image/jpeg' ? 0.92 : undefined)
      );
      if (blob && blob.size > 4.6 * 1024 * 1024 && outMime === 'image/jpeg') {
        blob = await new Promise((resolve) =>
          outCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.8)
        );
      }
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
    setPosterDataUrl(canvas.toDataURL('image/jpeg', 0.88));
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
      setEditorError('Browser video trimming is unavailable; click Keep Original Video to upload as-is.');
      return;
    }

    setBusy(true);
    setEditorError(null);
    try {
      const capW = Math.min(1280, video.videoWidth || 1280);
      const capH = Math.max(240, Math.round((capW * (video.videoHeight || 720)) / (video.videoWidth || 1280)));
      const offscreen = document.createElement('canvas');
      offscreen.width = capW;
      offscreen.height = capH;
      const ctx = offscreen.getContext('2d');
      if (!ctx || typeof offscreen.captureStream !== 'function') {
        throw new Error('Video trimming requires Canvas captureStream support. Use Keep Original Video instead.');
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
      setEditorError(err instanceof Error ? err.message : 'Unable to trim video. Try Keep Original Video.');
    } finally {
      setBusy(false);
    }
  };

  if (!file || isPdf) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || (isVideo ? 'Video Trim & Poster Editor' : 'Image Crop & Adjust Editor')}
      data-native-cursor="true"
      className="fixed inset-0 z-[70] flex items-end justify-center overscroll-contain bg-black/82 p-0 sm:items-center sm:p-5 md:backdrop-blur-sm"
    >
      <div className="animate-sheet-up flex max-h-[90svh] w-full max-w-4xl flex-col overflow-hidden rounded-t-lg border border-[#D4A857]/45 bg-[#0B1F3D] pb-[env(safe-area-inset-bottom,0px)] text-[#F6EFE0] shadow-[0_28px_80px_rgba(0,0,0,0.8)] sm:max-h-[92svh] sm:rounded-none sm:pb-0">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#D4A857]/25 bg-[#051024] px-5 py-3.5">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#D4A857]">
              {isVideo ? 'BUILT-IN VIDEO MINI-EDITOR' : 'BUILT-IN IMAGE MINI-EDITOR'}
            </p>
            <h2 className="font-display text-base font-semibold text-[#F6EFE0]">
              {title || file.name}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close media editor"
            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-sm text-[#C7B897] hover:text-[#F6EFE0]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Protection Banner for Receipts & Legal Docs */}
        {bypassRecommended && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#10B981]/35 bg-[#10B981]/10 px-5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-[#F6EFE0]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
              <span>
                <strong className="text-[#34D399]">
                  {contextHint === 'receipt' ? 'Proof of Payment Protection:' : 'Legal Document Protection:'}
                </strong>{' '}
                Keep original file unaltered so verification/audit details remain intact, or crop only if edges need trimming.
              </span>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm({ file, bypassed: true })}
              className="rounded-sm bg-[#10B981] px-3 py-1.5 text-[11px] font-semibold text-[#06142B] hover:bg-[#34D399] whitespace-nowrap"
            >
              Keep Original (Bypass Editor)
            </button>
          </div>
        )}

        {/* Body */}
        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto overscroll-contain p-5 lg:grid-cols-12">
          {/* Preview Pane */}
          <div className="flex flex-col items-center justify-center border border-[#D4A857]/25 bg-[#051024] p-3 lg:col-span-8">
            {isVideo ? (
              <div className="w-full space-y-3">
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
                    className="max-h-[340px] w-full bg-black object-contain"
                  />
                )}
                <div className="flex flex-wrap items-center gap-3 text-xs">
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
                    className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/40 bg-[#0B1F3D] px-3 py-1.5 text-[#EED084] hover:border-[#EED084]"
                  >
                    {videoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {videoPlaying ? 'Pause' : 'Preview'}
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
                    className="flex-1 accent-[#D4A857]"
                  />
                  <span className="font-mono text-[11px] text-[#C7B897]">
                    {formatSeconds(currentTime)} / {formatSeconds(videoDuration)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="w-full space-y-2">
                <canvas
                  ref={canvasRef}
                  width={CANVAS_W}
                  height={CANVAS_H}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerUp}
                  className="mx-auto block aspect-[16/10] w-full max-w-[640px] cursor-crosshair touch-none select-none bg-[#051024]"
                />
                <p className="text-center text-[11px] text-[#C7B897]">
                  Drag corners to resize crop · Drag inside to{' '}
                  {dragTool === 'crop' ? 'move crop frame' : 'pan image'}
                </p>
              </div>
            )}
          </div>

          {/* Controls Sidebar */}
          <div className="space-y-4 text-xs lg:col-span-4">
            {editorError && (
              <div role="alert" className="border border-[#F43F5E]/40 bg-[#F43F5E]/10 p-2.5 text-[11px] text-[#F6EFE0]">
                {editorError}
              </div>
            )}

            {isVideo ? (
              <div className="space-y-4">
                <div className="border border-[#D4A857]/25 bg-[#06142B] p-3.5 space-y-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084]">
                    Trim Start &amp; End
                  </p>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#C7B897]">
                      <span>Start Time</span>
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
                      className="mt-1 w-full accent-[#D4A857]"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#C7B897]">
                      <span>End Time</span>
                      <span className="font-mono text-[#EED084]">{formatSeconds(trimEnd)}</span>
                    </div>
                    <input
                      type="range"
                      min={Math.min(videoDuration, trimStart + 0.5)}
                      max={Math.max(0.5, videoDuration)}
                      step={0.1}
                      value={trimEnd}
                      onChange={(e) => setTrimEnd(Number(e.target.value))}
                      className="mt-1 w-full accent-[#D4A857]"
                    />
                  </div>
                  <p className="font-mono text-[10px] text-[#C7B897]">
                    Clip length: {formatSeconds(Math.max(0, trimEnd - trimStart))}
                  </p>
                </div>

                <div className="border border-[#D4A857]/25 bg-[#06142B] p-3.5 space-y-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084]">
                    Poster Frame Selection
                  </p>
                  <button
                    type="button"
                    onClick={handleCapturePoster}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-[#D4A857]/45 bg-[#0B1F3D] px-3 py-2 text-[11px] font-medium text-[#EED084] hover:border-[#EED084]"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    Capture Frame as Video Poster
                  </button>
                  {posterDataUrl ? (
                    <div className="space-y-1">
                      <img
                        src={posterDataUrl}
                        alt="Selected video poster frame"
                        className="h-24 w-full border border-[#D4A857]/30 object-cover"
                      />
                      <p className="text-[10px] text-[#34D399]">Poster frame captured.</p>
                    </div>
                  ) : (
                    <p className="text-[10px] text-[#C7B897]">
                      Scrub to any frame and click capture to save a custom hero video poster thumbnail.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Crop Aspect Presets */}
                <div className="border border-[#D4A857]/25 bg-[#06142B] p-3.5 space-y-2">
                  <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084]">
                    <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                    Aspect Ratio &amp; Mode
                  </p>
                  <div className="grid grid-cols-5 gap-1">
                    {(['free', '1:1', '4:3', '4:5', '16:9'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setAspect(preset);
                          setCrop(computePresetCrop(preset, CANVAS_W, CANVAS_H));
                        }}
                        className={`rounded-sm border py-1.5 font-mono text-[10px] uppercase ${
                          aspect === preset
                            ? 'border-[#EED084] bg-[#D4A857] font-semibold text-[#06142B]'
                            : 'border-[#D4A857]/25 text-[#C7B897] hover:text-[#F6EFE0]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setDragTool('crop')}
                      className={`inline-flex items-center justify-center gap-1 rounded-sm border py-1.5 text-[11px] ${
                        dragTool === 'crop'
                          ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                          : 'border-[#D4A857]/20 text-[#C7B897]'
                      }`}
                    >
                      <Crop className="h-3 w-3" /> Crop Box
                    </button>
                    <button
                      type="button"
                      onClick={() => setDragTool('pan')}
                      className={`inline-flex items-center justify-center gap-1 rounded-sm border py-1.5 text-[11px] ${
                        dragTool === 'pan'
                          ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                          : 'border-[#D4A857]/20 text-[#C7B897]'
                      }`}
                    >
                      <Hand className="h-3 w-3" /> Pan Image
                    </button>
                  </div>
                </div>

                {/* Transform: Rotate & Flip */}
                <div className="border border-[#D4A857]/25 bg-[#06142B] p-3.5 space-y-2">
                  <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084]">
                    Rotate &amp; Flip
                  </p>
                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRotation((r) => (((r + 270) % 360) as 0 | 90 | 180 | 270))}
                      aria-label="Rotate left 90 degrees"
                      className="inline-flex items-center justify-center rounded-sm border border-[#D4A857]/30 py-2 text-[#EED084] hover:border-[#EED084]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270))}
                      aria-label="Rotate right 90 degrees"
                      className="inline-flex items-center justify-center rounded-sm border border-[#D4A857]/30 py-2 text-[#EED084] hover:border-[#EED084]"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlipH((f) => !f)}
                      aria-label="Flip horizontally"
                      className={`inline-flex items-center justify-center rounded-sm border py-2 ${
                        flipH ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]' : 'border-[#D4A857]/30 text-[#C7B897]'
                      }`}
                    >
                      <FlipHorizontal className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlipV((f) => !f)}
                      aria-label="Flip vertically"
                      className={`inline-flex items-center justify-center rounded-sm border py-2 ${
                        flipV ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]' : 'border-[#D4A857]/30 text-[#C7B897]'
                      }`}
                    >
                      <FlipVertical className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Zoom & Light Adjustments */}
                <div className="border border-[#D4A857]/25 bg-[#06142B] p-3.5 space-y-3">
                  <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#EED084]">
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
                      className="mt-1 w-full accent-[#D4A857]"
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
                      className="mt-1 w-full accent-[#D4A857]"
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
                      className="mt-1 w-full accent-[#D4A857]"
                    />
                  </div>
                  {contextHint === 'hero' && (
                    <button
                      type="button"
                      onClick={() => {
                        setBrightness(130);
                        setContrast(112);
                      }}
                      className="w-full rounded-sm border border-[#D4A857]/40 bg-[#0B1F3D] px-2.5 py-1.5 text-[11px] font-medium text-[#EED084] hover:border-[#EED084]"
                    >
                      Lift Dark Studio Photo (130% / 112%)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#D4A857]/25 bg-[#051024] px-5 py-3.5 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-sm border border-[#D4A857]/30 px-3 py-2 text-[#C7B897] hover:text-[#F6EFE0] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm({ file, bypassed: true })}
              className="rounded-sm border border-[#10B981]/50 bg-[#10B981]/10 px-3.5 py-2 font-medium text-[#34D399] hover:bg-[#10B981]/20 disabled:opacity-50"
            >
              Use Original (Bypass)
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-sm border border-[#D4A857]/25 px-3.5 py-2 text-[#C7B897] hover:text-[#F6EFE0] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || (!isVideo && !imgLoaded)}
              onClick={isVideo ? handleApplyVideo : handleApplyImage}
              className="inline-flex items-center gap-1.5 rounded-sm bg-[#D4A857] px-4 py-2 font-semibold text-[#06142B] hover:bg-[#EED084] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {busy ? 'Processing…' : isVideo ? 'Apply & Save Video' : 'Crop & Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
