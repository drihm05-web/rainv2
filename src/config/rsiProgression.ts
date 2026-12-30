export type StageKind = 'video' | 'image';

export interface RsiStage {
  id: 'print' | 'stencil' | 'machine' | 'wrapped';
  range: [number, number];
  timecode: string;
  hudLabel: string;
  shortLabel: string;
  summary: string;
  kind: StageKind;
  rawUploadName: string;
  prodSrc: string;
  prodPoster?: string;
  cropNote: string;
}

/**
 * RainSmiles Ink — Real Studio Session Progression (Sole Source of Truth).
 * Uses real studio captures only (no synthetic canvas, SVG, or placeholder art).
 *
 * Pre-push media hygiene:
 * - Transcode .mov files to H.264 .mp4 (with -movflags +faststart) under /public/media/
 * - Convert .heic to .webp / .avif under /public/media/
 */
export const RSI_PROGRESSION_STAGES: RsiStage[] = [
  {
    id: 'print',
    range: [0.0, 0.22],
    timecode: '0H 00M',
    hudLabel: 'THERMAL PRINT',
    shortLabel: 'Print',
    summary: 'Ambition printer feeding the stencil sheet',
    kind: 'video',
    rawUploadName: 'D2783D86-258A-41B9-8928-98A56050D3E3_IMG_2547.mov',
    prodSrc: '/media/rsi-print.mp4',
    prodPoster: '/media/rsi-print.webp',
    cropNote: 'Center on printer output; feather side edges into #0b1224',
  },
  {
    id: 'stencil',
    range: [0.22, 0.46],
    timecode: '0H 00M',
    hudLabel: 'STENCIL TRANSFER',
    shortLabel: 'Stencil',
    summary: 'Peeling and trimming the purple stencil sheet for skin placement',
    kind: 'video',
    rawUploadName: '5413F55A-5135-4696-8050-5574C7940668_IMG_2548.mov',
    prodSrc: '/media/rsi-stencil.mp4',
    prodPoster: '/media/rsi-stencil.webp',
    cropNote: 'Keep gloved peel & stencil reveal; real studio capture only',
  },
  {
    id: 'machine',
    range: [0.46, 0.74],
    timecode: '0H 45M',
    hudLabel: 'SESSION IN PROGRESS',
    shortLabel: 'Machine',
    summary: 'Needle pass over the butterfly, lily, and compass stencil',
    kind: 'video',
    rawUploadName: 'D2A01BF8-9ADD-44A7-BA5A-5FE57A5B1EA2_IMG_2561.mov',
    prodSrc: '/media/rsi-machine.mp4',
    prodPoster: '/media/rsi-machine.webp',
    cropNote: 'Tight needle/skin crop only; drop wide studio pull-back',
  },
  {
    id: 'wrapped',
    range: [0.74, 1.0],
    timecode: '2H 30M',
    hudLabel: 'FINISHED & WRAPPED',
    shortLabel: 'Wrapped',
    summary: 'Completed butterfly, lily & Roman-numeral wheel under second skin',
    kind: 'image',
    rawUploadName:
      'GEM_PHOTO_F06DD6BA-2721-42EF-BFF7-918B0A1DB9B4_L0_001_2EC77051-1E88-480C-9C9D-C3E4B8869411_IMG_2581.heic',
    prodSrc: '/media/rsi-wrapped.webp',
    cropNote: 'Preserve exact arm framing & film sheen; match warm vignette',
  },
];

export const HEALING_STAGES = RSI_PROGRESSION_STAGES;

export function getRsiStageForProgress(progress: number): RsiStage {
  const clamped = Math.min(1, Math.max(0, progress));
  return (
    RSI_PROGRESSION_STAGES.find((s) => clamped >= s.range[0] && clamped <= s.range[1]) ??
    RSI_PROGRESSION_STAGES[RSI_PROGRESSION_STAGES.length - 1]
  );
}
