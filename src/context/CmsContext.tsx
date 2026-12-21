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

/**
 * Single batched fetch of public CMS content (cached at edge/CDN).
 * Zero client polling — revalidates only when an admin explicitly saves changes.
 */
export function CmsProvider({ children }: { children: ReactNode }) {
  const [cms, setCms] = useState<CmsContent>(DEFAULT_CMS_CONTENT);
  const [loading, setLoading] = useState(true);

  const refreshCms = useCallback(async () => {
    try {
      const res = await fetch('/api/cms', {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const data = (await res.json()) as CmsContent;
      if (data && typeof data === 'object' && data.home && Array.isArray(data.portfolioItems)) {
        setCms(data);
      }
    } catch {
      // Keep default canonical CMS content cleanly
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCms();
  }, [refreshCms]);

  return (
    <CmsContext.Provider value={{ cms, loading, setCmsLocal: setCms, refreshCms }}>
      {children}
    </CmsContext.Provider>
  );
}

export function useCms() {
  return useContext(CmsContext);
}
