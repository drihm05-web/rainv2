import { useState } from 'react';
import { STUDIO_ASSETS, BUSINESS_CONFIG } from '../config/business.ts';
import { MonogramIcon } from './MonogramIcon.tsx';

interface BrandEmblemProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function BrandEmblem({ size = 'lg', className = '' }: BrandEmblemProps) {
  const [failed, setFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'h-14 w-14'
      : size === 'md'
      ? 'h-28 w-28 sm:h-32 sm:w-32'
      : 'h-36 w-36 sm:h-44 sm:w-44 lg:h-52 lg:w-52';

  if (failed) {
    return (
      <div
        className={`flex items-center justify-center rounded-full border border-[#D4A857]/40 bg-[#0B1F3D] p-3 ${dims} ${className}`}
      >
        <MonogramIcon className="h-full w-full" />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden rounded-full ring-1 ring-[#D4A857]/35 shadow-[0_18px_48px_rgba(0,0,0,0.55)] ${dims} ${className}`}
    >
      <img
        src={STUDIO_ASSETS.emblemLarge}
        srcSet={`${STUDIO_ASSETS.emblem} 96w, ${STUDIO_ASSETS.emblemLarge} 416w`}
        sizes="(max-width: 640px) 144px, 208px"
        alt={`${BUSINESS_CONFIG.brandName} embossed gold smiley-flower crest emblem`}
        width={416}
        height={416}
        decoding="async"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    </div>
  );
}
