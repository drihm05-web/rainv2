import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { MessageCircle } from 'lucide-react';
import { useCms } from '../context/CmsContext.tsx';
import { useRouter } from '../lib/router.tsx';

export const ACTIVE_REFERENCE_EVENT = 'rsi:active-reference';

const REF_PATTERN = /^Tattoo-\d{4,10}$/i;

export function broadcastActiveReference(reference: string | null) {
  if (typeof window === 'undefined') return;
  const cleaned = reference && REF_PATTERN.test(reference.trim()) ? reference.trim() : null;
  window.dispatchEvent(new CustomEvent<string | null>(ACTIVE_REFERENCE_EVENT, { detail: cleaned }));
}

export function buildClientWhatsAppHref(number: string, message: string): string | null {
  const digits = (number || '').replace(/[^\d]/g, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

function readUrlReference(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const ref = new URLSearchParams(window.location.search).get('ref')?.trim();
    if (ref && REF_PATTERN.test(ref)) return ref;
  } catch {
    // ignore malformed URL
  }
  return null;
}

/**
 * Animated bottom-right WhatsApp button styled in RainSmiles Ink midnight navy & gold.
 * Designed to live cleanly inside the App bottom-right fixed stack (above REQUEST QUOTE),
 * respecting safe-area insets and hiding when the footer is visible so it never blocks maps/links.
 */
export function WhatsAppButton({
  footerVisible = false,
  stacked = true,
}: {
  footerVisible?: boolean;
  stacked?: boolean;
}) {
  const { cms } = useCms();
  const { pathname } = useRouter();
  const [activeRef, setActiveRef] = useState<string | null>(() => readUrlReference());
  const [opening, setOpening] = useState(false);
  const [rippleKey, setRippleKey] = useState(0);
  const openTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const urlRef = readUrlReference();
    if (urlRef) setActiveRef(urlRef);
  }, [pathname]);

  useEffect(() => {
    const onRef = (event: Event) => {
      const detail = (event as CustomEvent<string | null>).detail;
      setActiveRef(detail && REF_PATTERN.test(detail) ? detail : null);
    };
    window.addEventListener(ACTIVE_REFERENCE_EVENT, onRef);
    return () => {
      window.removeEventListener(ACTIVE_REFERENCE_EVENT, onRef);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const message = activeRef
    ? `Hi RainSmiles Ink! I would like to chat about my booking reference ${activeRef}.`
    : 'Hi RainSmiles Ink! I would like to ask about a custom tattoo quote.';
  const href = buildClientWhatsAppHref(cms.studioSettings.whatsappNumber, message);
  if (!href) return null;

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (opening) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const delayMs = prefersReduced ? 0 : 300;

    setOpening(true);
    setRippleKey((k) => k + 1);

    const launch = () => {
      const link = document.createElement('a');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();

      resetTimerRef.current = window.setTimeout(() => {
        setOpening(false);
      }, prefersReduced ? 400 : 1000);
    };

    if (delayMs === 0) {
      launch();
    } else {
      openTimerRef.current = window.setTimeout(launch, delayMs);
    }
  };

  return (
    <div
      className={
        stacked
          ? 'group relative flex items-center justify-end'
          : `fixed right-4 z-30 fab-safe-bottom flex items-center justify-end sm:right-5 ${
              footerVisible ? 'pointer-events-none translate-y-3 opacity-0' : 'opacity-100'
            }`
      }
      data-native-cursor="true"
    >
      {/* Hover/focus tooltip on larger screens + brief status pill while launching */}
      <span
        role="status"
        aria-live="polite"
        className={`pointer-events-none absolute right-[calc(100%+0.625rem)] whitespace-nowrap rounded-sm border border-[#D4A857]/45 bg-[#06142B]/96 px-3 py-1.5 text-[11px] font-medium tracking-[0.04em] text-[#EED084] shadow-[0_10px_28px_rgba(0,0,0,0.55)] transition-all duration-200 md:backdrop-blur-md ${
          opening
            ? 'translate-x-0 opacity-100'
            : 'hidden translate-x-1 opacity-0 sm:block sm:group-hover:translate-x-0 sm:group-hover:opacity-100 sm:group-focus-within:translate-x-0 sm:group-focus-within:opacity-100'
        }`}
      >
        {opening
          ? 'Opening WhatsApp...'
          : activeRef
            ? `Chat about ${activeRef}`
            : 'Chat with RainSmiles Ink'}
      </span>

      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={handleClick}
        aria-label={
          opening
            ? 'Opening WhatsApp'
            : activeRef
              ? `Chat with RainSmiles Ink on WhatsApp about ${activeRef}`
              : 'Chat with RainSmiles Ink on WhatsApp'
        }
        aria-busy={opening || undefined}
        aria-hidden={footerVisible || undefined}
        tabIndex={footerVisible ? -1 : undefined}
        data-native-cursor="true"
        className={`relative inline-flex h-12 w-12 min-h-[48px] min-w-[48px] items-center justify-center rounded-full border border-[#D4A857]/80 bg-[#06142B]/96 text-[#EED084] shadow-[0_12px_32px_rgba(0,0,0,0.55),0_0_0_1px_rgba(238,208,132,0.16)] transition-transform duration-200 will-change-transform hover:border-[#EED084] hover:bg-[#0B1F3D] hover:scale-[1.05] active:scale-[0.94] focus-visible:outline-[#EED084] md:backdrop-blur-md ${
          opening ? 'scale-[0.95] border-[#EED084] bg-[#0B1F3D]' : ''
        }`}
      >
        {/* Subtle idle gold ring pulse (GPU-composited) */}
        {!opening && (
          <span
            aria-hidden="true"
            className="animate-wa-pulse pointer-events-none absolute -inset-1 rounded-full border border-[#D4A857]/60"
          />
        )}

        {/* Click/tap ring ripple (GPU-composited) */}
        {rippleKey > 0 && opening && (
          <span
            key={rippleKey}
            aria-hidden="true"
            className="animate-wa-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-[#EED084]"
          />
        )}

        <MessageCircle
          className={`h-5 w-5 transition-transform duration-200 ${
            opening ? 'scale-90 text-[#F6EFE0]' : 'text-[#EED084]'
          }`}
          aria-hidden="true"
        />
      </a>
    </div>
  );
}
