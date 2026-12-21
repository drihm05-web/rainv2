export interface HealingStageMeta {
  index: number;
  start: number;
  end: number;
  shortLabel: string;
  label: string;
  time: string;
  subtitle: string;
  desc: string;
}

export const HEALING_STAGES: readonly HealingStageMeta[] = [
  {
    index: 0,
    start: 0.0,
    end: 0.19,
    shortLabel: 'Stencil',
    label: 'Stencil Transfer',
    time: '0H 00M',
    subtitle: 'STENCIL TRANSFER',
    desc: 'White thermal sheet presses onto skin and peels off, leaving violet stencil.',
  },
  {
    index: 1,
    start: 0.19,
    end: 0.36,
    shortLabel: 'Linework',
    label: 'Linework Pass',
    time: '0H 45M',
    subtitle: 'LINEWORK PASS',
    desc: 'Rotary pen traces crisp black outlines along the violet transfer lines.',
  },
  {
    index: 2,
    start: 0.36,
    end: 0.48,
    shortLabel: 'Cleanup',
    label: 'Cleanup Wipe',
    time: '1H 30M',
    subtitle: 'CLEANUP WIPE',
    desc: 'Gentle studio wipe clears surface ink haze before shading begins.',
  },
  {
    index: 3,
    start: 0.48,
    end: 0.63,
    shortLabel: 'Shading',
    label: 'Shading & Depth',
    time: '2H 30M',
    subtitle: 'SHADING & DEPTH',
    desc: 'Layered black-and-grey shading builds soft tonal volume and contrast.',
  },
  {
    index: 4,
    start: 0.63,
    end: 0.77,
    shortLabel: 'Wrap',
    label: 'Second-Skin Wrap',
    time: 'DAY 1–2',
    subtitle: 'PROTECTIVE WRAP',
    desc: 'Barrier sheen and translucent second-skin film seal out friction and dust.',
  },
  {
    index: 5,
    start: 0.77,
    end: 0.90,
    shortLabel: 'Wash & Cream',
    label: 'Wash & Cream',
    time: 'DAY 2–7',
    subtitle: 'WASH & AFTERCARE',
    desc: 'Gentle running water rinses residue before light cream absorbs calmly.',
  },
  {
    index: 6,
    start: 0.90,
    end: 1.01,
    shortLabel: 'Healed',
    label: 'Healed Finish',
    time: 'WK 4+',
    subtitle: 'HEALED FINISH',
    desc: 'Pigment settles matte and crisp beneath calm, fully restored skin.',
  },
];

export function getStageForProgress(progress: number): HealingStageMeta {
  const clamped = Math.max(0, Math.min(1, progress));
  return HEALING_STAGES.find((s) => clamped < s.end) ?? HEALING_STAGES[HEALING_STAGES.length - 1];
}
