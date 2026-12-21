import { BUSINESS_CONFIG, STUDIO_ASSETS } from '../config/business.ts';

/**
 * Renders the original RainSmiles Ink embossed gold smiley-flower logo image
 * scaled cleanly with preserved aspect ratio (never a fake SVG sunflower).
 */
export function MonogramIcon({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <img
      src={STUDIO_ASSETS.emblem}
      alt={`${BUSINESS_CONFIG.brandName} logo`}
      width={64}
      height={64}
      referrerPolicy="no-referrer"
      className={`rounded-full object-cover ring-1 ring-[#D4A857]/40 ${className}`}
    />
  );
}
