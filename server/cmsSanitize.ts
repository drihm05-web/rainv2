import { DEFAULT_CMS_CONTENT } from '../src/config/defaultCms.ts';
import type { CmsContent } from '../src/types/cms.ts';
import { normalizeGoogleSiteVerification } from '../src/utils/googleVerification.ts';

export function isSafeMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^data:(image\/(jpeg|jpg|png|webp)|video\/(mp4|webm)|application\/pdf);base64,/i.test(trimmed)) {
    return true;
  }
  return false;
}

function sanitizeOptionalMediaUrl(
  hasField: boolean,
  rawValue: unknown,
  defaultValue: string
): string {
  if (!hasField) return defaultValue;
  const trimmed = String(rawValue ?? '').trim();
  if (!trimmed) return '';
  return isSafeMediaUrl(trimmed) ? trimmed : '';
}

export function sanitizeCmsContent(input: unknown): CmsContent {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<CmsContent>;
  const def = DEFAULT_CMS_CONTENT;

  const rawCategories = Array.isArray(raw.portfolioCategories)
    ? raw.portfolioCategories.map((c) => String(c || '').trim().slice(0, 40)).filter(Boolean)
    : def.portfolioCategories;
  const uniqueCategories = Array.from(new Set(['Main', ...rawCategories]));

  const portfolioItems = Array.isArray(raw.portfolioItems)
    ? raw.portfolioItems.slice(0, 60).map((item, idx) => {
        const obj = (item && typeof item === 'object' ? item : {}) as Partial<
          CmsContent['portfolioItems'][number]
        >;
        const cat = String(obj.category || '').trim().slice(0, 40);
        const safeCat = cat && uniqueCategories.includes(cat) ? cat : 'Main';
        const img = sanitizeOptionalMediaUrl(
          'imageUrl' in obj,
          obj.imageUrl,
          def.portfolioItems[0]?.imageUrl || ''
        );
        return {
          id:
            String(obj.id || `item-${idx + 1}`)
              .replace(/[^a-zA-Z0-9_-]/g, '')
              .slice(0, 60) || `item-${idx + 1}`,
          title: String(obj.title ?? 'Custom Piece').trim().slice(0, 80),
          category: safeCat,
          styleLabel: String(obj.styleLabel ?? safeCat).trim().slice(0, 80),
          artist: String(obj.artist ?? 'RainSmiles').trim().slice(0, 60),
          placement: String(obj.placement ?? 'Custom placement').trim().slice(0, 80),
          story: String(obj.story ?? '').trim().slice(0, 600),
          imageUrl: img,
          alt: String(obj.alt ?? obj.title ?? 'Custom tattoo by RainSmiles Ink').trim().slice(0, 180),
        };
      })
    : def.portfolioItems;

  const healedGallery = Array.isArray(raw.healedGallery)
    ? raw.healedGallery.slice(0, 40).map((item, idx) => {
        const obj = (item && typeof item === 'object' ? item : {}) as Partial<
          CmsContent['healedGallery'][number]
        >;
        const img = sanitizeOptionalMediaUrl(
          'imageUrl' in obj,
          obj.imageUrl,
          def.healedGallery[0]?.imageUrl || ''
        );
        return {
          id:
            String(obj.id || `healed-${idx + 1}`)
              .replace(/[^a-zA-Z0-9_-]/g, '')
              .slice(0, 60) || `healed-${idx + 1}`,
          title: String(obj.title ?? 'Healed Piece').trim().slice(0, 80),
          caption: String(obj.caption ?? '').trim().slice(0, 400),
          timeframe: String(obj.timeframe ?? 'Healed').trim().slice(0, 40),
          imageUrl: img,
          alt: String(obj.alt ?? obj.title ?? 'Healed tattoo photo').trim().slice(0, 180),
        };
      })
    : def.healedGallery;

  const faqItems = Array.isArray(raw.faqItems)
    ? raw.faqItems
        .slice(0, 50)
        .map((item, idx) => {
          const obj = (item && typeof item === 'object' ? item : {}) as Partial<
            CmsContent['faqItems'][number]
          >;
          return {
            id:
              String(obj.id || `faq-${idx + 1}`)
                .replace(/[^a-zA-Z0-9_-]/g, '')
                .slice(0, 60) || `faq-${idx + 1}`,
            category: String(obj.category ?? 'General').trim().slice(0, 50) || 'General',
            question: String(obj.question ?? '').trim().slice(0, 220),
            answer: String(obj.answer ?? '').trim().slice(0, 2000),
          };
        })
        .filter((f) => f.question.length > 0 && f.answer.length > 0)
    : def.faqItems;

  const chapters = Array.isArray(raw.about?.chapters)
    ? raw.about.chapters.slice(0, 12).map((ch, idx) => {
        const obj = (ch && typeof ch === 'object' ? ch : {}) as Partial<
          CmsContent['about']['chapters'][number]
        >;
        const paras = Array.isArray(obj.paragraphs)
          ? obj.paragraphs.map((p) => String(p ?? '').trim().slice(0, 2000)).filter(Boolean)
          : [];
        return {
          id:
            String(obj.id || `chapter-${idx + 1}`)
              .replace(/[^a-zA-Z0-9_-]/g, '')
              .slice(0, 60) || `chapter-${idx + 1}`,
          heading: String(obj.heading ?? `Section ${idx + 1}`).trim().slice(0, 140),
          paragraphs: paras.length > 0 ? paras : [''],
        };
      })
    : def.about.chapters;

  const rawHome = (raw.home && typeof raw.home === 'object' ? raw.home : {}) as Partial<
    CmsContent['home']
  >;
  const rawAbout = (raw.about && typeof raw.about === 'object' ? raw.about : {}) as Partial<
    CmsContent['about']
  >;

  const rawSettings = (raw.studioSettings && typeof raw.studioSettings === 'object'
    ? raw.studioSettings
    : {}) as Partial<CmsContent['studioSettings']>;
  const rawConsentUrl = String(rawSettings.consentFormUrl ?? '').trim();
  const rawDepositPct = Number(rawSettings.depositPercent);
  const safeDepositPct =
    Number.isFinite(rawDepositPct) && rawDepositPct >= 10 && rawDepositPct <= 100
      ? Math.round(rawDepositPct)
      : def.studioSettings.depositPercent;

  const rawSched = (raw.scheduling && typeof raw.scheduling === 'object'
    ? raw.scheduling
    : {}) as Partial<CmsContent['scheduling']>;
  const safeSlotTimes = Array.isArray(rawSched.slotTimes)
    ? Array.from(
        new Set(
          rawSched.slotTimes
            .map((t) => String(t || '').trim())
            .filter((t) => /^\d{2}:\d{2}$/.test(t))
        )
      )
        .sort()
        .slice(0, 24)
    : def.scheduling.slotTimes;
  const safeDays = Array.isArray(rawSched.availableDays)
    ? Array.from(
        new Set(
          rawSched.availableDays
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      ).sort()
    : def.scheduling.availableDays;
  const safeBlackout = Array.isArray(rawSched.blackoutDates)
    ? Array.from(
        new Set(
          rawSched.blackoutDates
            .map((d) => String(d || '').trim())
            .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        )
      )
        .sort()
        .slice(0, 200)
    : def.scheduling.blackoutDates;
  const safeArtists = Array.isArray(rawSched.artists)
    ? rawSched.artists.slice(0, 20).map((a, idx) => {
        const name = String(a?.name ?? '').trim().slice(0, 60) || `Artist ${idx + 1}`;
        const id =
          String(a?.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 40) || `artist-${idx + 1}`;
        return {
          id,
          name,
          role: String(a?.role ?? 'Tattoo Artist').trim().slice(0, 80),
          specialtyLabel: String(a?.specialtyLabel ?? name).trim().slice(0, 120),
          active: a?.active !== false,
        };
      })
    : def.scheduling.artists;

  return {
    version: 2,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim().length > 0
        ? raw.updatedAt
        : def.updatedAt,
    home: {
      heroMediaType: rawHome.heroMediaType === 'video' ? 'video' : 'image',
      heroBackgroundUrl: sanitizeOptionalMediaUrl(
        'heroBackgroundUrl' in rawHome,
        rawHome.heroBackgroundUrl,
        def.home.heroBackgroundUrl
      ),
      heroPosterUrl: sanitizeOptionalMediaUrl(
        'heroPosterUrl' in rawHome,
        rawHome.heroPosterUrl,
        ''
      ),
      heroSubtitle: String(rawHome.heroSubtitle ?? def.home.heroSubtitle).trim().slice(0, 500),
    },
    portfolioCategories: uniqueCategories,
    portfolioItems,
    healedGallery,
    about: {
      heroMediaType: rawAbout.heroMediaType === 'video' ? 'video' : 'image',
      heroBackgroundUrl: sanitizeOptionalMediaUrl(
        'heroBackgroundUrl' in rawAbout,
        rawAbout.heroBackgroundUrl,
        def.about.heroBackgroundUrl
      ),
      heroPosterUrl: sanitizeOptionalMediaUrl(
        'heroPosterUrl' in rawAbout,
        rawAbout.heroPosterUrl,
        ''
      ),
      artistImageUrl: sanitizeOptionalMediaUrl(
        'artistImageUrl' in rawAbout,
        rawAbout.artistImageUrl,
        def.about.artistImageUrl
      ),
      artistImageAlt: String(rawAbout.artistImageAlt ?? def.about.artistImageAlt)
        .trim()
        .slice(0, 180),
      artistTitle: String(rawAbout.artistTitle ?? def.about.artistTitle).trim().slice(0, 120),
      introSubtitle: String(rawAbout.introSubtitle ?? def.about.introSubtitle).trim().slice(0, 300),
      chapters,
      partnershipsDisclaimer: String(
        rawAbout.partnershipsDisclaimer ?? def.about.partnershipsDisclaimer
      )
        .trim()
        .slice(0, 800),
    },
    faqItems,
    ads: {
      enabled: Boolean(raw.ads?.enabled),
      clientId: String(raw.ads?.clientId ?? '').trim().slice(0, 60),
      homeSlotId: String(raw.ads?.homeSlotId ?? '').trim().slice(0, 60),
      aboutSlotId: String(raw.ads?.aboutSlotId ?? '').trim().slice(0, 60),
      aftercareSlotId: String(raw.ads?.aftercareSlotId ?? '').trim().slice(0, 60),
      healingSlotId: String(raw.ads?.healingSlotId ?? '').trim().slice(0, 60),
      faqSlotId: String(raw.ads?.faqSlotId ?? '').trim().slice(0, 60),
    },
    legalNotes: {
      privacyAdditionalNote: String(raw.legalNotes?.privacyAdditionalNote ?? '')
        .trim()
        .slice(0, 1500),
      termsAdditionalNote: String(raw.legalNotes?.termsAdditionalNote ?? '')
        .trim()
        .slice(0, 1500),
    },
    studioSettings: {
      bankName: String(rawSettings.bankName ?? def.studioSettings.bankName).trim().slice(0, 100),
      accountHolder: String(rawSettings.accountHolder ?? def.studioSettings.accountHolder)
        .trim()
        .slice(0, 120),
      accountNumber: String(rawSettings.accountNumber ?? def.studioSettings.accountNumber)
        .trim()
        .slice(0, 40),
      branchCode: String(rawSettings.branchCode ?? def.studioSettings.branchCode).trim().slice(0, 20),
      accountType: String(rawSettings.accountType ?? def.studioSettings.accountType)
        .trim()
        .slice(0, 60),
      depositPercent: safeDepositPct,
      adminNotificationEmail: String(
        rawSettings.adminNotificationEmail ?? def.studioSettings.adminNotificationEmail
      )
        .trim()
        .slice(0, 160),
      whatsappNumber: String(rawSettings.whatsappNumber ?? '')
        .replace(/[^\d]/g, '')
        .slice(0, 18),
      businessRegNumber: String(rawSettings.businessRegNumber ?? '').trim().slice(0, 60),
      consentFormUrl: rawConsentUrl && isSafeMediaUrl(rawConsentUrl) ? rawConsentUrl : '',
      consentFormName: String(rawSettings.consentFormName ?? '').trim().slice(0, 120),
      googleCalendarClientId: String(rawSettings.googleCalendarClientId ?? '').trim().slice(0, 200),
      googleSiteVerification: normalizeGoogleSiteVerification(rawSettings.googleSiteVerification),
    },
    scheduling: {
      slotTimes: safeSlotTimes,
      availableDays: safeDays,
      blackoutDates: safeBlackout,
      artists: safeArtists,
    },
  };
}

/** Merge persisted older v1 CMS blobs safely with v2 defaults. */
export function normalizeLoadedCms(stored: unknown): CmsContent {
  return sanitizeCmsContent(stored);
}

/**
 * Strips private banking details and internal admin email from public /api/cms
 * responses and SSR-embedded __rsi_cms_data__ snapshots.
 * Banking details are returned exclusively by authenticated booking endpoints
 * after a client accepts their quotation.
 */
export function redactPublicCms(cms: CmsContent): CmsContent {
  return {
    ...cms,
    studioSettings: {
      ...cms.studioSettings,
      bankName: '',
      accountHolder: '',
      accountNumber: '',
      branchCode: '',
      accountType: '',
      adminNotificationEmail: '',
    },
  };
}
