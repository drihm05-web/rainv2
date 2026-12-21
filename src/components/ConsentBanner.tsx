import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Link } from '../lib/router.tsx';

const STORAGE_KEY = 'rsi_ui_consent_dismissed';

export function ConsentBanner({ footerVisible = false }: { footerVisible?: boolean }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  const choose = async (level: 'essential' | 'all') => {
    try {
      window.localStorage.setItem(STORAGE_KEY, level);
    } catch {
      // ignore storage errors
    }
    setVisible(false);
    void fetch('/api/consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ level }),
    }).catch(() => {});
  };

  return (
    <div
      role="region"
      aria-label="Cookie and POPIA privacy preferences"
      aria-hidden={footerVisible || undefined}
      className={`animate-sheet-up fixed bottom-[calc(8.25rem+env(safe-area-inset-bottom,0px))] left-3 right-3 z-40 mx-auto max-w-md rounded-t-md border border-[#D4A857]/30 bg-[#0B1F3D]/98 p-3.5 text-[#F6EFE0] shadow-2xl transition-opacity duration-200 sm:bottom-5 sm:left-5 sm:right-auto sm:rounded-sm sm:p-4 md:bg-[#0B1F3D]/95 md:backdrop-blur-md ${
        footerVisible ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      data-native-cursor="true"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1.5 text-xs leading-relaxed text-[#C7B897] sm:text-sm">
          <p className="font-medium text-[#F6EFE0]">Privacy &amp; Cookie Notice (POPIA)</p>
          <p>
            We use essential session cookies for studio booking security and optional cookies to support advertising and site insights. Read our{' '}
            <Link to="/privacy-policy" className="text-[#EED084] underline underline-offset-2 hover:text-[#F6EFE0]">
              Privacy Policy
            </Link>
            .
          </p>
        </div>
        <button
          type="button"
          onClick={() => choose('essential')}
          aria-label="Dismiss cookie notice"
          className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-sm text-[#C7B897] transition-colors hover:text-[#F6EFE0]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => choose('all')}
          className="inline-flex min-h-[44px] items-center justify-center rounded-sm bg-[#D4A857] px-4 py-2 text-xs font-semibold text-[#06142B] transition-colors hover:bg-[#EED084] whitespace-nowrap shrink-0"
        >
          Accept All
        </button>
        <button
          type="button"
          onClick={() => choose('essential')}
          className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#D4A857]/40 px-4 py-2 text-xs font-medium text-[#F6EFE0] transition-colors hover:border-[#EED084] whitespace-nowrap shrink-0"
        >
          Essential Only
        </button>
      </div>
    </div>
  );
}
