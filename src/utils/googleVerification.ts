/**
 * Extracts and strictly sanitizes a Google Search Console verification token.
 * Accepts either a raw token (e.g. "ABC123_xyz-456") or a full meta tag
 * (e.g. `<meta name="google-site-verification" content="ABC123_xyz-456" />`).
 * Strips whitespace, quotes, and HTML syntax so arbitrary markup injection is impossible.
 * Returns an empty string when unset or invalid.
 */
export function normalizeGoogleSiteVerification(input?: string | null): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return '';

  let candidate = trimmed;
  if (/[<>]/.test(trimmed) || /\bcontent\s*=/i.test(trimmed)) {
    const metaMatch = trimmed.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'/>]+))/i);
    if (!metaMatch) return '';
    candidate = metaMatch[1] ?? metaMatch[2] ?? metaMatch[3] ?? '';
  }

  return candidate.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}
