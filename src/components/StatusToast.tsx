import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
  dismissToast: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
  dismissToast: () => {},
});

/**
 * Responsive status notifications:
 * - Bottom-sheet docked along the bottom edge on mobile (respecting safe-area inset)
 * - Compact docked panel on bottom-left on desktop
 * - Proper ARIA live regions (polite for status/info, assertive for alerts/errors)
 * - Zero layout shift (fixed layer, GPU-composited slide animation)
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismissToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'info', durationMs = 4500) => {
      const clean = message.trim();
      if (!clean) return;
      const id = idRef.current++;
      setToasts((prev) => [...prev.slice(-2), { id, message: clean, tone }]);
      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const politeToasts = toasts.filter((t) => t.tone !== 'error');
  const assertiveToasts = toasts.filter((t) => t.tone === 'error');

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}

      {/* Screen-reader live regions mounted persistently so updates always announce */}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-3 z-[60] flex flex-col gap-2 consent-safe-bottom sm:inset-x-auto sm:left-5 sm:bottom-6 sm:w-full sm:max-w-sm"
      >
        {politeToasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            data-native-cursor="true"
            className={`animate-sheet-up pointer-events-auto flex items-center justify-between gap-3 rounded-t-md border px-4 py-3 text-xs text-[#F6EFE0] shadow-[0_18px_48px_rgba(0,0,0,0.65)] md:backdrop-blur-md sm:rounded-sm ${
              toast.tone === 'success'
                ? 'border-[#10B981]/55 bg-[#0B1F3D]/98 md:bg-[#0B1F3D]/95'
                : 'border-[#D4A857]/50 bg-[#0B1F3D]/98 md:bg-[#0B1F3D]/95'
            }`}
          >
            <div className="flex min-w-0 items-start gap-2.5">
              {toast.tone === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#EED084]" aria-hidden="true" />
              )}
              <span className="leading-relaxed">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-sm text-[#C7B897] transition-colors hover:text-[#F6EFE0]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      <div
        aria-live="assertive"
        aria-atomic="true"
        className="pointer-events-none fixed inset-x-3 z-[65] flex flex-col gap-2 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:inset-x-auto sm:left-5 sm:bottom-24 sm:w-full sm:max-w-sm"
      >
        {assertiveToasts.map((toast) => (
          <div
            key={toast.id}
            role="alert"
            data-native-cursor="true"
            className="animate-sheet-up pointer-events-auto flex items-center justify-between gap-3 rounded-t-md border border-[#F43F5E]/60 bg-[#0B1F3D]/98 px-4 py-3 text-xs text-[#F6EFE0] shadow-[0_18px_48px_rgba(0,0,0,0.65)] md:bg-[#0B1F3D]/95 md:backdrop-blur-md sm:rounded-sm"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" aria-hidden="true" />
              <span className="leading-relaxed">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss error notification"
              className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-sm text-[#C7B897] transition-colors hover:text-[#F6EFE0]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
