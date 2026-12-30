import { BUSINESS_CONFIG, STUDIO_ASSETS } from './business.ts';
import type { CmsContent } from '../types/cms.ts';

export const DEFAULT_CMS_CONTENT: CmsContent = {
  version: 2,
  updatedAt: new Date('2026-12-20T00:00:00.000Z').toISOString(),
  home: {
    heroMediaType: 'image',
    heroBackgroundUrl: STUDIO_ASSETS.heroSession,
    heroSubtitle:
      'Midrand, Johannesburg · Private Custom Tattoo Studio. Submit your reference for a custom quotation — a 50% manual EFT deposit secures your slot once quoted and accepted.',
  },
  portfolioCategories: ['Main', 'Florals', 'Geometry', 'Blackwork'],
  portfolioItems: BUSINESS_CONFIG.portfolioItems.map((item) => ({
    id: item.id,
    title: item.title,
    category:
      item.id === 'fineline-florals'
        ? 'Florals'
        : item.id === 'mandala-geometry' || item.id === 'geometric-abstract'
        ? 'Geometry'
        : item.id === 'ornamental-backwork'
        ? 'Blackwork'
        : 'Main',
    styleLabel: item.style,
    artist: item.artist,
    placement: item.placement,
    story: item.story,
    imageUrl: item.image,
    alt: item.alt,
  })),
  healedGallery: [
    {
      id: 'healed-floral-sleeve',
      title: 'Healed Botanical Sleeve',
      caption: 'Fine-line floral linework photographed after full surface settling.',
      timeframe: 'Healed 6 weeks',
      imageUrl: STUDIO_ASSETS.finelineFlorals,
      alt: 'Healed fine-line botanical floral tattoo on upper arm',
    },
    {
      id: 'healed-mandala',
      title: 'Healed Dotwork Mandala',
      caption: 'Stippled radial shading keeping soft contrast across the forearm.',
      timeframe: 'Healed 4 weeks',
      imageUrl: STUDIO_ASSETS.mandalaGeometry,
      alt: 'Healed dotwork mandala tattoo on forearm',
    },
  ],
  about: {
    heroMediaType: 'image',
    heroBackgroundUrl: STUDIO_ASSETS.heroSession,
    artistImageUrl: STUDIO_ASSETS.heroSession,
    artistImageAlt: 'RainSmiles, founder and lead tattoo artist at RainSmiles Ink in Midrand',
    artistTitle: 'Founder & Multifunctional Custom Tattoo Artist',
    introSubtitle: 'Story-driven custom artistry from Cape Town roots to Riversands, Midrand.',
    chapters: [
      {
        id: 'story',
        heading: '1. The Story Behind RainSmiles Ink',
        paragraphs: [
          'RainSmiles Ink began not as a business plan, but as a way to carry grief, memory, and gratitude forward with honesty. Born from Cape Town roots and marked by the loss of close friend Mila Brown, the studio’s name carries a quiet promise that light still finds a path after heavy seasons.',
          'That meaning deepened in 2024 with the birth of RainSmiles’ son, Netha Ncumolethu Kema — Netha meaning Rain, and Netha Ncumolethu uniting Rain and Our Smile (Ncumolethu). Every line pulled inside the studio echoes that personal legacy: remembering what was lost while creating something enduring for the next generation.',
          'Relocating from Cape Town to Johannesburg — building footing from Tembisa to Bryanston and now welcoming private clients at 22 Century Boulevard, Riversands, Midrand, 2191 — required persistence and unwavering support from Esethu Caroline Qwabe, whose belief helped turn quiet practice into a dedicated studio home.',
        ],
      },
      {
        id: 'craft',
        heading: '2. Discovering Tattoo Art',
        paragraphs: [
          'The craft started with a single Ambition Rotary Pen (PACO) and disciplined, self-taught hours focused on skin tension, depth control, fine-line balance, and respectful client communication. Rather than locking into one rigid label, RainSmiles works as a multifunctional custom artist adapting each design directly to the client’s references and story.',
          'That early consistency led to the studio’s first R10,000 milestone — earned entirely through word-of-mouth referrals sparked by a dancer who trusted RainSmiles with her custom piece and shared her experience with peers.',
        ],
      },
      {
        id: 'vision',
        heading: '4. The Vision and Brand Values',
        paragraphs: [
          'Looking forward, RainSmiles Ink is growing into a multi-disciplinary creative studio honoring Mila Brown’s dream — uniting tattooing alongside painting, digital art, fashion, music, and creative storytelling under one roof in Johannesburg.',
        ],
      },
    ],
    partnershipsDisclaimer:
      'The organizations listed below are not current sponsors or endorsements. RainSmiles Ink (Pty) Ltd is actively seeking partnerships for product sponsorships, equipment partnerships, ambassadorship, social promotion, events, and tattoo conventions across South Africa and internationally.',
  },
  faqItems: BUSINESS_CONFIG.faqItems.map((item, idx) => ({
    id: `faq-${idx + 1}`,
    category: item.category,
    question: item.question,
    answer: item.answer,
  })),
  ads: {
    enabled: false,
    clientId: '',
    homeSlotId: '',
    aboutSlotId: '',
    aftercareSlotId: '',
    healingSlotId: '',
    faqSlotId: '',
  },
  legalNotes: {
    privacyAdditionalNote: '',
    termsAdditionalNote: '',
  },
  studioSettings: {
    bankName: BUSINESS_CONFIG.eftDetails.bankName,
    accountHolder: BUSINESS_CONFIG.eftDetails.accountHolder,
    accountNumber: BUSINESS_CONFIG.eftDetails.accountNumber,
    branchCode: BUSINESS_CONFIG.eftDetails.branchCode,
    accountType: BUSINESS_CONFIG.eftDetails.accountType,
    depositPercent: BUSINESS_CONFIG.bookingPolicy.depositPercent,
    adminNotificationEmail: BUSINESS_CONFIG.contact.email,
    whatsappNumber: '',
    businessRegNumber: '',
    consentFormUrl: '',
    consentFormName: '',
    googleCalendarClientId: '',
    googleSiteVerification: '',
  },
  scheduling: {
    slotTimes: [...BUSINESS_CONFIG.slotSchedule],
    availableDays: [1, 2, 3, 4, 5, 6], // Mon-Sat
    blackoutDates: [],
    artists: BUSINESS_CONFIG.artists.map((a) => ({ ...a })),
  },
};
