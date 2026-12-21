import { useEffect, useRef } from 'react';
import { useCms } from '../context/CmsContext.tsx';

export type AdPlacement = 'home' | 'about' | 'aftercare' | 'healing' | 'faq';

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

const ADSENSE_SCRIPT_ID = 'rainsmiles-adsense-script';

function ensureAdSenseScript(clientId: string) {
  if (typeof document === 'undefined') return;
  if (!/^ca-pub-\d{10,20}$/.test(clientId)) return;
  if (document.getElementById(ADSENSE_SCRIPT_ID)) return;
  const script = document.createElement('script');
  script.id = ADSENSE_SCRIPT_ID;
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
  document.head.appendChild(script);
}

/**
 * Conditional static AdSense slot for the main editorial flow ONLY.
 * Renders NOTHING (zero height, zero DOM nodes, zero layout shift, zero scripts)
 * when ads are disabled or the placement slot ID is left blank in /admin.
 * Never mounted inside modals, drawers, pop-ups, cookie banners, or the booking overlay.
 */
export function AdSlot({
  placement,
  slotName,
  format = 'horizontal',
}: {
  placement: AdPlacement;
  slotName: string;
  format?: 'horizontal' | 'rectangle';
}) {
  const { cms } = useCms();
  const { ads } = cms;
  const pushedRef = useRef<string | null>(null);

  const slotIdMap: Record<AdPlacement, string> = {
    home: ads.homeSlotId,
    about: ads.aboutSlotId,
    aftercare: ads.aftercareSlotId,
    healing: ads.healingSlotId,
    faq: ads.faqSlotId,
  };

  const slotId = (slotIdMap[placement] || '').trim();
  const clientId = (ads.clientId || '').trim();
  const active = Boolean(ads.enabled && slotId && /^ca-pub-\d{10,20}$/.test(clientId));

  useEffect(() => {
    if (!active) return;
    ensureAdSenseScript(clientId);
    const key = `${clientId}:${slotId}`;
    if (pushedRef.current === key) return;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      pushedRef.current = key;
    } catch {
      // Ignore ad-blocker or duplicate-slot errors cleanly
    }
  }, [active, clientId, slotId]);

  // Keep the page completely clean when disabled or blank
  if (!active) {
    return null;
  }

  const minHeight = format === 'rectangle' ? 'min-h-[250px]' : 'min-h-[100px]';

  return (
    <aside
      aria-label="Advertisement"
      data-ad-placement={slotName}
      className={`my-10 flex w-full items-center justify-center border border-[#D4A857]/15 bg-[#0B1F3D]/55 px-4 text-center ${minHeight}`}
    >
      <ins
        className="adsbygoogle block w-full"
        data-ad-client={clientId}
        data-ad-slot={slotId}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </aside>
  );
}
