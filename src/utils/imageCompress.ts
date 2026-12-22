/**
 * iPhone-safe client-side image resizing & compression for CMS uploads.
 * Never passes 'image/webp' to canvas.toBlob() because iOS Safari silently
 * falls back to oversized PNG output. Encodes as JPEG unless the source is
 * a PNG with actual transparent pixels.
 */

export interface ImageCompressOptions {
  maxWidth: number;
  quality: number;
  skipThresholdBytes?: number;
}

const DEFAULT_SKIP_BYTES = 250 * 1024; // 250 KiB
const RASTER_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

/** Sample alpha channel on a small offscreen copy to detect genuine PNG transparency quickly */
export function hasCanvasTransparentPixels(
  source: HTMLImageElement | HTMLCanvasElement,
  srcW: number,
  srcH: number
): boolean {
  try {
    const sampleMax = 128;
    const scale = Math.min(1, sampleMax / Math.max(1, srcW, srcH));
    const sw = Math.max(1, Math.round(srcW * scale));
    const sh = Math.max(1, Math.round(srcH * scale));
    const probe = document.createElement('canvas');
    probe.width = sw;
    probe.height = sh;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(source, 0, 0, sw, sh);
    const data = ctx.getImageData(0, 0, sw, sh).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]! < 250) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function compressImageForUpload(
  file: File,
  options: ImageCompressOptions
): Promise<File> {
  if (!RASTER_MIMES.has(file.type)) {
    return file;
  }

  const skipBytes = options.skipThresholdBytes ?? DEFAULT_SKIP_BYTES;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Unable to read image for compression.'));
      img.src = objectUrl;
    });

    const natW = img.naturalWidth || 1;
    const natH = img.naturalHeight || 1;
    const longestSide = Math.max(natW, natH);

    // Leave already-optimized files untouched
    if (longestSide <= options.maxWidth && file.size <= skipBytes) {
      return file;
    }

    const scale = longestSide > options.maxWidth ? options.maxWidth / longestSide : 1;
    const outW = Math.max(1, Math.round(natW * scale));
    const outH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    const preserveAlpha =
      file.type === 'image/png' && hasCanvasTransparentPixels(img, natW, natH);
    const outMime = preserveAlpha ? 'image/png' : 'image/jpeg';

    if (!preserveAlpha) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, outW, outH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(
        (b) => resolve(b),
        outMime,
        outMime === 'image/jpeg' ? options.quality : undefined
      )
    );
    if (!blob) return file;

    // Avoid inflating a PNG that had transparency if resizing didn't reduce size
    if (preserveAlpha && longestSide <= options.maxWidth && blob.size >= file.size) {
      return file;
    }

    const ext = outMime === 'image/png' ? '.png' : '.jpg';
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'studio-image';
    return new File([blob], `${baseName}${ext}`, {
      type: outMime,
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
