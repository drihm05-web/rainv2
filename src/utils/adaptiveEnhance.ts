/**
 * 100% client-side, zero-credit adaptive image optimizer for tattoo photography.
 * Uses HTML5 Canvas pixel analysis (no external APIs or fixed global filters).
 *
 * Pipeline (analyzed per image):
 * 1. Luminance histogram (0.299R + 0.587G + 0.114B) -> p1, p99, median
 * 2. Auto-Levels / Contrast Stretch (proportional, clamped gently at max 65% strength;
 *    skipped if the image already spans 0–255)
 * 3. Subtle Auto White Balance (Grey-World on midtones, clamped at max 30% strength)
 * 4. Adaptive Gamma (only lifts/lowers midtones when significantly under/overexposed)
 * 5. Edge-Aware Unsharp Mask (luminance-only with pixel-difference threshold so flat
 *    skin stays smooth and noise-free; skipped when edges are already crisp)
 * 6. iPhone-safe export: ALWAYS encodes via canvas.toBlob(..., 'image/jpeg', 0.85)
 *    — never WebP.
 */

export interface AdaptiveEnhanceOptions {
  maxWidth?: number;
  jpegQuality?: number;
}

export interface AdaptiveEnhanceStats {
  p1: number;
  p99: number;
  medianLum: number;
  levelsApplied: boolean;
  levelsStrength: number; // 0..0.65
  wbApplied: boolean;
  wbStrength: number; // 0..0.30
  wbGains: [number, number, number];
  gammaApplied: boolean;
  gamma: number;
  avgSharpness: number;
  sharpenApplied: boolean;
  sharpenAmount: number;
  width: number;
  height: number;
  outputBytes: number;
  alreadyBalanced: boolean;
}

export interface AdaptiveEnhanceResult {
  dataUrl: string;
  blob: Blob;
  width: number;
  height: number;
  stats: AdaptiveEnhanceStats;
}

const DEFAULT_MAX_WIDTH = 1600;
const DEFAULT_JPEG_QUALITY = 0.85;
const MAX_LEVELS_STRENGTH = 0.65;
const MAX_WB_STRENGTH = 0.3;
const SHARPEN_EDGE_TARGET = 13.5;
const SHARPEN_THRESHOLD = 7;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode JPEG data URL.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    // Always encode as JPEG — never 'image/webp' due to iOS Safari PNG fallback.
    canvas.toBlob(
      (b) => {
        if (!b) reject(new Error('Could not export optimized JPEG image.'));
        else resolve(b);
      },
      'image/jpeg',
      quality
    );
  });
}

async function loadDrawable(
  source: File | Blob | HTMLImageElement | HTMLCanvasElement
): Promise<{ drawable: HTMLImageElement | HTMLCanvasElement; width: number; height: number; cleanup: () => void }> {
  if (source instanceof HTMLCanvasElement) {
    return {
      drawable: source,
      width: source.width || 1,
      height: source.height || 1,
      cleanup: () => {},
    };
  }
  if (source instanceof HTMLImageElement) {
    if (!source.complete || source.naturalWidth === 0) {
      await new Promise<void>((resolve, reject) => {
        source.onload = () => resolve();
        source.onerror = () => reject(new Error('Unable to decode image.'));
      });
    }
    return {
      drawable: source,
      width: source.naturalWidth || source.width || 1,
      height: source.naturalHeight || source.height || 1,
      cleanup: () => {},
    };
  }
  const objectUrl = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Unable to decode selected image file.'));
      img.src = objectUrl;
    });
    return {
      drawable: img,
      width: img.naturalWidth || 1,
      height: img.naturalHeight || 1,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Resizes an image to JPEG without applying any pixel enhancement
 * (used when the user enables "Skip Auto-Enhance" for a raw original).
 */
export async function resizeRawToJpeg(
  source: File | Blob,
  options: AdaptiveEnhanceOptions = {}
): Promise<{ dataUrl: string; blob: Blob; width: number; height: number }> {
  const maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
  const quality = options.jpegQuality ?? DEFAULT_JPEG_QUALITY;
  const loaded = await loadDrawable(source);
  try {
    const longestSide = Math.max(loaded.width, loaded.height);
    const scale = longestSide > maxWidth ? maxWidth / longestSide : 1;
    const outW = Math.max(1, Math.round(loaded.width * scale));
    const outH = Math.max(1, Math.round(loaded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable on this device.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(loaded.drawable, 0, 0, outW, outH);

    const blob = await canvasToJpegBlob(canvas, quality);
    const dataUrl = await blobToDataUrl(blob);
    return { dataUrl, blob, width: outW, height: outH };
  } finally {
    loaded.cleanup();
  }
}

/** Compute average edge gradient sharpness over a strided luminance buffer */
function measureAverageSharpness(lum: Float32Array, width: number, height: number): number {
  if (width < 4 || height < 4) return SHARPEN_EDGE_TARGET;
  const step = width > 900 || height > 900 ? 2 : 1;
  let sum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += step) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += step) {
      const idx = row + x;
      const gx = lum[idx + 1]! - lum[idx - 1]!;
      const gy = lum[idx + width]! - lum[idx - width]!;
      sum += Math.abs(gx) + Math.abs(gy);
      count++;
    }
  }
  return count > 0 ? sum / count : SHARPEN_EDGE_TARGET;
}

/**
 * Separable 3x3 box blur on luminance buffer (fast, zero color fringing)
 * used for edge-aware luminance-only unsharp masking.
 */
function boxBlur3x3(src: Float32Array, width: number, height: number): Float32Array {
  const horiz = new Float32Array(src.length);
  const out = new Float32Array(src.length);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    horiz[row] = src[row]!;
    if (width > 1) horiz[row + width - 1] = src[row + width - 1]!;
    for (let x = 1; x < width - 1; x++) {
      horiz[row + x] = (src[row + x - 1]! + src[row + x]! + src[row + x + 1]!) / 3;
    }
  }

  for (let x = 0; x < width; x++) {
    out[x] = horiz[x]!;
    if (height > 1) out[(height - 1) * width + x] = horiz[(height - 1) * width + x]!;
  }
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    const prev = (y - 1) * width;
    const next = (y + 1) * width;
    for (let x = 0; x < width; x++) {
      out[row + x] = (horiz[prev + x]! + horiz[row + x]! + horiz[next + x]!) / 3;
    }
  }
  return out;
}

/** Format a compact, human-readable summary of adaptive edits applied */
export function formatAdaptiveSummary(stats: AdaptiveEnhanceStats): string {
  if (stats.alreadyBalanced) return 'Already well balanced';
  const parts: string[] = [];
  if (stats.levelsApplied) parts.push(`Levels ${Math.round(stats.levelsStrength * 100)}%`);
  if (stats.gammaApplied) parts.push(`Gamma ${stats.gamma.toFixed(2)}`);
  if (stats.wbApplied) parts.push('Auto WB');
  if (stats.sharpenApplied) parts.push('Crisp edges');
  return parts.length > 0 ? parts.join(' · ') : 'Already well balanced';
}

export async function adaptiveEnhanceImage(
  source: File | Blob | HTMLImageElement | HTMLCanvasElement,
  options: AdaptiveEnhanceOptions = {}
): Promise<AdaptiveEnhanceResult> {
  const maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
  const quality = options.jpegQuality ?? DEFAULT_JPEG_QUALITY;
  const loaded = await loadDrawable(source);

  try {
    const longestSide = Math.max(loaded.width, loaded.height);
    const scale = longestSide > maxWidth ? maxWidth / longestSide : 1;
    const width = Math.max(1, Math.round(loaded.width * scale));
    const height = Math.max(1, Math.round(loaded.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas pixel processing is unavailable on this device.');

    // White base ensures transparent PNG regions never turn black in JPEG export
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(loaded.drawable, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    const totalPixels = width * height;

    // --- Step 1: Luminance Histogram (0.299R + 0.587G + 0.114B) ---
    const hist = new Uint32Array(256);
    let midR = 0;
    let midG = 0;
    let midB = 0;
    let midCount = 0;
    let allR = 0;
    let allG = 0;
    let allB = 0;
    let satSum = 0;

    // Sample up to ~200k pixels for fast histogram + WB statistics on iPhone
    const statStride = totalPixels > 220_000 ? 4 : totalPixels > 80_000 ? 2 : 1;
    let sampledCount = 0;

    for (let i = 0; i < totalPixels; i += statStride) {
      const idx = i * 4;
      const r = data[idx]!;
      const g = data[idx + 1]!;
      const b = data[idx + 2]!;
      const y = clampByte(0.299 * r + 0.587 * g + 0.114 * b);
      hist[y]++;
      sampledCount++;

      allR += r;
      allG += g;
      allB += b;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      satSum += maxC > 0 ? (maxC - minC) / maxC : 0;

      // Prefer non-clipped midtones for grey-world white balance
      if (y >= 18 && y <= 238) {
        midR += r;
        midG += g;
        midB += b;
        midCount++;
      }
    }

    const p1Target = sampledCount * 0.01;
    const p50Target = sampledCount * 0.5;
    const p99Target = sampledCount * 0.99;

    let cum = 0;
    let p1 = 0;
    let medianLum = 128;
    let p99 = 255;
    let gotP1 = false;
    let gotP50 = false;
    let gotP99 = false;

    for (let bin = 0; bin < 256; bin++) {
      cum += hist[bin]!;
      if (!gotP1 && cum >= p1Target) {
        p1 = bin;
        gotP1 = true;
      }
      if (!gotP50 && cum >= p50Target) {
        medianLum = bin;
        gotP50 = true;
      }
      if (!gotP99 && cum >= p99Target) {
        p99 = bin;
        gotP99 = true;
      }
    }

    // --- Step 2: Auto-Levels / Contrast Stretch (max 65% strength) ---
    const span = p99 - p1;
    const alreadyFullRange = p1 <= 2 && p99 >= 253;
    let levelsApplied = false;
    let levelsStrength = 0;
    let inLow = 0;
    let inHigh = 255;

    if (!alreadyFullRange && span >= 20) {
      const deficit = 1 - span / 255;
      levelsStrength = clamp(deficit * 1.35, 0.2, MAX_LEVELS_STRENGTH);
      inLow = p1 * levelsStrength;
      inHigh = 255 - (255 - p99) * levelsStrength;
      if (inHigh - inLow >= 16 && (inLow >= 1.5 || inHigh <= 253.5)) {
        levelsApplied = true;
      } else {
        levelsStrength = 0;
        inLow = 0;
        inHigh = 255;
      }
    }

    const levelMap = (v: number): number => {
      if (!levelsApplied) return v;
      return clamp(((v - inLow) / (inHigh - inLow)) * 255, 0, 255);
    };

    // --- Step 3: Subtle Auto White Balance (Grey-World clamped to 30% strength) ---
    const meanR = levelMap(midCount > 250 ? midR / midCount : allR / Math.max(1, sampledCount));
    const meanG = levelMap(midCount > 250 ? midG / midCount : allG / Math.max(1, sampledCount));
    const meanB = levelMap(midCount > 250 ? midB / midCount : allB / Math.max(1, sampledCount));
    const avgSat = satSum / Math.max(1, sampledCount);
    const avgGray = (meanR + meanG + meanB) / 3;

    let wbApplied = false;
    let wbStrength = 0;
    let gainR = 1;
    let gainG = 1;
    let gainB = 1;

    // Skip WB on near-monochrome shots or already neutral lighting
    if (avgGray > 20 && avgSat > 0.05) {
      const rawGR = clamp(avgGray / Math.max(1, meanR), 0.82, 1.22);
      const rawGG = clamp(avgGray / Math.max(1, meanG), 0.82, 1.22);
      const rawGB = clamp(avgGray / Math.max(1, meanB), 0.82, 1.22);
      const maxDev = Math.max(
        Math.abs(rawGR - 1),
        Math.abs(rawGG - 1),
        Math.abs(rawGB - 1)
      );
      if (maxDev >= 0.035) {
        wbApplied = true;
        wbStrength = MAX_WB_STRENGTH;
        gainR = 1 + (rawGR - 1) * MAX_WB_STRENGTH;
        gainG = 1 + (rawGG - 1) * MAX_WB_STRENGTH;
        gainB = 1 + (rawGB - 1) * MAX_WB_STRENGTH;
      }
    }

    // --- Step 4: Adaptive Gamma (only if significantly under/overexposed) ---
    const effectiveMedian = levelMap(medianLum);
    let gammaApplied = false;
    let gamma = 1;

    if (effectiveMedian > 8 && effectiveMedian < 98) {
      const target = 114;
      gamma = clamp(Math.log(target / 255) / Math.log(effectiveMedian / 255), 0.72, 0.96);
      gammaApplied = true;
    } else if (effectiveMedian > 158 && effectiveMedian < 248) {
      const target = 142;
      gamma = clamp(Math.log(target / 255) / Math.log(effectiveMedian / 255), 1.04, 1.32);
      gammaApplied = true;
    }

    // Build combined per-channel LUTs (Levels -> White Balance -> Gamma)
    const lutR = new Uint8Array(256);
    const lutG = new Uint8Array(256);
    const lutB = new Uint8Array(256);

    for (let v = 0; v < 256; v++) {
      const lv = levelMap(v);
      let r = clamp(lv * gainR, 0, 255);
      let g = clamp(lv * gainG, 0, 255);
      let b = clamp(lv * gainB, 0, 255);
      if (gammaApplied) {
        r = Math.pow(r / 255, gamma) * 255;
        g = Math.pow(g / 255, gamma) * 255;
        b = Math.pow(b / 255, gamma) * 255;
      }
      lutR[v] = clampByte(r);
      lutG[v] = clampByte(g);
      lutB[v] = clampByte(b);
    }

    // Apply tone LUT & build luminance plane for sharpness analysis
    const lumPlane = new Float32Array(totalPixels);
    const toneChanged = levelsApplied || wbApplied || gammaApplied;

    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      const r = toneChanged ? lutR[data[idx]!]! : data[idx]!;
      const g = toneChanged ? lutG[data[idx + 1]!]! : data[idx + 1]!;
      const b = toneChanged ? lutB[data[idx + 2]!]! : data[idx + 2]!;
      if (toneChanged) {
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
      }
      lumPlane[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }

    // --- Step 5: Edge-Aware Unsharp Mask (luminance-only with threshold) ---
    const avgSharpness = measureAverageSharpness(lumPlane, width, height);
    let sharpenApplied = false;
    let sharpenAmount = 0;

    if (avgSharpness < SHARPEN_EDGE_TARGET && width >= 4 && height >= 4) {
      sharpenApplied = true;
      sharpenAmount = clamp(
        ((SHARPEN_EDGE_TARGET - avgSharpness) / SHARPEN_EDGE_TARGET) * 0.65,
        0.15,
        0.55
      );
      const blurred = boxBlur3x3(lumPlane, width, height);
      for (let i = 0; i < totalPixels; i++) {
        const diff = lumPlane[i]! - blurred[i]!;
        if (Math.abs(diff) >= SHARPEN_THRESHOLD) {
          const boost = diff * sharpenAmount;
          const idx = i * 4;
          data[idx] = clampByte(data[idx]! + boost);
          data[idx + 1] = clampByte(data[idx + 1]! + boost);
          data[idx + 2] = clampByte(data[idx + 2]! + boost);
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);

    // --- Step 6: iPhone-Safe JPEG Export (quality 0.85, never WebP) ---
    const blob = await canvasToJpegBlob(canvas, quality);
    const dataUrl = await blobToDataUrl(blob);

    const alreadyBalanced =
      !levelsApplied && !wbApplied && !gammaApplied && !sharpenApplied;

    return {
      dataUrl,
      blob,
      width,
      height,
      stats: {
        p1,
        p99,
        medianLum,
        levelsApplied,
        levelsStrength,
        wbApplied,
        wbStrength,
        wbGains: [gainR, gainG, gainB],
        gammaApplied,
        gamma,
        avgSharpness,
        sharpenApplied,
        sharpenAmount,
        width,
        height,
        outputBytes: blob.size,
        alreadyBalanced,
      },
    };
  } finally {
    loaded.cleanup();
  }
}
