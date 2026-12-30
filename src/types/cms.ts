export interface PortfolioEntry {
  id: string;
  title: string;
  category: string; // Never empty; defaults to "Main"
  styleLabel: string;
  artist: string;
  placement: string;
  story: string;
  imageUrl: string;
  alt: string;
}

export interface HealedGalleryItem {
  id: string;
  title: string;
  caption: string;
  timeframe: string; // e.g. "Healed 6 weeks"
  imageUrl: string;
  alt: string;
}

export interface FaqEntry {
  id: string;
  category: string;
  question: string;
  answer: string;
}

export interface AboutChapter {
  id: string;
  heading: string;
  paragraphs: string[];
}

export interface AdConfig {
  enabled: boolean;
  clientId: string; // e.g. ca-pub-XXXXXXXXXXXXXXXX
  homeSlotId: string;
  aboutSlotId: string;
  aftercareSlotId: string;
  healingSlotId: string;
  faqSlotId: string;
}

export interface ArtistProfile {
  id: string;
  name: string;
  role: string;
  specialtyLabel: string;
  active: boolean;
}

export interface StudioSettings {
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  branchCode: string;
  accountType: string;
  depositPercent: number; // strictly % of quoted amount, default 50
  adminNotificationEmail: string;
  whatsappNumber: string; // digits only e.g. 27821234567
  businessRegNumber: string; // displayed in footer
  consentFormUrl: string;
  consentFormName: string;
  googleCalendarClientId: string;
  googleSiteVerification?: string;
}

export interface StudioScheduling {
  slotTimes: string[]; // HH:mm
  availableDays: number[]; // 0=Sun .. 6=Sat
  blackoutDates: string[]; // YYYY-MM-DD
  artists: ArtistProfile[];
}

export interface CmsContent {
  version: number;
  updatedAt: string;
  home: {
    heroMediaType: 'image' | 'video';
    heroBackgroundUrl: string;
    heroPosterUrl?: string;
    heroSubtitle: string;
  };
  portfolioCategories: string[]; // Always contains at least "Main"
  portfolioItems: PortfolioEntry[];
  healedGallery: HealedGalleryItem[];
  about: {
    heroMediaType: 'image' | 'video';
    heroBackgroundUrl: string;
    heroPosterUrl?: string;
    artistImageUrl: string;
    artistImageAlt: string;
    artistTitle: string;
    introSubtitle: string;
    chapters: AboutChapter[];
    partnershipsDisclaimer: string;
  };
  faqItems: FaqEntry[];
  ads: AdConfig;
  legalNotes: {
    privacyAdditionalNote: string;
    termsAdditionalNote: string;
  };
  studioSettings: StudioSettings;
  scheduling: StudioScheduling;
}
