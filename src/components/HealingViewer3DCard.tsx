import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useHealingTimeline } from '../hooks/useHealingTimeline.ts';
import { HEALING_STAGES, getStageForProgress } from './healingStages.ts';

interface HealingViewer3DCardProps {
  /** Render as the sticky scroll-scrubbed hero on /healing-timeline */
  hero?: boolean;
  /** Compact non-sticky band used on /aftercare */
  compact?: boolean;
}

type Pt = [number, number];

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number]
) {
  if (w <= 0 || h <= 0) return;
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radii);
    return;
  }
  const r = Array.isArray(radii) ? radii : [radii, radii, radii, radii];
  const [tl, tr, br, bl] = r.map((v) => Math.max(0, Math.min(v, w / 2, h / 2)));
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  ctx.quadraticCurveTo(x, y, x + tl, y);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Normalized geometric wolf portrait coordinates in [-1..1] space
const WOLF_POLYLINES: ReadonlyArray<ReadonlyArray<Pt>> = [
  [[-0.36, -0.44], [-0.30, -0.82], [-0.14, -0.60], [0.0, -0.64], [0.14, -0.60], [0.30, -0.82], [0.36, -0.44]],
  [[-0.24, -0.52], [-0.08, -0.60], [0.08, -0.60], [0.24, -0.52]],
  [[-0.36, -0.44], [-0.46, -0.14], [-0.38, 0.24], [-0.20, 0.46], [0.0, 0.56]],
  [[0.36, -0.44], [0.46, -0.14], [0.38, 0.24], [0.20, 0.46], [0.0, 0.56]],
  [[-0.31, -0.50], [-0.26, -0.70], [-0.18, -0.55]],
  [[0.31, -0.50], [0.26, -0.70], [0.18, -0.55]],
  [[-0.28, -0.24], [-0.14, -0.28], [-0.05, -0.18]],
  [[0.28, -0.24], [0.14, -0.28], [0.05, -0.18]],
  [[-0.27, -0.13], [-0.16, -0.20], [-0.07, -0.14], [-0.15, -0.07], [-0.27, -0.13]],
  [[0.27, -0.13], [0.16, -0.20], [0.07, -0.14], [0.15, -0.07], [0.27, -0.13]],
  [[-0.08, -0.14], [-0.09, 0.14], [-0.14, 0.22]],
  [[0.08, -0.14], [0.09, 0.14], [0.14, 0.22]],
  [[-0.12, 0.24], [0.0, 0.20], [0.12, 0.24], [0.09, 0.35], [0.0, 0.40], [-0.09, 0.35], [-0.12, 0.24]],
  [[0.0, 0.40], [0.0, 0.48]],
  [[-0.16, 0.44], [0.0, 0.48], [0.16, 0.44]],
  [[-0.10, 0.52], [0.0, 0.48], [0.10, 0.52]],
  [[-0.84, 0.62], [-0.52, 0.44], [-0.22, 0.58], [0.0, 0.66], [0.22, 0.58], [0.52, 0.44], [0.84, 0.62]],
  [[-0.64, 0.72], [-0.46, 0.52]],
  [[0.64, 0.72], [0.46, 0.52]],
];

const WOLF_HATCH_LINES: ReadonlyArray<[Pt, Pt]> = [
  [[-0.31, -0.34], [-0.26, -0.18]],
  [[-0.25, -0.38], [-0.21, -0.22]],
  [[-0.34, -0.10], [-0.28, 0.14]],
  [[-0.29, -0.02], [-0.24, 0.20]],
  [[-0.23, 0.04], [-0.18, 0.28]],
  [[-0.18, -0.03], [-0.14, 0.18]],
  [[-0.35, 0.14], [-0.25, 0.34]],
  [[0.31, -0.34], [0.26, -0.18]],
  [[0.25, -0.38], [0.21, -0.22]],
  [[0.34, -0.10], [0.28, 0.14]],
  [[0.29, -0.02], [0.24, 0.20]],
  [[0.23, 0.04], [0.18, 0.28]],
  [[0.18, -0.03], [0.14, 0.18]],
  [[0.35, 0.14], [0.25, 0.34]],
  [[-0.04, -0.46], [-0.02, -0.28]],
  [[0.04, -0.46], [0.02, -0.28]],
  [[-0.11, -0.40], [-0.08, -0.24]],
  [[0.11, -0.40], [0.08, -0.24]],
  [[-0.26, 0.36], [-0.16, 0.48]],
  [[0.26, 0.36], [0.16, 0.48]],
];

const WOLF_SHADE_FACETS: ReadonlyArray<{ pts: ReadonlyArray<Pt>; alpha: number }> = [
  { pts: [[-0.36, -0.44], [-0.30, -0.82], [-0.14, -0.60]], alpha: 0.22 },
  { pts: [[0.36, -0.44], [0.30, -0.82], [0.14, -0.60]], alpha: 0.22 },
  { pts: [[-0.46, -0.14], [-0.36, -0.44], [-0.24, -0.24], [-0.28, -0.08]], alpha: 0.18 },
  { pts: [[0.46, -0.14], [0.36, -0.44], [0.24, -0.24], [0.28, -0.08]], alpha: 0.18 },
  { pts: [[-0.46, -0.14], [-0.38, 0.24], [-0.20, 0.46], [-0.14, 0.22]], alpha: 0.16 },
  { pts: [[0.46, -0.14], [0.38, 0.24], [0.20, 0.46], [0.14, 0.22]], alpha: 0.16 },
  { pts: [[-0.12, 0.24], [0.0, 0.20], [0.12, 0.24], [0.09, 0.35], [0.0, 0.40], [-0.09, 0.35]], alpha: 0.48 },
  { pts: [[-0.27, -0.13], [-0.16, -0.20], [-0.07, -0.14], [-0.15, -0.07]], alpha: 0.14 },
  { pts: [[0.27, -0.13], [0.16, -0.20], [0.07, -0.14], [0.15, -0.07]], alpha: 0.14 },
];

function drawWolfArt(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  color: string,
  alpha: number,
  lineWidth: number,
  drawFraction = 1,
  shadingFraction = 0
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (shadingFraction > 0.01) {
    const shadeCount = Math.ceil(WOLF_SHADE_FACETS.length * Math.min(1, shadingFraction));
    for (let i = 0; i < shadeCount; i++) {
      const f = WOLF_SHADE_FACETS[i];
      const localAlpha =
        i === shadeCount - 1
          ? Math.max(0, Math.min(1, shadingFraction * WOLF_SHADE_FACETS.length - i))
          : 1;
      ctx.globalAlpha = alpha * f.alpha * localAlpha;
      ctx.beginPath();
      f.pts.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px * scale, py * scale);
        else ctx.lineTo(px * scale, py * scale);
      });
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = alpha;
  }

  const totalLines = WOLF_POLYLINES.length;
  const shownLines = Math.min(totalLines, Math.ceil(drawFraction * totalLines));
  ctx.lineWidth = lineWidth;

  for (let i = 0; i < shownLines; i++) {
    const poly = WOLF_POLYLINES[i];
    if (poly.length < 2) continue;
    const isLast = i === shownLines - 1 && drawFraction < 1;
    const segFrac = isLast ? Math.min(1, drawFraction * totalLines - i) : 1;
    const maxIdx = Math.max(1, (poly.length - 1) * segFrac);
    ctx.beginPath();
    ctx.moveTo(poly[0][0] * scale, poly[0][1] * scale);
    for (let j = 1; j < poly.length; j++) {
      if (j <= maxIdx) {
        ctx.lineTo(poly[j][0] * scale, poly[j][1] * scale);
      } else {
        const prev = poly[j - 1];
        const curr = poly[j];
        const t = maxIdx - (j - 1);
        if (t > 0) {
          ctx.lineTo(
            (prev[0] + (curr[0] - prev[0]) * t) * scale,
            (prev[1] + (curr[1] - prev[1]) * t) * scale
          );
        }
        break;
      }
    }
    ctx.stroke();
  }

  if (drawFraction >= 0.45) {
    ctx.lineWidth = lineWidth * 0.85;
    for (const ex of [-0.165, 0.165]) {
      ctx.beginPath();
      ctx.arc(ex * scale, -0.135 * scale, 0.048 * scale, 0, Math.PI * 2);
      ctx.stroke();
      if (shadingFraction > 0.35) {
        ctx.globalAlpha = alpha * 0.55;
        ctx.beginPath();
        ctx.arc(ex * scale, -0.135 * scale, 0.02 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
      }
    }
  }

  if (drawFraction > 0.25) {
    const hatchFrac = Math.min(1, (drawFraction - 0.25) / 0.75);
    const hatchCount = Math.ceil(WOLF_HATCH_LINES.length * hatchFrac);
    ctx.lineWidth = Math.max(1, lineWidth * 0.65);
    for (let i = 0; i < hatchCount; i++) {
      const [[x0, y0], [x1, y1]] = WOLF_HATCH_LINES[i];
      ctx.beginPath();
      ctx.moveTo(x0 * scale, y0 * scale);
      ctx.lineTo(x1 * scale, y1 * scale);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function getActiveLinePoint(drawFraction: number, scale: number): Pt {
  const totalLines = WOLF_POLYLINES.length;
  const idx = Math.min(totalLines - 1, Math.floor(Math.max(0, drawFraction - 0.0001) * totalLines));
  const poly = WOLF_POLYLINES[idx];
  const localT = Math.min(1, Math.max(0, drawFraction * totalLines - idx));
  const segFloat = localT * (poly.length - 1);
  const segIdx = Math.min(poly.length - 2, Math.floor(segFloat));
  const t = segFloat - segIdx;
  const a = poly[segIdx];
  const b = poly[segIdx + 1];
  return [(a[0] + (b[0] - a[0]) * t) * scale, (a[1] + (b[1] - a[1]) * t) * scale];
}

function createSkinTileCanvas(): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = 512;
  tile.height = 512;
  const tctx = tile.getContext('2d');
  if (tctx) {
    let seed = 9187;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 4200; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const r = 0.55 + rand() * 1.4;
      const roll = rand();
      if (roll < 0.14) {
        tctx.fillStyle = 'rgba(72, 42, 28, 0.28)';
      } else if (roll < 0.62) {
        tctx.fillStyle = 'rgba(98, 60, 42, 0.16)';
      } else {
        tctx.fillStyle = 'rgba(248, 214, 188, 0.14)';
      }
      tctx.beginPath();
      tctx.arc(x, y, r, 0, Math.PI * 2);
      tctx.fill();
    }
    tctx.strokeStyle = 'rgba(66, 38, 24, 0.12)';
    tctx.lineWidth = 0.85;
    for (let i = 0; i < 120; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const len = 8 + rand() * 18;
      const ang = -0.35 + (rand() - 0.5) * 0.7;
      tctx.beginPath();
      tctx.moveTo(x, y);
      tctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      tctx.stroke();
    }
  }
  return tile;
}

export function HealingViewer3DCard({
  hero = false,
  compact = false,
}: HealingViewer3DCardProps) {
  const trackRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sliderRef = useRef<HTMLInputElement | null>(null);
  const pReadoutRef = useRef<HTMLSpanElement | null>(null);
  const pctReadoutRef = useRef<HTMLSpanElement | null>(null);

  const skinTileRef = useRef<HTMLCanvasElement | null>(null);
  const skinBaseCacheRef = useRef<HTMLCanvasElement | null>(null);
  const vignetteCacheRef = useRef<HTMLCanvasElement | null>(null);
  const wakeLoopRef = useRef<(() => void) | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setReducedMotion(mq.matches);
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);

  const {
    p,
    playing,
    progressRef,
    playingRef,
    stepAutoPlay,
    togglePlaying,
    scrubTo,
  } = useHealingTimeline(trackRef, {
    enableScrollScrub: hero,
    reducedMotion,
  });

  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const draggingSliderRef = useRef(false);

  const displayPRef = useRef(p);
  const machinePosRef = useRef<{ x: number; y: number; active: boolean; lastP: number }>({
    x: 0,
    y: 0,
    active: false,
    lastP: 0,
  });

  // Bake static macro skin & vignette layers only on real viewport resize (zero per-frame gradient allocations)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    if (!skinTileRef.current) {
      skinTileRef.current = createSkinTileCanvas();
    }

    const rebuildStaticLayers = (w: number, h: number, dpr: number) => {
      const pw = Math.max(1, Math.round(w * dpr));
      const ph = Math.max(1, Math.round(h * dpr));
      const cx = w * 0.5;
      const cy = w < 640 ? h * 0.45 : h * 0.5;
      const artScale = w < 640 ? Math.min(w * 0.34, h * 0.36) : Math.min(w * 0.34, h * 0.44);

      // 1. Pre-baked macro skin + lighting + pores
      const skinCanvas = skinBaseCacheRef.current || document.createElement('canvas');
      skinCanvas.width = pw;
      skinCanvas.height = ph;
      const sctx = skinCanvas.getContext('2d', { alpha: false });
      if (sctx) {
        sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const skinHoriz = sctx.createLinearGradient(0, 0, w, 0);
        skinHoriz.addColorStop(0, '#4f3628');
        skinHoriz.addColorStop(0.24, '#8d644b');
        skinHoriz.addColorStop(0.5, '#c49374');
        skinHoriz.addColorStop(0.76, '#875f47');
        skinHoriz.addColorStop(1, '#483024');
        sctx.fillStyle = skinHoriz;
        sctx.fillRect(0, 0, w, h);

        const keyGlow = sctx.createRadialGradient(
          cx,
          cy - h * 0.04,
          artScale * 0.15,
          cx,
          cy,
          Math.max(w, h) * 0.62
        );
        keyGlow.addColorStop(0, 'rgba(255, 228, 204, 0.28)');
        keyGlow.addColorStop(0.5, 'rgba(220, 170, 136, 0.06)');
        keyGlow.addColorStop(1, 'rgba(6, 20, 43, 0.55)');
        sctx.fillStyle = keyGlow;
        sctx.fillRect(0, 0, w, h);

        if (skinTileRef.current) {
          const pattern = sctx.createPattern(skinTileRef.current, 'repeat');
          if (pattern) {
            sctx.fillStyle = pattern;
            sctx.fillRect(0, 0, w, h);
          }
        }
      }
      skinBaseCacheRef.current = skinCanvas;

      // 2. Pre-baked top & bottom navy vignettes
      const vigCanvas = vignetteCacheRef.current || document.createElement('canvas');
      vigCanvas.width = pw;
      vigCanvas.height = ph;
      const vctx = vigCanvas.getContext('2d');
      if (vctx) {
        vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        vctx.clearRect(0, 0, w, h);

        const topVig = vctx.createLinearGradient(0, 0, 0, h * 0.24);
        topVig.addColorStop(0, '#06142B');
        topVig.addColorStop(1, 'rgba(6, 20, 43, 0)');
        vctx.fillStyle = topVig;
        vctx.fillRect(0, 0, w, h * 0.24);

        const botVig = vctx.createLinearGradient(0, h * 0.72, 0, h);
        botVig.addColorStop(0, 'rgba(6, 20, 43, 0)');
        botVig.addColorStop(1, '#06142B');
        vctx.fillStyle = botVig;
        vctx.fillRect(0, h * 0.72, w, h * 0.28);
      }
      vignetteCacheRef.current = vigCanvas;
    };

    let rafId = 0;
    let lastNow = performance.now();
    let forceRedraw = true;

    const drawFrame = (now: number) => {
      rafId = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      // Advance unified timeline inside the exact same rAF tick
      stepAutoPlay(dt);

      const targetP = progressRef.current;
      let curP = displayPRef.current;
      if (playingRef.current) {
        curP = targetP;
      } else {
        const diff = targetP - curP;
        if (Math.abs(diff) < 0.00025) {
          curP = targetP;
        } else {
          curP += diff * (1 - Math.exp(-18 * dt));
        }
      }
      displayPRef.current = curP;

      // Direct lightweight DOM updates for buttery 60fps scrubber & readout without React churn
      if (sliderRef.current && !draggingSliderRef.current) {
        const sliderVal = String(Math.round(curP * 1000));
        if (sliderRef.current.value !== sliderVal) {
          sliderRef.current.value = sliderVal;
        }
      }
      if (pReadoutRef.current) {
        const txt = `p = ${curP.toFixed(2)}`;
        if (pReadoutRef.current.textContent !== txt) {
          pReadoutRef.current.textContent = txt;
        }
      }
      if (pctReadoutRef.current) {
        const pct = `${Math.round(curP * 100)}%`;
        if (pctReadoutRef.current.textContent !== pct) {
          pctReadoutRef.current.textContent = pct;
        }
      }

      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w > 0 && h > 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.round(w * dpr);
        const targetH = Math.round(h * dpr);

        // Resize backing store ONLY inline right before painting — zero black flash!
        if (
          canvas.width !== targetW ||
          canvas.height !== targetH ||
          !skinBaseCacheRef.current ||
          !vignetteCacheRef.current
        ) {
          canvas.width = targetW;
          canvas.height = targetH;
          rebuildStaticLayers(w, h, dpr);
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const cx = w * 0.5;
        const cy = w < 640 ? h * 0.45 : h * 0.5;
        const artScale = w < 640 ? Math.min(w * 0.34, h * 0.36) : Math.min(w * 0.34, h * 0.44);

        // 1. Instant GPU blit of baked macro skin + pores + studio light
        if (skinBaseCacheRef.current) {
          ctx.drawImage(skinBaseCacheRef.current, 0, 0, w, h);
        }

        // Localized soft redness during tattooing & shading
        if (curP >= 0.19 && curP <= 0.88) {
          const redness =
            curP < 0.63
              ? Math.min(0.28, (curP - 0.19) * 0.8)
              : Math.max(0, 0.28 - (curP - 0.63) * 1.15);
          if (redness > 0.01) {
            const rg = ctx.createRadialGradient(cx, cy, artScale * 0.15, cx, cy, artScale * 1.18);
            rg.addColorStop(0, `rgba(176, 48, 52, ${redness})`);
            rg.addColorStop(1, 'rgba(176, 48, 52, 0)');
            ctx.fillStyle = rg;
            ctx.fillRect(0, 0, w, h);
          }
        }

        // 2. Violet stencil residual on skin
        const stencilAlpha =
          curP < 0.55 ? 0.78 : Math.max(0.08, 0.78 - (curP - 0.55) * 1.5);
        drawWolfArt(ctx, cx, cy, artScale, '#7b61df', stencilAlpha, Math.max(1.8, artScale * 0.009), 1, 0);

        // 3. Jet-black linework & shading reveal
        const lineFrac = Math.min(1, Math.max(0, (curP - 0.19) / 0.17));
        const shadeFrac = Math.min(1, Math.max(0, (curP - 0.48) / 0.15));
        if (lineFrac > 0.005) {
          const healedMatte = curP >= 0.9 ? 0.84 : 0.94;
          const inkColor = curP >= 0.9 ? '#1c232d' : '#0f172a';
          drawWolfArt(
            ctx,
            cx,
            cy,
            artScale,
            inkColor,
            healedMatte,
            Math.max(2.1, artScale * 0.011),
            lineFrac,
            shadeFrac
          );
        }

        // 4. White thermal transfer paper with cylindrical peel curl (p = 0.00 -> 0.19)
        if (curP < 0.2) {
          const peel = Math.min(1, Math.max(0, curP / 0.19));
          const sheetAlpha = peel > 0.86 ? 1 - smoothstep(0.86, 1.0, peel) : 1;
          if (sheetAlpha > 0.01) {
            const sheetW = Math.min(w * 0.54, artScale * 2.15);
            const sheetH = Math.min(h * 0.74, artScale * 2.35);
            const foldRatio = Math.max(0, 0.96 - peel * 0.96);
            const visibleW = sheetW * Math.min(1, Math.max(0, foldRatio));

            ctx.save();
            ctx.globalAlpha = sheetAlpha;
            ctx.translate(cx, cy);
            ctx.rotate(-0.025 - peel * 0.08);
            ctx.translate(-sheetW * 0.48 + peel * sheetW * 0.08, -sheetH * 0.5);

            // Fast soft layered cast shadow (zero expensive shadowBlur)
            if (visibleW > 4) {
              ctx.fillStyle = 'rgba(6, 20, 43, 0.16)';
              ctx.beginPath();
              drawRoundedRect(ctx, 10, 12, visibleW + 4, sheetH + 4, 12);
              ctx.fill();
              ctx.fillStyle = 'rgba(6, 20, 43, 0.22)';
              ctx.beginPath();
              drawRoundedRect(ctx, 5, 6, visibleW, sheetH, 10);
              ctx.fill();
            }

            // Translucent backing ghost edge right of curled roll
            if (peel < 0.92) {
              const tailW = sheetW * (1 - Math.min(1, foldRatio));
              if (tailW > 4) {
                const tailGrad = ctx.createLinearGradient(visibleW, 0, visibleW + tailW, 0);
                tailGrad.addColorStop(0, 'rgba(148, 163, 184, 0.62)');
                tailGrad.addColorStop(0.55, 'rgba(203, 213, 225, 0.36)');
                tailGrad.addColorStop(1, 'rgba(15, 23, 42, 0.22)');
                ctx.fillStyle = tailGrad;
                ctx.beginPath();
                drawRoundedRect(ctx, visibleW, 0, tailW, sheetH, [0, 10, 10, 0]);
                ctx.fill();
              }
            }

            // Clipped white thermal sheet face with crisp violet transfer stencil
            if (visibleW > 6) {
              ctx.save();
              ctx.beginPath();
              drawRoundedRect(ctx, 0, 0, visibleW, sheetH, [10, 0, 0, 10]);
              ctx.clip();

              const pGrad = ctx.createLinearGradient(0, 0, sheetW, sheetH);
              pGrad.addColorStop(0, '#eef2f6');
              pGrad.addColorStop(0.38, '#ffffff');
              pGrad.addColorStop(0.75, '#f8fafc');
              pGrad.addColorStop(1, '#dce3ec');
              ctx.fillStyle = pGrad;
              ctx.fillRect(0, 0, sheetW, sheetH);

              ctx.fillStyle = 'rgba(71, 85, 105, 0.62)';
              ctx.font = `600 ${Math.max(10, Math.round(sheetW * 0.028))}px ui-monospace, SFMono-Regular, monospace`;
              ctx.fillText('THERMAL TRANSFER · RSI', 16, 26);

              drawWolfArt(
                ctx,
                sheetW * 0.48,
                sheetH * 0.5,
                artScale,
                '#7c5ce6',
                0.55,
                Math.max(1.8, artScale * 0.0085),
                1,
                0
              );
              ctx.restore();
            }

            // Glossy curved cylinder roll
            if (peel < 0.96 && visibleW > 2) {
              const rollW = Math.min(sheetW * 0.11, 52);
              const rx = visibleW - rollW * 0.45;
              const shGrad = ctx.createLinearGradient(rx - 20, 0, rx + rollW + 22, 0);
              shGrad.addColorStop(0, 'rgba(6,20,43,0)');
              shGrad.addColorStop(0.35, 'rgba(6,20,43,0.34)');
              shGrad.addColorStop(0.75, 'rgba(6,20,43,0.28)');
              shGrad.addColorStop(1, 'rgba(6,20,43,0)');
              ctx.fillStyle = shGrad;
              ctx.fillRect(rx - 20, 0, rollW + 42, sheetH);

              const cyl = ctx.createLinearGradient(rx, 0, rx + rollW, 0);
              cyl.addColorStop(0, '#64748b');
              cyl.addColorStop(0.18, '#cbd5e1');
              cyl.addColorStop(0.45, '#ffffff');
              cyl.addColorStop(0.68, '#f1f5f9');
              cyl.addColorStop(0.92, '#475569');
              cyl.addColorStop(1, '#1e293b');
              ctx.fillStyle = cyl;
              ctx.fillRect(rx, -2, rollW, sheetH + 4);
            }

            ctx.restore();
          }
        }

        // 5. Rotary Tattoo Machine Pass (Linework 0.19->0.36, Shading 0.48->0.63) with smooth glide
        const inLinePass = curP >= 0.19 && curP <= 0.36;
        const inShadePass = curP >= 0.48 && curP <= 0.63;
        if (inLinePass || inShadePass) {
          let targetX = 0;
          let targetY = 0;
          let penAlpha = 1;
          if (inLinePass) {
            [targetX, targetY] = getActiveLinePoint(lineFrac, artScale);
            penAlpha =
              smoothstep(0.19, 0.205, curP) * (1 - smoothstep(0.345, 0.36, curP));
          } else {
            const st = (curP - 0.48) / 0.15;
            targetX = Math.sin(st * Math.PI * 5) * artScale * 0.32;
            targetY = (-0.52 + st * 0.92) * artScale;
            penAlpha =
              smoothstep(0.48, 0.495, curP) * (1 - smoothstep(0.615, 0.63, curP));
          }

          const mp = machinePosRef.current;
          const bigJump = Math.abs(curP - mp.lastP) > 0.04;
          if (!mp.active || bigJump) {
            mp.x = targetX;
            mp.y = targetY;
            mp.active = true;
          } else {
            const glide = 1 - Math.exp(-22 * dt);
            mp.x += (targetX - mp.x) * glide;
            mp.y += (targetY - mp.y) * glide;
          }
          mp.lastP = curP;

          const buzz =
            playingRef.current && !reducedMotionRef.current ? Math.sin(now * 0.065) * 2.5 : 0;

          if (penAlpha > 0.01) {
            ctx.save();
            ctx.globalAlpha = penAlpha;
            ctx.translate(cx + mp.x, cy + mp.y);
            ctx.rotate(-0.56);

            // Fast GPU drop shadow silhouette (no shadowBlur!)
            ctx.save();
            ctx.translate(9, 11);
            ctx.fillStyle = 'rgba(6, 20, 43, 0.28)';
            ctx.beginPath();
            drawRoundedRect(ctx, -13, -132 + buzz, 26, 118, 7);
            ctx.fill();
            ctx.restore();

            ctx.fillStyle = '#cbd5e1';
            ctx.beginPath();
            ctx.moveTo(-5, -18 + buzz);
            ctx.lineTo(5, -18 + buzz);
            ctx.lineTo(0, 2 + buzz);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = '#0B1F3D';
            ctx.beginPath();
            drawRoundedRect(ctx, -13, -132 + buzz, 26, 114, 7);
            ctx.fill();

            ctx.fillStyle = '#D4A857';
            ctx.beginPath();
            drawRoundedRect(ctx, -15, -48 + buzz, 30, 22, 5);
            ctx.fill();

            ctx.fillStyle = '#EED084';
            ctx.fillRect(-13, -120 + buzz, 26, 5);
            ctx.fillRect(-15, -39 + buzz, 30, 2.5);
            ctx.restore();
          }
        } else {
          machinePosRef.current.active = false;
        }

        // 6. Soft White Cleanup Wipe (p = 0.36 -> 0.48) with smooth entry/exit fade
        if (curP >= 0.36 && curP <= 0.48) {
          const wt = (curP - 0.36) / 0.12;
          const wipeAlpha = smoothstep(0.36, 0.38, curP) * (1 - smoothstep(0.46, 0.48, curP));
          const wx = cx - artScale * 1.1 + wt * artScale * 2.2;
          ctx.save();
          ctx.globalAlpha = wipeAlpha;
          ctx.translate(wx, cy);
          ctx.rotate(-0.1);
          ctx.fillStyle = 'rgba(6, 20, 43, 0.14)';
          ctx.beginPath();
          drawRoundedRect(
            ctx,
            -artScale * 0.48 + 7,
            -artScale * 0.62 + 9,
            artScale * 0.96,
            artScale * 1.24,
            18
          );
          ctx.fill();
          ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
          ctx.beginPath();
          drawRoundedRect(
            ctx,
            -artScale * 0.48,
            -artScale * 0.62,
            artScale * 0.96,
            artScale * 1.24,
            18
          );
          ctx.fill();
          ctx.restore();
        }

        // 7. Translucent Protective Second-Skin Wrap (p = 0.63 -> 0.77)
        if (curP >= 0.62 && curP < 0.8) {
          const wAlpha =
            curP < 0.66
              ? smoothstep(0.62, 0.66, curP) * 0.22
              : curP > 0.75
              ? (1 - smoothstep(0.75, 0.8, curP)) * 0.22
              : 0.22;
          const rw = artScale * 1.95;
          const rh = artScale * 2.05;
          ctx.save();
          ctx.fillStyle = `rgba(226, 240, 255, ${wAlpha})`;
          ctx.strokeStyle = `rgba(238, 208, 132, ${wAlpha * 1.6})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          drawRoundedRect(ctx, cx - rw / 2, cy - rh / 2, rw, rh, 22);
          ctx.fill();
          ctx.stroke();

          const gloss = ctx.createLinearGradient(cx - rw / 2, cy - rh / 2, cx + rw / 2, cy + rh / 2);
          gloss.addColorStop(0, 'rgba(255,255,255,0)');
          gloss.addColorStop(0.42, `rgba(255,255,255,${wAlpha * 0.95})`);
          gloss.addColorStop(0.54, `rgba(255,255,255,${wAlpha * 0.2})`);
          gloss.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = gloss;
          ctx.fill();
          ctx.restore();
        }

        // 8. Water Wash Ripples & Soft Cream Absorption (p = 0.77 -> 0.94)
        if (curP >= 0.77 && curP <= 0.87) {
          const wt = (curP - 0.77) / 0.1;
          const washFade = smoothstep(0.77, 0.785, curP) * (1 - smoothstep(0.85, 0.87, curP));
          ctx.save();
          for (let i = 0; i < 4; i++) {
            const cycle = (wt * 2.2 + i * 0.25) % 1;
            ctx.strokeStyle = `rgba(220, 242, 255, ${(1 - cycle) * 0.45 * washFade})`;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(
              cx + ((i % 2) * 2 - 1) * artScale * 0.28,
              cy + (i < 2 ? -1 : 1) * artScale * 0.2,
              artScale * (0.14 + cycle * 0.65),
              0,
              Math.PI * 2
            );
            ctx.stroke();
          }
          ctx.restore();
        }
        if (curP >= 0.82 && curP <= 0.94) {
          const ct = (curP - 0.82) / 0.12;
          const cAlpha = Math.sin(ct * Math.PI) * 0.42;
          const swirl = ct * Math.PI * 2.5;
          ctx.save();
          ctx.fillStyle = `rgba(255, 252, 245, ${cAlpha})`;
          ctx.beginPath();
          ctx.arc(
            cx + Math.cos(swirl) * artScale * 0.22,
            cy + Math.sin(swirl) * artScale * 0.15,
            artScale * 0.56,
            0,
            Math.PI * 2
          );
          ctx.fill();
          ctx.restore();
        }

        // 9. Instant GPU blit of baked edge vignettes
        if (vignetteCacheRef.current) {
          ctx.drawImage(vignetteCacheRef.current, 0, 0, w, h);
        }
      }

      forceRedraw = false;
      const stillSettling = Math.abs(progressRef.current - displayPRef.current) >= 0.00025;
      if (playingRef.current || stillSettling) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const scheduleFrame = () => {
      forceRedraw = true;
      if (!rafId) {
        lastNow = performance.now();
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    wakeLoopRef.current = scheduleFrame;

    // Schedule-only ResizeObserver: never clears canvas.width outside drawFrame!
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            scheduleFrame();
          })
        : null;
    ro?.observe(canvas);

    // Paint frame 0 immediately on mount so zero black flash occurs
    drawFrame(performance.now());
    if (playingRef.current) {
      rafId = requestAnimationFrame(drawFrame);
    }

    return () => {
      wakeLoopRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [progressRef, playingRef, stepAutoPlay]);

  // Wake canvas loop cleanly whenever timeline state or progress changes
  useEffect(() => {
    wakeLoopRef.current?.();
  }, [p, playing, reducedMotion]);

  const stage = getStageForProgress(p);

  const stageContent = (
    <div
      className={
        hero
          ? 'sticky top-16 h-[calc(100svh-4rem)] min-h-[520px] w-full overflow-hidden bg-[#06142B] [transform:translateZ(0)]'
          : `relative w-full overflow-hidden bg-[#06142B] [transform:translateZ(0)] ${
              compact ? 'h-[clamp(380px,56svh,500px)]' : 'h-[clamp(460px,74svh,640px)]'
            }`
      }
    >
      <canvas
        ref={canvasRef}
        aria-label="Overhead macro skin view illustrating RainSmiles Ink tattoo stencil transfer, linework, cleanup, shading, second-skin wrap, wash, cream, and healed finish"
        className="pointer-events-none block h-full w-full [transform:translateZ(0)]"
      />

      {/* Top HUD */}
      <div
        className={`pointer-events-none absolute inset-x-4 z-10 flex items-start justify-between gap-4 sm:inset-x-7 ${
          hero ? 'top-4 sm:top-5' : 'top-5'
        }`}
      >
        <div className="flex items-center gap-3">
          <picture className="h-10 w-10 shrink-0 sm:h-11 sm:w-11">
            <source
              srcSet="/assets/rainsmiles-logo-44.webp 1x, /assets/rainsmiles-logo-88.webp 2x"
              type="image/webp"
            />
            <img
              src="/assets/rainsmiles-logo-88.png"
              alt="RainSmiles Ink logo"
              width={44}
              height={44}
              className="h-full w-full object-contain drop-shadow-[0_2px_10px_rgba(6,20,43,0.9)]"
            />
          </picture>
          <div className="flex flex-col">
            {hero ? (
              <h1 className="font-display text-sm font-semibold tracking-[0.14em] text-[#EED084] sm:text-base">
                RAINSMILES INK
              </h1>
            ) : (
              <strong className="font-display text-sm font-semibold tracking-[0.14em] text-[#EED084]">
                RAINSMILES INK
              </strong>
            )}
            <span className="text-[10px] tracking-[0.18em] text-[#F6EFE0]/85">
              SMILES FORGED IN PAIN
            </span>
          </div>
        </div>

        <div className="flex flex-col items-end text-right">
          <span
            ref={pReadoutRef}
            className="mb-2 rounded-full border border-[#D4A857]/35 bg-[#06142B]/75 px-3 py-1 font-mono text-[11px] tabular-nums text-[#EED084]"
          >
            p = {p.toFixed(2)}
          </span>
          <p className="font-display text-2xl font-medium leading-none tracking-[0.06em] text-[#EED084] drop-shadow-[0_2px_14px_rgba(6,20,43,0.9)] sm:text-4xl">
            {stage.time}
          </p>
          <p className="mt-1.5 text-[10px] font-medium tracking-[0.2em] text-[#F6EFE0]/85 sm:text-[11px]">
            {stage.subtitle}
          </p>
        </div>
      </div>

      {/* Right vertical 7-stage dot rail (clickable jump controls) */}
      <nav
        aria-label="Healing stages"
        className="absolute right-4 top-1/2 z-10 hidden -translate-y-1/2 flex-col items-end gap-2.5 sm:right-7 sm:flex"
      >
        {HEALING_STAGES.map((item) => {
          const active = item.index === stage.index;
          return (
            <button
              key={item.shortLabel}
              type="button"
              onClick={() => scrubTo(Math.min(0.99, item.start + 0.01))}
              className="group flex items-center gap-2.5 text-right transition-colors"
            >
              <span
                className={`text-xs transition-colors ${
                  active
                    ? 'font-medium text-[#EED084]'
                    : 'text-[#F6EFE0]/65 group-hover:text-[#F6EFE0]'
                }`}
              >
                {item.shortLabel}
              </span>
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full border transition-all ${
                  active
                    ? 'scale-125 border-[#EED084] bg-[#EED084] shadow-[0_0_8px_rgba(238,208,132,0.8)]'
                    : 'border-[#F6EFE0]/45 bg-transparent group-hover:border-[#EED084]'
                }`}
              />
            </button>
          );
        })}
      </nav>

      {/* Bottom centered compact glass scrubber card */}
      <div className="absolute bottom-4 left-1/2 z-10 w-[min(600px,calc(100%-24px))] -translate-x-1/2 rounded-xl border border-[#D4A857]/30 bg-[#06142B]/94 px-4 py-3 shadow-[0_14px_40px_rgba(0,0,0,0.45)] sm:bottom-5 md:bg-[#06142B]/86 md:backdrop-blur-md">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={togglePlaying}
            disabled={reducedMotion}
            aria-label={playing ? 'Pause walkthrough' : 'Play walkthrough'}
            className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#D4A857]/60 bg-transparent text-[#EED084] transition-colors hover:bg-[#D4A857] hover:text-[#06142B] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {playing ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[1px]" aria-hidden="true" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <p className="truncate text-[#F6EFE0]/92">
                <strong className="font-semibold text-[#EED084]">{stage.shortLabel}</strong>
                <span className="text-[#C7B897]"> — {stage.desc}</span>
              </p>
              <span
                ref={pctReadoutRef}
                className="shrink-0 font-mono text-[11px] tabular-nums text-[#EED084]"
              >
                {Math.round(p * 100)}%
              </span>
            </div>

            <input
              ref={sliderRef}
              type="range"
              min={0}
              max={1000}
              defaultValue={Math.round(p * 1000)}
              onPointerDown={() => {
                draggingSliderRef.current = true;
              }}
              onPointerUp={() => {
                draggingSliderRef.current = false;
              }}
              onPointerCancel={() => {
                draggingSliderRef.current = false;
              }}
              onBlur={() => {
                draggingSliderRef.current = false;
              }}
              onChange={(e) => scrubTo(Number(e.target.value) / 1000)}
              aria-label="Healing timeline progress"
              className="mt-2 h-1 w-full cursor-pointer accent-[#EED084]"
            />
          </div>
        </div>

        <p className="mt-1.5 text-[10px] leading-snug text-[#F6EFE0]/60">
          General care walkthrough only — not a substitute for professional medical advice. Seek medical care for signs of infection.
        </p>
      </div>
    </div>
  );

  if (hero) {
    return (
      <section
        ref={trackRef}
        aria-label="RainSmiles Ink Overhead Healing Timeline"
        className="relative h-[340svh] bg-[#06142B] md:h-[520vh]"
      >
        {stageContent}
      </section>
    );
  }

  return (
    <section
      aria-label="RainSmiles Ink Healing Preview"
      className="relative w-full bg-[#06142B]"
    >
      {stageContent}
    </section>
  );
}
