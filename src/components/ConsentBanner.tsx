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
      className={`animate-sheet-up fixed bottom-2 left-2 right-2 z-40 mx-auto max-w-2xl rounded-sm border border-[#D4A857]/30 bg-[#0B1F3D]/98 px-3 py-2 text-[#F6EFE0] shadow-2xl transition-opacity duration-200 sm:bottom-4 sm:left-4 sm:right-auto sm:max-w-md sm:px-3.5 sm:py-2.5 md:bg-[#0B1F3D]/95 md:backdrop-blur-md ${
        footerVisible ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      data-native-cursor="true"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <p className="min-w-0 pr-6 text-[11px] leading-snug text-[#C7B897] sm:pr-0">
          Essential cookies keep bookings secure.{' '}
          <Link to="/privacy-policy" className="text-[#EED084] underline underline-offset-2 hover:text-[#F6EFE0]">
            Privacy Policy
          </Link>
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => choose('all')}
            className="inline-flex min-h-[34px] items-center justify-center rounded-sm bg-[#D4A857] px-3 py-1.5 text-[11px] font-semibold text-[#06142B] transition-colors hover:bg-[#EED084] whitespace-nowrap"
          >
            Accept
          </button>
          <button
            type="button"
            onClick={() => choose('essential')}
            className="inline-flex min-h-[34px] items-center justify-center rounded-sm border border-[#D4A857]/40 px-3 py-1.5 text-[11px] font-medium text-[#F6EFE0] transition-colors hover:border-[#EED084] whitespace-nowrap"
          >
            Essential
          </button>
        </div>
        <button
          type="button"
          onClick={() => choose('essential')}
          aria-label="Dismiss cookie notice"
          className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-sm text-[#C7B897] transition-colors hover:text-[#F6EFE0] sm:static sm:h-7 sm:w-7"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
