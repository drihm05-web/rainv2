import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { DEFAULT_CMS_CONTENT } from '../config/defaultCms.ts';
import type { CmsContent } from '../types/cms.ts';

interface CmsContextValue {
  cms: CmsContent;
  loading: boolean;
  setCmsLocal: (next: CmsContent) => void;
  refreshCms: () => Promise<void>;
}

const CmsContext = createContext<CmsContextValue>({
  cms: DEFAULT_CMS_CONTENT,
  loading: false,
  setCmsLocal: () => {},
  refreshCms: async () => {},
});

function readInjectedCms(): CmsContent | null {
  if (typeof document === 'undefined') return null;
  try {
    const el = document.getElementById('__rsi_cms_data__');
    if (!el?.textContent) return null;
    const parsed = JSON.parse(el.textContent) as CmsContent;
    if (parsed && typeof parsed === 'object' && parsed.home && Array.isArray(parsed.portfolioItems)) {
      return parsed;
    }
  } catch {
    // Ignore malformed server payload and fall back to fetch/default
  }
  return null;
}

/**
 * Hydrates synchronously from the server-injected live CMS snapshot so admin-updated
 * hero images, portraits, and galleries appear on the very first paint with zero flash
 * of default placeholder assets. Quietly revalidates via /api/cms (no-store).
 */
export function CmsProvider({ children }: { children: ReactNode }) {
  const [cms, setCms] = useState<CmsContent>(() => readInjectedCms() || DEFAULT_CMS_CONTENT);
  const [loading, setLoading] = useState<boolean>(() => readInjectedCms() === null);

  const fetchLatestCms = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/cms', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return false;
      const data = (await res.json()) as CmsContent;
      if (data && typeof data === 'object' && data.home && Array.isArray(data.portfolioItems)) {
        setCms(data);
        return true;
      }
      return false;
    } catch {
      // Keep current CMS content cleanly
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshCms = useCallback(async (): Promise<void> => {
    await fetchLatestCms();
  }, [fetchLatestCms]);

  const [hasInitialSsrCms] = useState<boolean>(() => readInjectedCms() !== null);

  useEffect(() => {
    let cancelIdle: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const runRevalidate = () => {
      fetchLatestCms().then((ok) => {
        if (!ok && !hasInitialSsrCms) {
          timer = setTimeout(() => {
            void fetchLatestCms();
          }, 1500);
        }
      });
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const handle = (window as unknown as { requestIdleCallback: (cb: () => void, opts: { timeout: number }) => number })
        .requestIdleCallback(runRevalidate, { timeout: hasInitialSsrCms ? 2500 : 800 });
      cancelIdle = () => {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(handle);
      };
    } else {
      timer = setTimeout(runRevalidate, hasInitialSsrCms ? 1200 : 300);
    }

    return () => {
      if (cancelIdle) cancelIdle();
      if (timer !== null) clearTimeout(timer);
    };
  }, [hasInitialSsrCms, fetchLatestCms]);

  return (
    <CmsContext.Provider value={{ cms, loading, setCmsLocal: setCms, refreshCms }}>
      {children}
    </CmsContext.Provider>
  );
}

export function useCms() {
  return useContext(CmsContext);
}
