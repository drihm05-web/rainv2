import { BUSINESS_CONFIG } from '../config/business.ts';
import type { GoogleBusinessProfileData } from '../types/studio.ts';

let cachedProfile: GoogleBusinessProfileData | null = null;

export function getFallbackBusinessData(): GoogleBusinessProfileData {
  return {
    source: 'static_config',
    configured: false,
    cachedAt: new Date().toISOString(),
    cacheTtlHours: 18,
    displayName: BUSINESS_CONFIG.legalName,
    formattedAddress: BUSINESS_CONFIG.address.full,
    nationalPhoneNumber: null,
    websiteUri: BUSINESS_CONFIG.canonicalUrl,
    googleMapsUri: BUSINESS_CONFIG.address.googleMapsSearchUrl,
    rating: null,
    userRatingCount: null,
    openingHours: BUSINESS_CONFIG.hours.map((h) => `${h.day}: ${h.hours}`),
    reviews: [],
    attribution: 'RainSmiles Ink Studio Profile (connect Google Places API for live ratings)',
  };
}

/**
 * Decoupled data fetching service for Google Business Profile hours,
 * contact details, rating summary, and reviews.
 */
export async function fetchBusinessData(forceRefresh = false): Promise<GoogleBusinessProfileData> {
  if (!forceRefresh && cachedProfile) {
    return cachedProfile;
  }

  try {
    const url = forceRefresh ? '/api/google-profile?refresh=1' : '/api/google-profile';
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as GoogleBusinessProfileData;
    cachedProfile = data;
    return data;
  } catch {
    return cachedProfile ?? getFallbackBusinessData();
  }
}
