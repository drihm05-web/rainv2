import { BUSINESS_CONFIG, STUDIO_ASSETS, resolveFastImageSrc } from '../src/config/business.ts';
import type { CmsContent } from '../src/types/cms.ts';
import type { GoogleBusinessProfileData } from '../src/types/studio.ts';
import { redactPublicCms } from './cmsSanitize.ts';

interface RouteMeta {
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
  heading: string;
  bodyHtml: string;
  faqJsonLd?: boolean;
  isNotFound?: boolean;
}

const STUDIO_PUBLISHED_ISO = '2025-01-15T00:00:00.000Z';
const STUDIO_DEFAULT_MODIFIED_ISO = '2026-12-21T00:00:00.000Z';

function getModifiedIso(cms?: CmsContent | null): string {
  const raw = cms?.updatedAt;
  if (raw) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return STUDIO_DEFAULT_MODIFIED_ISO;
}

export function getSecurityHeaders(opts?: {
  hostHeader?: string | null;
  forwardedHostHeader?: string | null;
}): Record<string, string> {
  const rawHost = (opts?.forwardedHostHeader || opts?.hostHeader || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  const hostname = rawHost.split(':')[0] || rawHost;
  const isLocalOrAiStudioPreview =
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.run.app') ||
    hostname.endsWith('.local');

  const cspValue =
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com https://pagead2.googlesyndication.com https://googlesyndication.com https://www.googletagservices.com https://www.google-analytics.com https://adservice.google.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.googlesyndication.com https://*.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self' https://*.supabase.co https://cloudflareinsights.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.google-analytics.com https://*.google.com https://adservice.google.com; frame-src 'self' https://maps.google.com https://www.google.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.googlesyndication.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };

  if (isLocalOrAiStudioPreview) {
    headers['Content-Security-Policy'] =
      "frame-ancestors 'self' https://aistudio.google.com https://*.googleusercontent.com";
  } else {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
    headers['X-Frame-Options'] = 'SAMEORIGIN';
    headers['Content-Security-Policy-Report-Only'] = cspValue;
  }

  return headers;
}

export interface CanonicalOriginContext {
  rawUrl: string;
  hostHeader?: string | null;
  forwardedHostHeader?: string | null;
  forwardedProtoHeader?: string | null;
  configuredAppUrl?: string | null;
}

export interface CanonicalRedirectOptions extends CanonicalOriginContext {
  method?: string;
}

function getPreferredCanonicalTarget(configuredAppUrl?: string | null): URL {
  const fallback = new URL(BUSINESS_CONFIG.canonicalUrl);
  const apex = BUSINESS_CONFIG.domain.toLowerCase();
  const www = `www.${apex}`;
  if (configuredAppUrl && /^https?:\/\//i.test(configuredAppUrl.trim())) {
    try {
      const configured = new URL(configuredAppUrl.trim());
      const h = configured.hostname.toLowerCase();
      if (h === apex || h === www) {
        return new URL(`https://${configured.host}`);
      }
    } catch {
      // ignore invalid APP_URL and fall back to BUSINESS_CONFIG.canonicalUrl
    }
  }
  return fallback;
}

function extractIncomingHostAndProto(ctx: CanonicalOriginContext, fallbackUrl: URL) {
  const rawHost = (
    ctx.forwardedHostHeader ||
    ctx.hostHeader ||
    fallbackUrl.host ||
    ''
  )
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  const hostname = rawHost.split(':')[0] || rawHost;
  const rawProto = (
    ctx.forwardedProtoHeader ||
    fallbackUrl.protocol.replace(/:$/, '') ||
    'https'
  )
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
  return { rawHost, hostname, proto };
}

export function resolveCanonicalBaseUrl(ctx: CanonicalOriginContext): string {
  const configured = ctx.configuredAppUrl?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  let parsed: URL;
  try {
    parsed = new URL(ctx.rawUrl);
  } catch {
    return BUSINESS_CONFIG.canonicalUrl;
  }
  const { rawHost, hostname, proto } = extractIncomingHostAndProto(ctx, parsed);
  const apex = BUSINESS_CONFIG.domain.toLowerCase();
  const www = `www.${apex}`;
  if (hostname === apex || hostname === www) {
    return getPreferredCanonicalTarget(configured).origin;
  }
  if (!rawHost) return BUSINESS_CONFIG.canonicalUrl;
  return `${proto}://${rawHost}`;
}

/**
 * Enforces single-canonical-origin 301 redirects across Node & Cloudflare Edge:
 * - Unifies www <-> non-www subdomain onto BUSINESS_CONFIG.canonicalUrl (default non-www)
 * - Upgrades http:// -> https:// on production domain
 * - Normalizes /index.html -> /, /styles -> /#portfolio, and trailing slashes (/about/ -> /about)
 * Leaves localhost, *.run.app, *.pages.dev, and *.workers.dev previews undisturbed across hosts.
 */
export function getCanonicalRedirect(opts: CanonicalRedirectOptions): {
  location: string;
  status: 301 | 308;
} | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(opts.rawUrl);
  } catch {
    return null;
  }

  const method = (opts.method || 'GET').toUpperCase();
  const isSafeRead = method === 'GET' || method === 'HEAD';
  const { rawHost, hostname, proto } = extractIncomingHostAndProto(opts, parsedUrl);
  if (!rawHost) return null;

  const apex = BUSINESS_CONFIG.domain.toLowerCase();
  const www = `www.${apex}`;
  const isProdDomain = hostname === apex || hostname === www;
  const canonicalTarget = getPreferredCanonicalTarget(opts.configuredAppUrl);

  const originalPath = parsedUrl.pathname || '/';
  let targetPath = originalPath;

  if (isSafeRead && /^\/index\.html?$/i.test(originalPath)) {
    targetPath = '/';
  } else if (
    isSafeRead &&
    originalPath.length > 1 &&
    originalPath.endsWith('/') &&
    !originalPath.startsWith('/api/')
  ) {
    targetPath = originalPath.replace(/\/+$/, '') || '/';
  }

  const search = targetPath === '/#portfolio' ? '' : parsedUrl.search;

  if (isProdDomain) {
    const hostMismatch =
      hostname !== canonicalTarget.hostname.toLowerCase() ||
      rawHost !== canonicalTarget.host.toLowerCase();
    const protoMismatch = proto !== 'https';
    const pathChanged = targetPath !== originalPath;

    if (hostMismatch || protoMismatch || pathChanged) {
      return {
        location: `${canonicalTarget.origin}${targetPath}${search}`,
        status: isSafeRead ? 301 : 308,
      };
    }
    return null;
  }

  // On dev/preview domains (localhost, *.run.app, *.pages.dev), only normalize path with 301
  if (isSafeRead && targetPath !== originalPath) {
    return {
      location: `${proto}://${rawHost}${targetPath}${search}`,
      status: 301,
    };
  }

  return null;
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
          <a href="/styles">Styles</a>
          <a href="/about">About</a>
          <a href="/aftercare">Aftercare</a>
          <a href="/healing-timeline">Healing</a>
          <a href="/faq">FAQ</a>
          <a href="/contact">Contact</a>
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
          <a href="/styles">Styles</a>
          <a href="/about">About</a>
          <a href="/contact">Contact</a>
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
          : cms?.home?.heroBackgroundUrl || STUDIO_ASSETS.heroSession;
      const heroImageResolved = resolveFastImageSrc(heroImageRaw);
      const safeHeroSrc =
        heroImageResolved && !heroImageResolved.startsWith('data:')
          ? heroImageResolved
          : STUDIO_ASSETS.heroSession;
      const isDefaultHero = safeHeroSrc === STUDIO_ASSETS.heroSession;
      const heroBgHtml = isSafeAssetSrc(safeHeroSrc)
        ? isDefaultHero
          ? `<picture><source srcset="${STUDIO_ASSETS.heroSessionMobile} 768w, ${STUDIO_ASSETS.heroSession} 1376w" sizes="100vw" type="image/webp" /><img src="${STUDIO_ASSETS.heroSession}" alt="RainSmiles tattooing a custom piece inside the private studio in Midrand" width="1376" height="768" loading="eager" decoding="async" fetchpriority="high" referrerpolicy="no-referrer" class="rsi-ssr-hero-bg" /></picture>`
          : `<img src="${escapeHtml(safeHeroSrc)}" alt="RainSmiles tattooing a custom piece inside the private studio in Midrand" width="1376" height="768" loading="eager" decoding="async" fetchpriority="high" referrerpolicy="no-referrer" class="rsi-ssr-hero-bg" />`
        : '';
      const heroSubtitle =
        cms?.home?.heroSubtitle ||
        `Private custom tattoo studio at ${BUSINESS_CONFIG.address.full} specializing in story-driven tattoos, custom designs, and emotional storytelling through ink.`;

      const ssrPortfolio =
        cms && Array.isArray(cms.portfolioItems) && cms.portfolioItems.length > 0
          ? pruneCmsForSsr(cms)?.portfolioItems || []
          : BUSINESS_CONFIG.portfolioItems.map((p, idx) => ({
              id: `default-${idx}`,
              title: p.title,
              category: 'Main',
              styleLabel: p.style,
              artist: BUSINESS_CONFIG.artistName,
              placement: p.placement,
              story: p.story,
              imageUrl: '',
              alt: `${p.title} — ${p.style} tattoo by RainSmiles Ink Midrand`,
            }));

      return {
        title: 'RainSmiles Ink (Pty) Ltd | Custom Tattoo Studio, Midrand',
        description:
          'Story-driven custom tattoos in Riversands, Midrand, Johannesburg. Smiles Forged in Pain — private sessions with manual EFT booking verification.',
        robots: 'index, follow',
        canonicalPath: '/',
        heading: 'RainSmiles Ink — Custom Tattoo Studio in Midrand',
        bodyHtml: `
          <section class="rsi-ssr-hero">
            ${heroBgHtml}
            <div class="rsi-ssr-hero-scrim" aria-hidden="true"></div>
            <div class="rsi-ssr-hero-in">
              <div class="rsi-ssr-hero-copy">
                <picture>
                  <source srcset="/assets/rainsmiles-flower-icon-272.webp 1x, /assets/rainsmiles-flower-icon-544.webp 2x" type="image/webp" />
                  <img src="/assets/rainsmiles-flower-icon.png" alt="${escapeHtml(BUSINESS_CONFIG.brandName)} emblem" width="310" height="224" class="rsi-ssr-emblem" />
                </picture>
                <h1 class="rsi-ssr-h1">${escapeHtml(BUSINESS_CONFIG.brandName)} — Custom Tattoo Studio in Midrand</h1>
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
            <ul class="rsi-ssr-grid">${ssrPortfolio
              .map((p) => {
                const safeImg = isSafeAssetSrc(p.imageUrl)
                  ? `<img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.alt || p.title)}" width="640" height="800" loading="lazy" decoding="async" />`
                  : '';
                const metaLine = [p.styleLabel || p.category, p.artist ? `Artist: ${p.artist}` : '', p.placement]
                  .filter(Boolean)
                  .join(' · ');
                return `<li class="rsi-ssr-card">${safeImg}<h3>${escapeHtml(p.title)}</h3>${metaLine ? `<p><small>${escapeHtml(metaLine)}</small></p>` : ''}${p.story ? `<p>${escapeHtml(p.story)}</p>` : ''}</li>`;
              })
              .join('')}</ul>
            <h2>Certifications &amp; Hygiene</h2>
            <ul class="rsi-ssr-grid">${BUSINESS_CONFIG.certifications.map((c) => `<li class="rsi-ssr-card"><p><strong>${escapeHtml(c.title)}:</strong> ${escapeHtml(c.summary)}</p></li>`).join('')}</ul>
          </article>
        `,
      };
    }

    case '/styles': {
      const stylesPortfolio =
        cms && Array.isArray(cms.portfolioItems) && cms.portfolioItems.length > 0
          ? pruneCmsForSsr(cms)?.portfolioItems || []
          : BUSINESS_CONFIG.portfolioItems.map((p, idx) => ({
              id: `default-${idx}`,
              title: p.title,
              category: 'Main',
              styleLabel: p.style,
              artist: BUSINESS_CONFIG.artistName,
              placement: p.placement,
              story: p.story,
              imageUrl: '',
              alt: `${p.title} — ${p.style} tattoo by RainSmiles Ink Midrand`,
            }));
      return {
        title: 'Tattoo Styles & Portfolio | RainSmiles Ink Midrand',
        description:
          'Explore custom tattoo styles and portfolio work in Midrand — story-driven designs, fine-line florals, mandala geometry, and ornamental blackwork.',
        robots: 'index, follow',
        canonicalPath: '/styles',
        heading: 'Tattoo Styles & Portfolio',
        bodyHtml: `
          <article>
            <h1>Tattoo Styles &amp; Portfolio</h1>
            <p>Custom tattoo disciplines crafted privately by ${escapeHtml(BUSINESS_CONFIG.artistName)} at ${escapeHtml(BUSINESS_CONFIG.legalName)} in Riversands, Midrand.</p>
            <h2>Signature Tattoo Styles</h2>
            <ul>${BUSINESS_CONFIG.tattooStyles
              .map(
                (s) =>
                  `<li><h3>${escapeHtml(s.name)}</h3><p>${escapeHtml(s.summary)} Best for: ${escapeHtml(s.bestFor)}.</p></li>`
              )
              .join('')}</ul>
            <h2>Selected Works by ${escapeHtml(BUSINESS_CONFIG.brandName)}</h2>
            <ul>${stylesPortfolio
              .map((p) => {
                const safeImg = isSafeAssetSrc(p.imageUrl)
                  ? `<img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.alt || p.title)}" width="640" height="800" loading="lazy" decoding="async" />`
                  : '';
                return `<li>${safeImg}<h3>${escapeHtml(p.title)}</h3><p>${escapeHtml(p.styleLabel || p.category)} · ${escapeHtml(p.placement)}${p.artist ? ` · Artist: ${escapeHtml(p.artist)}` : ''} — ${escapeHtml(p.story)}</p></li>`;
              })
              .join('')}</ul>
            <p>All portfolio work, custom designs, and brand assets belong to ${escapeHtml(BUSINESS_CONFIG.legalName)}. Where illustrative concept previews or mockups are shown, they are clearly labeled as concepts or mockups.</p>
            <p><a href="/contact">Contact the studio</a> to request a consultation or custom quote.</p>
          </article>
        `,
      };
    }

    case '/contact': {
      const waDigits = (cms?.studioSettings?.whatsappNumber || '').replace(/[^\d]/g, '');
      const contactPhoneLine =
        waDigits.length >= 8
          ? `+${waDigits} (WhatsApp &amp; direct studio line)`
          : 'Direct WhatsApp details are shared upon quote submission or email enquiry.';
      return {
        title: 'Contact RainSmiles Ink | Midrand Studio, Hours & Directions',
        description:
          'Contact RainSmiles Ink in Riversands, Midrand. View studio address, email, WhatsApp, opening hours, parking info, and appointment instructions.',
        robots: 'index, follow',
        canonicalPath: '/contact',
        heading: 'Contact RainSmiles Ink',
        bodyHtml: `
          <article>
            <h1>Contact ${escapeHtml(BUSINESS_CONFIG.brandName)}</h1>
            <p>Private custom tattoo studio in Midrand, Johannesburg — strictly by appointment.</p>
            <h2>Studio Address &amp; Parking</h2>
            <p>${escapeHtml(BUSINESS_CONFIG.address.full)}</p>
            <p>Situated in the calm Riversands / Fourways corridor of Midrand with convenient access from William Nicol Drive (R511) and safe on-site parking available for confirmed appointments.</p>
            <p><a href="${escapeHtml(BUSINESS_CONFIG.address.googleMapsSearchUrl)}">Open RainSmiles Ink on Google Maps</a></p>
            <h2>Email &amp; Phone / WhatsApp</h2>
            <p>Bookings &amp; Quotes: <a href="mailto:${escapeHtml(BUSINESS_CONFIG.contact.email)}">${escapeHtml(BUSINESS_CONFIG.contact.email)}</a></p>
            <p>Privacy &amp; POPIA Information Officer: <a href="mailto:${escapeHtml(BUSINESS_CONFIG.contact.privacyEmail)}">${escapeHtml(BUSINESS_CONFIG.contact.privacyEmail)}</a></p>
            <p>Phone / WhatsApp: ${contactPhoneLine}</p>
            <h2>Opening Hours</h2>
            <ul>${BUSINESS_CONFIG.hours.map((h) => `<li>${escapeHtml(h.day)}: ${escapeHtml(h.hours)}</li>`).join('')}</ul>
            <h2>Consultation &amp; Quote Turnaround</h2>
            <p>${escapeHtml(BUSINESS_CONFIG.bookingPolicy.depositRule)} Quote enquiries and EFT verifications are typically answered within 2–12 business hours during studio days. Clients must be ${BUSINESS_CONFIG.bookingPolicy.minimumAge}+ with valid photo ID.</p>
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
            <p>These brands are partnership targets and are not current sponsors, endorsers, or affiliates of RainSmiles Ink unless expressly stated.</p>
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
            <h2>When to Seek Medical Care</h2>
            <p>General studio care guide only — not medical advice. Following studio aftercare steps does not guarantee healing outcomes or prevent infection. Seek prompt medical care for spreading redness, worsening swelling, fever, severe pain, foul odour, unusual discharge, or allergic reactions.</p>
          </article>
        `,
      };

    case '/healing-timeline':
      return {
        title: 'Tattoo Healing Timeline | Days 1 to 30+ Recovery',
        description:
          'Real RainSmiles Ink session progression from thermal stencil print, stencil peel, and active needle pass to the second-skin wrapped finish, plus a complete Days 1–30+ recovery guide.',
        robots: 'index, follow',
        canonicalPath: '/healing-timeline',
        heading: 'Real Studio Session & Healing Timeline',
        bodyHtml: `
          <article>
            <h1>Real Studio Session &amp; Healing Timeline</h1>
            <p>Scrub through a real RainSmiles Ink session from thermal stencil print and carbon backing peel to the active needle pass and finished butterfly, lily, and Roman-numeral ship&apos;s wheel compass under protective second-skin film.</p>
            <h2>Days 1–3: Initial Closure</h2>
            <p>Mild warmth, slight redness, and light plasma weeping are normal early responses as skin begins sealing beneath protective film.</p>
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
          'POPIA privacy notice for RainSmiles Ink covering booking data, proof-of-payment security, cookies, future AdSense disclosures, and deletion requests.',
        robots: 'index, follow',
        canonicalPath: '/privacy-policy',
        heading: 'Privacy Policy & POPIA Notice',
        bodyHtml: `
          <article>
            <h1>Privacy Policy &amp; POPIA Notice</h1>
            <p>Responsible party: ${escapeHtml(BUSINESS_CONFIG.legalName)}, ${escapeHtml(BUSINESS_CONFIG.address.full)}. Information Officer: ${escapeHtml(BUSINESS_CONFIG.contact.privacyEmail)}.</p>
            <h2>Personal Data, Proof-of-Payment &amp; Communications</h2>
            <p>We collect names, contact details, booking forms, reference images, proof-of-payment uploads, and email or WhatsApp communications needed to quote, coordinate, and verify tattoo appointments. Private files are stored non-publicly and accessed only via short-lived signed URLs.</p>
            <h2>Cookies, Analytics &amp; Third-Party Services</h2>
            <p>Essential cookies secure sessions and bookings. Infrastructure relies on Cloudflare, Supabase, Resend, and Google Maps/Places subject to POPIA Section 72 safeguards.</p>
            <h2>Future Google AdSense Disclosure (Not Currently Active)</h2>
            <p>Google AdSense is NOT active on this website yet. No live AdSense ads or advertising cookies are currently enabled. When activated in the future after formal approval and user consent, third-party vendors including Google may use cookies to serve ads based on prior visits. Learn more at <a href="https://www.google.com/policies/privacy/partners/">How Google uses data when you use our partners&apos; sites or apps</a> and manage ad preferences via <a href="https://adssettings.google.com">Google Ads Settings</a>.</p>
            <h2>Retention, Deletion &amp; POPIA Rights</h2>
            <p>Financial verification records are retained up to five years for tax compliance; unconfirmed reference uploads are periodically purged. Request access, correction, or deletion via ${escapeHtml(BUSINESS_CONFIG.contact.privacyEmail)}.</p>
          </article>
        `,
      };

    case '/terms':
      return {
        title: 'Terms & Conditions | RainSmiles Ink (Pty) Ltd',
        description:
          'RainSmiles Ink terms covering 50% EFT deposits, 72-hour rescheduling, 18+ ID rules, health disclosures, photo consent, and appointment policies.',
        robots: 'index, follow',
        canonicalPath: '/terms',
        heading: 'Terms & Conditions',
        bodyHtml: `
          <article>
            <h1>Terms &amp; Conditions</h1>
            <p>All sessions at ${escapeHtml(BUSINESS_CONFIG.legalName)} are strictly by appointment for clients aged ${BUSINESS_CONFIG.bookingPolicy.minimumAge} and older with valid photo identification. No minors are tattooed, even with parental consent.</p>
            <p>${escapeHtml(BUSINESS_CONFIG.bookingPolicy.depositRule)}</p>
            <p>Rescheduling requires at least ${BUSINESS_CONFIG.bookingPolicy.rescheduleNoticeHours} hours notice for one deposit transfer. Late cancellations, no-shows, or arrivals more than 30 minutes late may forfeit the deposit.</p>
            <p>Portfolio photography is consent-based. Clients must complete a Health &amp; Consent Disclosure Form before tattooing. Aftercare information is educational only and does not guarantee healing outcomes or prevent infection.</p>
          </article>
        `,
      };

    case '/track':
      return {
        title: 'Track Your Booking & Quote | RainSmiles Ink',
        description:
          'Private client booking tracker to review your quotation, accept or decline, and upload proof of payment using your Tattoo-XXXXXX reference and matching booking email.',
        robots: 'noindex, nofollow',
        canonicalPath: '/track',
        heading: 'Track Your Booking & Quote',
        bodyHtml: `<main><h1>Track Your Booking &amp; Quote</h1><p>Private booking portal. Enter both your Tattoo-XXXXXX reference number and the email address used on your booking (or sign in to your Client Account) to view or manage your request.</p></main>`,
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
        bodyHtml: `<main><h1>Page Not Found</h1><p>The page you requested does not exist. Return to <a href="/">RainSmiles Ink home</a>.</p></main>`,
        isNotFound: true,
      };
  }
}

export function getRouteStatusCode(pathname: string): 200 | 404 {
  return getRouteMeta(pathname).isNotFound ? 404 : 200;
}

function resolveOgImageUrl(baseUrl: string, cms?: CmsContent | null): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const candidate =
    cms?.home?.heroMediaType === 'video' ? cms?.home?.heroPosterUrl : cms?.home?.heroBackgroundUrl;
  if (candidate) {
    const trimmed = candidate.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/src/')) {
      return `${origin}${trimmed}`;
    }
  }
  return `${origin}/assets/og-image.jpg`;
}

export function buildJsonLd(
  meta: RouteMeta,
  baseUrl: string,
  profile: GoogleBusinessProfileData | null,
  cms?: CmsContent | null
): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const canonicalUrl = `${origin}${meta.canonicalPath}`;
  const modifiedIso = getModifiedIso(cms);
  const sameAs = Array.from(
    new Set(
      [
        ...BUSINESS_CONFIG.platforms.map((p) => p.url),
        profile?.googleMapsUri || '',
      ].filter((u) => /^https?:\/\//i.test(u))
    )
  );

  const organization: Record<string, unknown> = {
    '@type': 'Organization',
    '@id': `${origin}/#organization`,
    name: BUSINESS_CONFIG.legalName,
    alternateName: BUSINESS_CONFIG.brandName,
    url: origin,
    logo: `${origin}/assets/rainsmiles-logo-88.png`,
    email: BUSINESS_CONFIG.contact.email,
    sameAs,
  };

  const ogCardUrl = `${origin}/assets/og-image.jpg`;
  const heroAssetUrl = `${origin}${STUDIO_ASSETS.heroSession}`;
  const resolvedOg = resolveOgImageUrl(origin, cms);
  const schemaImages = Array.from(new Set([ogCardUrl, resolvedOg, heroAssetUrl]));

  const localBusiness: Record<string, unknown> = {
    '@type': 'TattooParlor',
    '@id': `${origin}/#localbusiness`,
    parentOrganization: { '@id': `${origin}/#organization` },
    name: BUSINESS_CONFIG.legalName,
    alternateName: BUSINESS_CONFIG.brandName,
    url: origin,
    image: schemaImages,
    priceRange: 'R800–R4,500',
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
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Tuesday', 'Wednesday', 'Thursday', 'Friday'],
        opens: '10:00',
        closes: '18:00',
      },
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Saturday'],
        opens: '09:00',
        closes: '16:00',
      },
    ],
    areaServed: 'Johannesburg, Gauteng, South Africa',
    sameAs,
  };

  const cmsWaDigits = (cms?.studioSettings?.whatsappNumber || '').replace(/[^\d]/g, '');
  if (profile?.nationalPhoneNumber) {
    localBusiness.telephone = profile.nationalPhoneNumber;
  } else if (cmsWaDigits.length >= 8) {
    localBusiness.telephone = `+${cmsWaDigits}`;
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

  const webPage: Record<string, unknown> = {
    '@type': 'WebPage',
    '@id': `${canonicalUrl}#webpage`,
    url: canonicalUrl,
    name: meta.title,
    description: meta.description,
    isPartOf: { '@id': `${origin}/#organization` },
    about: { '@id': `${origin}/#localbusiness` },
    datePublished: STUDIO_PUBLISHED_ISO,
    dateModified: modifiedIso,
  };

  const graphNodes: Array<Record<string, unknown>> = [organization, localBusiness, webPage];

  if (meta.faqJsonLd) {
    const liveFaq = cms?.faqItems && cms.faqItems.length > 0 ? cms.faqItems : BUSINESS_CONFIG.faqItems;
    graphNodes.push({
      '@type': 'FAQPage',
      '@id': `${canonicalUrl}#faq`,
      mainEntity: liveFaq.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
      })),
    });
  }

  const schemaGraph = {
    '@context': 'https://schema.org',
    '@graph': graphNodes,
  };

  return `<script type="application/ld+json">${JSON.stringify(schemaGraph)}</script>`;
}

function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function pruneCmsForSsr(cms?: CmsContent | null): CmsContent | null {
  if (!cms || typeof cms !== 'object') return null;
  const extForMime = (dataUri?: string | null) => {
    if (!dataUri) return '';
    if (dataUri.startsWith('data:video/webm')) return '.webm';
    if (dataUri.startsWith('data:video/mp4')) return '.mp4';
    if (dataUri.startsWith('data:image/png')) return '.png';
    if (dataUri.startsWith('data:image/webp')) return '.webp';
    return '.jpg';
  };
  const versionTag = (dataUri: string) => {
    let h = 2166136261;
    const len = dataUri.length;
    const step = Math.max(1, Math.floor(len / 64));
    for (let i = 0; i < len; i += step) {
      h ^= dataUri.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${len.toString(36)}-${(h >>> 0).toString(36)}`;
  };
  const toExternalUrl = (dataUri?: string | null, prefix = 'media') => {
    if (!dataUri) return '';
    if (dataUri.startsWith('data:')) {
      return `/api/media/${prefix}${extForMime(dataUri)}?v=${versionTag(dataUri)}`;
    }
    return dataUri;
  };

  return {
    ...cms,
    home: {
      ...cms.home,
      heroBackgroundUrl: toExternalUrl(cms.home?.heroBackgroundUrl, 'home-hero'),
      heroPosterUrl: toExternalUrl(cms.home?.heroPosterUrl, 'home-poster'),
    },
    about: cms.about
      ? {
          ...cms.about,
          heroBackgroundUrl: toExternalUrl(cms.about.heroBackgroundUrl, 'about-hero'),
          artistImageUrl: toExternalUrl(cms.about.artistImageUrl, 'about-artist'),
        }
      : cms.about,
    portfolioItems: Array.isArray(cms.portfolioItems)
      ? cms.portfolioItems.map((item, idx) => ({
          ...item,
          imageUrl: toExternalUrl(item.imageUrl, `portfolio-${item.id || idx}`),
        }))
      : [],
    healedGallery: Array.isArray(cms.healedGallery)
      ? cms.healedGallery.map((item, idx) => ({
          ...item,
          imageUrl: toExternalUrl(item.imageUrl, `healed-${item.id || idx}`),
        }))
      : [],
  };
}

export function injectSsrHtml(
  template: string,
  pathname: string,
  baseUrl: string,
  profile: GoogleBusinessProfileData | null,
  cms?: CmsContent | null,
  options?: { embedCmsSnapshot?: boolean }
): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const meta = getRouteMeta(pathname, cms);
  const canonicalUrl = `${origin}${meta.canonicalPath}`;
  const ogImageUrl = resolveOgImageUrl(origin, cms);
  const modifiedIso = getModifiedIso(cms);
  const jsonLd = buildJsonLd(meta, origin, profile, cms);
  const isHome = meta.canonicalPath === '/';
  let heroPreloadTag = '';
  if (isHome) {
    const heroCandidate = resolveFastImageSrc(
      (cms?.home?.heroMediaType === 'video' ? cms?.home?.heroPosterUrl : cms?.home?.heroBackgroundUrl) ||
        STUDIO_ASSETS.heroSession
    );
    const safeHeroPreload =
      heroCandidate && !heroCandidate.startsWith('data:')
        ? heroCandidate
        : STUDIO_ASSETS.heroSession;
    if (safeHeroPreload === STUDIO_ASSETS.heroSession) {
      heroPreloadTag = `<link rel="preload" as="image" imagesrcset="${STUDIO_ASSETS.heroSessionMobile} 768w, ${STUDIO_ASSETS.heroSession} 1376w" imagesizes="100vw" fetchpriority="high" />`;
    } else if (isSafeAssetSrc(safeHeroPreload)) {
      heroPreloadTag = `<link rel="preload" as="image" href="${escapeHtml(safeHeroPreload)}" fetchpriority="high" />`;
    }
  }
  const mainInner = isHome
    ? meta.bodyHtml
    : `<div class="rsi-ssr-section">${meta.bodyHtml}</div>`;
  const bodyContent = `<div class="rsi-ssr">${buildNavHtml()}<main class="rsi-ssr-main">${mainInner}</main>${buildFooterHtml()}</div>`;
  const shouldEmbedCms = options?.embedCmsSnapshot !== false;
  const prunedRaw = shouldEmbedCms && cms && typeof cms === 'object' ? pruneCmsForSsr(cms) : null;
  const prunedCms = prunedRaw ? redactPublicCms(prunedRaw) : null;
  const cmsScriptTag =
    prunedCms && typeof prunedCms === 'object'
      ? `<script id="__rsi_cms_data__" type="application/json">${serializeJsonForScript(prunedCms)}</script>`
      : '';

  return template
    .replace(
      /<!--SSR_HERO_PRELOAD-->[\s\S]*?<!--\/SSR_HERO_PRELOAD-->/,
      () => heroPreloadTag
    )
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
      /<!--SSR_OG_IMAGE-->[\s\S]*?<!--\/SSR_OG_IMAGE-->/,
      () => escapeHtml(ogImageUrl)
    )
    .replace(
      /<!--SSR_PUBLISHED-->[\s\S]*?<!--\/SSR_PUBLISHED-->/,
      () => escapeHtml(STUDIO_PUBLISHED_ISO)
    )
    .replace(
      /<!--SSR_MODIFIED-->[\s\S]*?<!--\/SSR_MODIFIED-->/,
      () => escapeHtml(modifiedIso)
    )
    .replace(
      /<!--SSR_LAST_MODIFIED-->[\s\S]*?<!--\/SSR_LAST_MODIFIED-->/,
      () => escapeHtml(modifiedIso)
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
      /<!--SSR_TW_IMAGE-->[\s\S]*?<!--\/SSR_TW_IMAGE-->/,
      () => escapeHtml(ogImageUrl)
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
    '# Standard search crawlers',
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/login',
    'Disallow: /account',
    'Disallow: /api/',
    '',
    '# Explicit AI assistant & answer-engine crawler rules',
    'User-agent: GPTBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /account',
    'Disallow: /api/',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /account',
    'Disallow: /api/',
    '',
    'User-agent: ChatGPT-User',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /account',
    'Disallow: /api/',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /account',
    'Disallow: /api/',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /account',
    'Disallow: /api/',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /account',
    'Disallow: /api/',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

export function buildLlmsTxt(baseUrl: string): string {
  const origin = baseUrl.replace(/\/+$/, '');
  return [
    `# ${BUSINESS_CONFIG.legalName}`,
    '',
    `> Private, story-driven custom tattoo studio in ${BUSINESS_CONFIG.address.locality}, ${BUSINESS_CONFIG.address.city}, ${BUSINESS_CONFIG.address.country} ("${BUSINESS_CONFIG.primaryTagline}"). Appointments use quote-first custom pricing and manual 50% EFT deposit verification.`,
    '',
    '## Studio Overview',
    '',
    `- **Legal Entity**: ${BUSINESS_CONFIG.legalName}`,
    `- **Location**: ${BUSINESS_CONFIG.address.full}`,
    `- **Specialties**: ${BUSINESS_CONFIG.specialties.join(', ')}`,
    `- **Booking Model**: Request custom quote with reference image -> Receive quote -> Pay 50% EFT deposit with reference \`Tattoo-XXXXXX\` -> Verified in 2-12 business hours`,
    `- **Contact**: ${BUSINESS_CONFIG.contact.email}`,
    '',
    '## Core Pages',
    '',
    `- [Home & Custom Studio](${origin}/): Studio overview, custom story, hygiene certifications, studio hours, and quote requests.`,
    `- [Tattoo Styles & Portfolio](${origin}/styles): Dedicated portfolio route showcasing custom tattoo disciplines and original RainSmiles Ink works.`,
    `- [About RainSmiles Ink](${origin}/about): Artist story, Cape Town roots, honoring Mila Brown, Bloodborne Pathogens & First Aid certifications, and partnership target disclosures.`,
    `- [Tattoo Aftercare Guide](${origin}/aftercare): Day-by-day cleansing, breathable hydration, sun protection, and medical escalation signs.`,
    `- [Tattoo Healing Timeline (Days 1-30+)](${origin}/healing-timeline): Complete Days 1–30+ recovery guide and studio hero intro.`,
    `- [Frequently Asked Questions](${origin}/faq): Answers on EFT booking deposits, 72-hour rescheduling, 18+ ID policy, hygiene standards, and healing times.`,
    `- [Contact & Midrand Studio](${origin}/contact): Address, email, WhatsApp contact, opening hours, Google Maps directions, and consultation instructions.`,
    '',
    '## Policies & Legal',
    '',
    `- [Privacy Policy & POPIA Notice](${origin}/privacy-policy): POPIA data disclosures, cookie preferences, AdSense notice, and Information Officer details.`,
    `- [Terms & Conditions](${origin}/terms): Studio appointment terms, 50% deposit policy, rescheduling rules, and age verification.`,
    `- [Full Markdown Index](${origin}/llms-full.txt): Extended machine-readable studio and FAQ reference.`,
    '',
  ].join('\n');
}

export function buildLlmsFullTxt(baseUrl: string, cms?: CmsContent | null): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const faqs = cms?.faqItems && cms.faqItems.length > 0 ? cms.faqItems : BUSINESS_CONFIG.faqItems;
  return [
    buildLlmsTxt(origin),
    '## Tattoo Styles',
    '',
    ...BUSINESS_CONFIG.tattooStyles.map(
      (s) => `- **${s.name}** (${s.sessionEstimate}): ${s.summary} Best for: ${s.bestFor}.`
    ),
    '',
    '## Hygiene & Certifications',
    '',
    ...BUSINESS_CONFIG.certifications.map((c) => `- **${c.title}**: ${c.summary}`),
    '',
    '## Frequently Asked Questions',
    '',
    ...faqs.flatMap((f) => [`### ${f.question}`, '', f.answer, '']),
  ].join('\n');
}

export function buildSecurityTxt(baseUrl: string): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  return [
    `Contact: mailto:${BUSINESS_CONFIG.contact.email}`,
    `Contact: mailto:${BUSINESS_CONFIG.contact.privacyEmail}`,
    `Expires: ${expires}`,
    'Preferred-Languages: en',
    `Canonical: ${origin}/.well-known/security.txt`,
    `Policy: ${origin}/privacy-policy`,
    '',
  ].join('\n');
}

export function wantsMarkdownResponse(acceptHeader: string | null | undefined): boolean {
  if (!acceptHeader) return false;
  const parts = acceptHeader
    .toLowerCase()
    .split(',')
    .map((part, idx) => {
      const [mimeRaw, ...params] = part.split(';').map((s) => s.trim());
      const qParam = params.find((p) => p.startsWith('q='));
      const qVal = qParam ? Number.parseFloat(qParam.slice(2)) : 1;
      return {
        mime: mimeRaw || '',
        q: Number.isFinite(qVal) ? qVal : 1,
        idx,
      };
    });

  const md = parts.find((p) => p.mime === 'text/markdown' && p.q > 0);
  if (!md) return false;
  const html = parts.find((p) => p.mime === 'text/html' && p.q > 0);
  if (!html) return true;
  if (md.q !== html.q) return md.q > html.q;
  return md.idx < html.idx;
}

function htmlSnippetToMarkdown(html: string): string {
  return html
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n\n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '$1\n\n')
    .replace(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildMarkdownPage(
  pathname: string,
  baseUrl: string,
  cms?: CmsContent | null
): { status: 200 | 404; markdown: string } {
  const origin = baseUrl.replace(/\/+$/, '');
  const meta = getRouteMeta(pathname, cms);
  const canonicalUrl = `${origin}${meta.canonicalPath}`;
  const modifiedIso = getModifiedIso(cms);
  const bodyMd = htmlSnippetToMarkdown(meta.bodyHtml);
  const markdown = [
    `---`,
    `title: "${meta.title.replace(/"/g, '\\"')}"`,
    `description: "${meta.description.replace(/"/g, '\\"')}"`,
    `canonical: "${canonicalUrl}"`,
    `published: "${STUDIO_PUBLISHED_ISO}"`,
    `updated: "${modifiedIso}"`,
    `---`,
    '',
    bodyMd,
    '',
  ].join('\n');

  return {
    status: meta.isNotFound ? 404 : 200,
    markdown,
  };
}

export function buildSitemapXml(baseUrl: string): string {
  const origin = baseUrl.replace(/\/+$/, '');
  const now = new Date().toISOString().split('T')[0];
  const paths = [
    { path: '/', priority: '1.0', changefreq: 'weekly' },
    { path: '/styles', priority: '0.9', changefreq: 'weekly' },
    { path: '/about', priority: '0.9', changefreq: 'monthly' },
    { path: '/contact', priority: '0.8', changefreq: 'monthly' },
    { path: '/aftercare', priority: '0.8', changefreq: 'monthly' },
    { path: '/healing-timeline', priority: '0.8', changefreq: 'monthly' },
    { path: '/faq', priority: '0.7', changefreq: 'monthly' },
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
