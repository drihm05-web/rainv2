import { BUSINESS_CONFIG } from '../src/config/business.ts';
import type { CmsContent } from '../src/types/cms.ts';
import type { GoogleBusinessProfileData } from '../src/types/studio.ts';

interface RouteMeta {
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
  heading: string;
  bodyHtml: string;
  faqJsonLd?: boolean;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeAssetSrc(url: string | undefined | null): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  return /^https?:\/\//i.test(trimmed);
}

function buildNavHtml(): string {
  return `
    <header class="rsi-ssr-header">
      <div class="rsi-ssr-header-in">
        <a href="/" class="rsi-ssr-brand">
          <picture>
            <source srcset="/assets/rainsmiles-logo-44.webp 1x, /assets/rainsmiles-logo-88.webp 2x" type="image/webp" />
            <img src="/assets/rainsmiles-logo-88.png" alt="${escapeHtml(BUSINESS_CONFIG.brandName)} logo" width="44" height="44" />
          </picture>
          <span>${escapeHtml(BUSINESS_CONFIG.brandName)}</span>
        </a>
        <nav aria-label="Primary Navigation" class="rsi-ssr-nav">
          <a href="/about">About</a>
          <a href="/aftercare">Aftercare</a>
          <a href="/healing-timeline">Healing</a>
          <a href="/faq">FAQ</a>
          <a href="/admin">Admin</a>
        </nav>
        <a href="/track" class="rsi-ssr-cta-stub">Book Session</a>
      </div>
    </header>
  `;
}

function buildFooterHtml(): string {
  return `
    <footer class="rsi-ssr-footer">
      <div class="rsi-ssr-footer-in">
        <p>${escapeHtml(BUSINESS_CONFIG.legalName)} · ${escapeHtml(BUSINESS_CONFIG.address.full)}</p>
        <p>${escapeHtml(BUSINESS_CONFIG.closingMotif)}</p>
        <nav aria-label="Footer Navigation">
          <a href="/about">About</a>
          <a href="/aftercare">Aftercare</a>
          <a href="/healing-timeline">Healing Timeline</a>
          <a href="/faq">FAQ</a>
          <a href="/privacy-policy">Privacy Policy</a>
          <a href="/terms">Terms</a>
        </nav>
      </div>
    </footer>
  `;
}

export function getRouteMeta(pathname: string, cms?: CmsContent | null): RouteMeta {
  const cleanPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');

  switch (cleanPath) {
    case '/': {
      const heroImageRaw =
        cms?.home?.heroMediaType === 'video'
          ? cms?.home?.heroPosterUrl
          : cms?.home?.heroBackgroundUrl;
      const heroBgHtml = isSafeAssetSrc(heroImageRaw)
        ? `<img src="${escapeHtml(heroImageRaw.trim())}" alt="RainSmiles tattooing a custom piece inside the private studio in Midrand" width="1600" height="900" loading="eager" decoding="async" referrerpolicy="no-referrer" class="rsi-ssr-hero-bg" />`
        : '';
      const heroSubtitle =
        cms?.home?.heroSubtitle ||
        `Private custom tattoo studio at ${BUSINESS_CONFIG.address.full} specializing in story-driven tattoos, custom designs, and emotional storytelling through ink.`;

      return {
        title: 'RainSmiles Ink (Pty) Ltd | Custom Tattoo Studio, Midrand',
        description:
          'Story-driven custom tattoos in Riversands, Midrand, Johannesburg. Smiles Forged in Pain — private sessions with manual EFT booking verification.',
        robots: 'index, follow',
        canonicalPath: '/',
        heading: 'RainSmiles Ink',
        bodyHtml: `
          <section class="rsi-ssr-hero">
            ${heroBgHtml}
            <div class="rsi-ssr-hero-scrim" aria-hidden="true"></div>
            <div class="rsi-ssr-hero-in">
              <div class="rsi-ssr-hero-copy">
                <picture>
                  <source srcset="/assets/rainsmiles-flower-icon-272.webp 1x, /assets/rainsmiles-flower-icon-544.webp 2x" type="image/webp" />
                  <img src="/assets/rainsmiles-flower-icon.png" alt="${escapeHtml(BUSINESS_CONFIG.brandName)} emblem" width="544" height="393" class="rsi-ssr-emblem" />
                </picture>
                <h1 class="rsi-ssr-h1">${escapeHtml(BUSINESS_CONFIG.brandName)}</h1>
                <div class="rsi-ssr-tagline">
                  <span class="rsi-ssr-rule" aria-hidden="true"></span>
                  <p>${escapeHtml(BUSINESS_CONFIG.primaryTagline)}</p>
                  <span class="rsi-ssr-rule" aria-hidden="true"></span>
                </div>
                <p class="rsi-ssr-lead">${escapeHtml(heroSubtitle)}</p>
                <div class="rsi-ssr-actions">
                  <a href="/track" class="rsi-ssr-btn-primary">Request a Quote &amp; Book</a>
                  <a href="/about" class="rsi-ssr-btn-ghost">Our Story</a>
                </div>
              </div>
            </div>
          </section>
          <article class="rsi-ssr-section">
            <h2>Specialties</h2>
            <ul class="rsi-ssr-grid">${BUSINESS_CONFIG.specialties.map((s) => `<li class="rsi-ssr-card"><h3>${escapeHtml(s)}</h3></li>`).join('')}</ul>
            <h2>Selected Works</h2>
            <ul class="rsi-ssr-grid">${BUSINESS_CONFIG.portfolioItems.map((p) => `<li class="rsi-ssr-card"><h3>${escapeHtml(p.title)}</h3><p>${escapeHtml(p.story)}</p></li>`).join('')}</ul>
            <h2>Certifications &amp; Hygiene</h2>
            <ul class="rsi-ssr-grid">${BUSINESS_CONFIG.certifications.map((c) => `<li class="rsi-ssr-card"><p><strong>${escapeHtml(c.title)}:</strong> ${escapeHtml(c.summary)}</p></li>`).join('')}</ul>
          </article>
        `,
      };
    }

    case '/about':
      return {
        title: 'About RainSmiles Ink | Artist Story, Values & Partnerships',
        description:
          'Discover the story behind RainSmiles Ink (Pty) Ltd: Cape Town roots, honoring Mila Brown, celebrating Netha Ncumolethu Kema, hygiene certifications, and brand partnerships.',
        robots: 'index, follow',
        canonicalPath: '/about',
        heading: 'About RainSmiles Ink',
        bodyHtml: `
          <article>
            <h1>About RainSmiles Ink</h1>
            <h2>1. The Story Behind RainSmiles Ink</h2>
            <p>Rooted in Cape Town and shaped by loss and love, RainSmiles Ink carries forward the memory of close friend Mila Brown and celebrates son Netha Ncumolethu Kema (born 2024 — Netha meaning Rain, Ncumolethu meaning Our Smile). Moving to Johannesburg from Tembisa to Bryanston and now Riversands, Midrand, the studio grew alongside unwavering support from Esethu Caroline Qwabe.</p>
            <h2>2. Discovering Tattoo Art</h2>
            <p>Starting out with the Ambition Rotary Pen (PACO) and disciplined self-taught practice, RainSmiles earned the first R10,000 milestone through a dancer’s word-of-mouth referrals.</p>
            <h2>3. Building RainSmiles Ink and Certifications</h2>
            <p>Operating as ${escapeHtml(BUSINESS_CONFIG.legalName)}, the studio upholds Bloodborne Pathogens Certification, First Aid Training, single-use needle cartridges, and professional hygiene standards.</p>
            <h2>4. The Vision and Brand Values</h2>
            <p>Guided by Resilience, Authenticity, Growth, and Community, the long-term vision is a multi-disciplinary creative studio encompassing tattooing, painting, digital art, fashion, music, and creative storytelling — honoring Mila Brown’s dream.</p>
            <h2>5. Partnership and Sponsorship Opportunities (Actively Seeking Partnerships)</h2>
            <p>RainSmiles Ink is actively seeking partnerships for product sponsorships, equipment partnerships, ambassadorship, social promotion, events, and tattoo conventions with Red Bull, Dynamic Color Co., Ambition Tattoo Machines, Body Graphics Supply, Ozer Tattoo Cartridges, and Arrow Tattoo Cartridges.</p>
          </article>
        `,
      };

    case '/aftercare':
      return {
        title: 'Tattoo Aftercare Guide | RainSmiles Ink Midrand',
        description:
          'Day-by-day tattoo aftercare instructions from RainSmiles Ink in Midrand, covering cleansing, breathable hydration, sun protection, and when to seek medical escalation.',
        robots: 'index, follow',
        canonicalPath: '/aftercare',
        heading: 'Tattoo Aftercare Guide',
        bodyHtml: `
          <article>
            <h1>Tattoo Aftercare Guide</h1>
            <p>Proper aftercare protects crisp fine-line detail and supports calm, even healing.</p>
            <h2>First 24 Hours</h2>
            <p>Leave your studio protective wrap in place as directed. Wash gently with lukewarm water and mild fragrance-free soap, then pat dry with clean disposable paper towel.</p>
            <h2>Days 2 to 14</h2>
            <p>Clean twice daily and apply a thin breathable layer of recommended fragrance-free moisturizer. Avoid scratching, picking flakes, swimming, saunas, and direct sun exposure.</p>
            <h2>Long-Term Care</h2>
            <p>Once fully closed, apply broad-spectrum SPF 30+ before sun exposure to keep black and grey pigment crisp for years.</p>
          </article>
        `,
      };

    case '/healing-timeline':
      return {
        title: 'Tattoo Healing Timeline | Days 1 to 30+ Recovery',
        description:
          'Stage-by-stage tattoo healing timeline guide explaining initial closure, peeling and regeneration, itching relief, and settled ink clarity from day 1 through week 4+.',
        robots: 'index, follow',
        canonicalPath: '/healing-timeline',
        heading: 'Tattoo Healing Timeline',
        bodyHtml: `
          <article>
            <h1>Tattoo Healing Timeline</h1>
            <h2>Days 1–3: Initial Closure</h2>
            <p>Mild warmth, slight redness, and light plasma weeping are normal early responses as skin begins sealing.</p>
            <h2>Days 4–14: Peeling &amp; Regeneration</h2>
            <p>Thin dry flakes shed naturally. Keep the area lightly hydrated and resist picking or rubbing.</p>
            <h2>Days 15–30+: Settling &amp; Clarity</h2>
            <p>Surface skin closes and matte sheen settles into clear, true ink tone beneath the epidermis.</p>
            <h2>When to Seek Medical Advice</h2>
            <p>General studio care guide only — not medical advice. Consult a qualified healthcare professional promptly for spreading redness, worsening swelling, fever, foul odor, or unusual discharge.</p>
          </article>
        `,
      };

    case '/faq':
      return {
        title: 'Frequently Asked Questions | RainSmiles Ink',
        description:
          'Get clear answers on manual EFT bookings, 50% quote-based deposit rules, studio hygiene, tattoo healing timelines, 72-hour rescheduling, and our 18+ age policy.',
        robots: 'index, follow',
        canonicalPath: '/faq',
        heading: 'Frequently Asked Questions',
        faqJsonLd: true,
        bodyHtml: `
          <article>
            <h1>Frequently Asked Questions</h1>
            ${BUSINESS_CONFIG.faqItems
              .map(
                (f) => `<h2>${escapeHtml(f.question)}</h2><p>${escapeHtml(f.answer)}</p>`
              )
              .join('')}
          </article>
        `,
      };

    case '/privacy-policy':
      return {
        title: 'Privacy Policy & POPIA Notice | RainSmiles Ink (Pty) Ltd',
        description:
          'POPIA privacy disclosures for RainSmiles Ink (Pty) Ltd covering cookie categories, Google AdSense advertising policies, data retention periods, and Information Officer contact details.',
        robots: 'index, follow',
        canonicalPath: '/privacy-policy',
        heading: 'Privacy Policy & POPIA Notice',
        bodyHtml: `
          <article>
            <h1>Privacy Policy &amp; POPIA Notice</h1>
            <p>Responsible party: ${escapeHtml(BUSINESS_CONFIG.legalName)}, ${escapeHtml(BUSINESS_CONFIG.address.full)}. Information Officer: ${escapeHtml(BUSINESS_CONFIG.contact.privacyEmail)}.</p>
            <h2>Google &amp; Third-Party Advertising Cookies</h2>
            <p>Third-party vendors, including Google, use cookies to serve ads based on a user’s prior visits to this website or other websites. Users may opt out of personalized advertising by visiting Google Ads Settings.</p>
            <h2>Retention, Processors &amp; Security</h2>
            <p>Booking records and proof-of-payment uploads are stored privately with restricted admin access, served only via short-lived signed URLs, and retained strictly for reconciliation and legal accounting requirements.</p>
          </article>
        `,
      };

    case '/terms':
      return {
        title: 'Terms & Conditions | RainSmiles Ink (Pty) Ltd',
        description:
          'RainSmiles Ink (Pty) Ltd Terms & Conditions covering custom tattoo booking terms, 50% EFT deposits, client health readiness, 18+ ID verification, and studio liability.',
        robots: 'index, follow',
        canonicalPath: '/terms',
        heading: 'Terms & Conditions',
        bodyHtml: `
          <article>
            <h1>Terms &amp; Conditions</h1>
            <p>All sessions at ${escapeHtml(BUSINESS_CONFIG.legalName)} are strictly by appointment for clients aged ${BUSINESS_CONFIG.bookingPolicy.minimumAge} and older with valid identification.</p>
            <p>${escapeHtml(BUSINESS_CONFIG.bookingPolicy.depositRule)}</p>
            <p>Rescheduling requires at least ${BUSINESS_CONFIG.bookingPolicy.rescheduleNoticeHours} hours notice.</p>
          </article>
        `,
      };

    case '/track':
      return {
        title: 'Track Your Booking & Quote | RainSmiles Ink',
        description:
          'Track your RainSmiles Ink tattoo quotation, accept or decline, upload your 50% manual EFT proof of payment, and view next steps using your Tattoo-XXXXXX reference.',
        robots: 'index, follow',
        canonicalPath: '/track',
        heading: 'Track Your Booking & Quote',
        bodyHtml: `<main><h1>Track Your Booking &amp; Quote</h1><p>Enter your Tattoo-XXXXXX reference number to review your quotation, accept your quote, or upload proof of payment for your 50% manual EFT deposit.</p></main>`,
      };

    case '/account':
      return {
        title: 'Client Account | RainSmiles Ink',
        description:
          'View your RainSmiles Ink tattoo quote requests, accept or decline quotations, upload EFT payments, and review disclosure forms.',
        robots: 'noindex, nofollow',
        canonicalPath: '/account',
        heading: 'Client Account',
        bodyHtml: `<main><h1>Client Account</h1><p>Sign in or create an account to track your Tattoo-XXXXXX references, quotations, payments, and disclosure forms.</p></main>`,
      };

    case '/admin':
    case '/admin/login':
      return {
        title: 'Studio Admin Portal | RainSmiles Ink',
        description: 'Protected studio workspace for quotations, deposit verification, and booking management.',
        robots: 'noindex, nofollow',
        canonicalPath: cleanPath,
        heading: 'Studio Admin Portal',
        bodyHtml: `<main><h1>Studio Admin Portal</h1><p>Authentication required to access studio bookings and verification records.</p></main>`,
      };

    default:
      return {
        title: 'Page Not Found | RainSmiles Ink',
        description: 'The requested page could not be found on RainSmiles Ink.',
        robots: 'noindex, follow',
        canonicalPath: '/',
        heading: 'Page Not Found',
        bodyHtml: `<main><h1>Page Not Found</h1><p>Return to <a href="/">RainSmiles Ink home</a>.</p></main>`,
      };
  }
}

export function buildJsonLd(
  meta: RouteMeta,
  baseUrl: string,
  profile: GoogleBusinessProfileData | null,
  cms?: CmsContent | null
): string {
  const localBusiness: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'TattooParlor',
    name: BUSINESS_CONFIG.legalName,
    alternateName: BUSINESS_CONFIG.brandName,
    url: baseUrl,
    slogan: BUSINESS_CONFIG.primaryTagline,
    description:
      'Private custom tattoo studio specializing in story-driven tattoos, custom designs, and emotional storytelling through ink in Riversands, Midrand, Johannesburg.',
    address: {
      '@type': 'PostalAddress',
      streetAddress: BUSINESS_CONFIG.address.street,
      addressLocality: `${BUSINESS_CONFIG.address.locality}, ${BUSINESS_CONFIG.address.city}`,
      addressRegion: BUSINESS_CONFIG.address.province,
      postalCode: BUSINESS_CONFIG.address.postalCode,
      addressCountry: BUSINESS_CONFIG.address.countryCode,
    },
    areaServed: 'Johannesburg, Gauteng, South Africa',
    sameAs: BUSINESS_CONFIG.platforms.map((p) => p.url),
  };

  if (profile?.nationalPhoneNumber) {
    localBusiness.telephone = profile.nationalPhoneNumber;
  }
  if (profile?.googleMapsUri) {
    localBusiness.hasMap = profile.googleMapsUri;
  }
  // Honest AggregateRating rule: ONLY emit when verified live data exists
  if (
    profile &&
    profile.source !== 'static_config' &&
    typeof profile.rating === 'number' &&
    typeof profile.userRatingCount === 'number' &&
    profile.userRatingCount > 0
  ) {
    localBusiness.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: profile.rating,
      reviewCount: profile.userRatingCount,
    };
  }

  const scripts = [
    `<script type="application/ld+json">${JSON.stringify(localBusiness)}</script>`,
  ];

  if (meta.faqJsonLd) {
    const liveFaq = cms?.faqItems && cms.faqItems.length > 0 ? cms.faqItems : BUSINESS_CONFIG.faqItems;
    const faqSchema = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: liveFaq.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
      })),
    };
    scripts.push(`<script type="application/ld+json">${JSON.stringify(faqSchema)}</script>`);
  }

  return scripts.join('\n    ');
}

function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function injectSsrHtml(
  template: string,
  pathname: string,
  baseUrl: string,
  profile: GoogleBusinessProfileData | null,
  cms?: CmsContent | null
): string {
  const meta = getRouteMeta(pathname, cms);
  const canonicalUrl = `${baseUrl.replace(/\/+$/, '')}${meta.canonicalPath}`;
  const jsonLd = buildJsonLd(meta, baseUrl.replace(/\/+$/, ''), profile, cms);
  const isHome = meta.canonicalPath === '/';
  const mainInner = isHome
    ? meta.bodyHtml
    : `<div class="rsi-ssr-section">${meta.bodyHtml}</div>`;
  const bodyContent = `<div class="rsi-ssr">${buildNavHtml()}<main class="rsi-ssr-main">${mainInner}</main>${buildFooterHtml()}</div>`;
  const cmsScriptTag =
    cms && typeof cms === 'object'
      ? `<script id="__rsi_cms_data__" type="application/json">${serializeJsonForScript(cms)}</script>`
      : '';

  return template
    .replace(
      /<!--SSR_TITLE-->[\s\S]*?<!--\/SSR_TITLE-->/,
      () => escapeHtml(meta.title)
    )
    .replace(
      /<!--SSR_DESC-->[\s\S]*?<!--\/SSR_DESC-->/,
      () => escapeHtml(meta.description)
    )
    .replace(
      /<!--SSR_ROBOTS-->[\s\S]*?<!--\/SSR_ROBOTS-->/,
      () => escapeHtml(meta.robots)
    )
    .replace(
      /<!--SSR_CANONICAL-->[\s\S]*?<!--\/SSR_CANONICAL-->/,
      () => escapeHtml(canonicalUrl)
    )
    .replace(
      /<!--SSR_OG_TITLE-->[\s\S]*?<!--\/SSR_OG_TITLE-->/,
      () => escapeHtml(meta.title)
    )
    .replace(
      /<!--SSR_OG_DESC-->[\s\S]*?<!--\/SSR_OG_DESC-->/,
      () => escapeHtml(meta.description)
    )
    .replace(
      /<!--SSR_OG_URL-->[\s\S]*?<!--\/SSR_OG_URL-->/,
      () => escapeHtml(canonicalUrl)
    )
    .replace(
      /<!--SSR_TW_TITLE-->[\s\S]*?<!--\/SSR_TW_TITLE-->/,
      () => escapeHtml(meta.title)
    )
    .replace(
      /<!--SSR_TW_DESC-->[\s\S]*?<!--\/SSR_TW_DESC-->/,
      () => escapeHtml(meta.description)
    )
    .replace(
      /<!--SSR_JSONLD-->[\s\S]*?<!--\/SSR_JSONLD-->/,
      () => jsonLd
    )
    .replace(
      /<!--SSR_BODY-->[\s\S]*?<!--\/SSR_BODY-->/,
      () => bodyContent
    )
    .replace(
      /<!--SSR_CMS_SCRIPT-->[\s\S]*?<!--\/SSR_CMS_SCRIPT-->/,
      () => cmsScriptTag
    );
}

export function buildRobotsTxt(baseUrl: string): string {
  const origin = baseUrl.replace(/\/+$/, '');
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/login',
    'Disallow: /api/',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

export function buildSitemapXml(baseUrl: string): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const now = new Date().toISOString().split('T')[0];
  const paths = [
    { path: '/', priority: '1.0', changefreq: 'weekly' },
    { path: '/about', priority: '0.9', changefreq: 'monthly' },
    { path: '/aftercare', priority: '0.8', changefreq: 'monthly' },
    { path: '/healing-timeline', priority: '0.8', changefreq: 'monthly' },
    { path: '/faq', priority: '0.7', changefreq: 'monthly' },
    { path: '/track', priority: '0.6', changefreq: 'monthly' },
    { path: '/privacy-policy', priority: '0.3', changefreq: 'yearly' },
    { path: '/terms', priority: '0.3', changefreq: 'yearly' },
  ];

  const urls = paths
    .map(
      (p) => `  <url>
    <loc>${escapeHtml(`${origin}${p.path}`)}</loc>
    <lastmod>${now}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}
