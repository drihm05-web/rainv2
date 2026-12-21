import { ExternalLink, MapPin, Star } from 'lucide-react';
import type { GoogleBusinessProfileData } from '../types/studio.ts';
import { BUSINESS_CONFIG } from '../config/business.ts';

interface GoogleRatingStripProps {
  profile: GoogleBusinessProfileData | null;
  loading: boolean;
}

export function GoogleRatingStrip({ profile, loading }: GoogleRatingStripProps) {
  const hasLiveRating =
    profile &&
    profile.source !== 'static_config' &&
    typeof profile.rating === 'number' &&
    typeof profile.userRatingCount === 'number' &&
    profile.userRatingCount > 0;

  const mapsUrl = profile?.googleMapsUri || BUSINESS_CONFIG.address.googleMapsSearchUrl;

  return (
    <div className="flex min-h-[54px] flex-col items-start justify-between gap-3 border border-[#D4A857]/25 bg-[#0B1F3D]/80 px-5 py-3 text-sm sm:min-h-[48px] sm:flex-row sm:items-center">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[#C7B897]">
        <MapPin className="h-4 w-4 shrink-0 text-[#D4A857]" aria-hidden="true" />
        <span className="font-medium text-[#F6EFE0]">Google Business Profile</span>
        <span aria-hidden="true">·</span>

        {loading ? (
          <span>Midrand, Johannesburg · Studio reviews on Google Business Profile</span>
        ) : hasLiveRating ? (
          <>
            <span className="inline-flex items-center gap-1 font-mono font-medium tabular-nums text-[#EED084]">
              {profile.rating!.toFixed(1)}
              <Star className="h-3.5 w-3.5 fill-[#D4A857] text-[#D4A857]" aria-hidden="true" />
            </span>
            <span className="tabular-nums">({profile.userRatingCount} Google reviews)</span>
            <span aria-hidden="true">·</span>
            <span className="text-xs">{profile.attribution}</span>
          </>
        ) : (
          <span>Midrand, Johannesburg · Studio reviews on Google Business Profile</span>
        )}
      </div>

      <a
        href={mapsUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold tracking-[0.06em] text-[#EED084] transition-colors hover:text-[#F6EFE0] whitespace-nowrap"
      >
        View on Google
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}
