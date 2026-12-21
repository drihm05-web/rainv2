import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ClientRegisterPayload } from '../services/bookingApi.ts';
import type { ClientAccountProfile } from '../types/studio.ts';

interface ClientAuthContextValue {
  client: ClientAccountProfile | null;
  loading: boolean;
  refresh: () => Promise<void>;
  register: (payload: ClientRegisterPayload) => Promise<ClientAccountProfile>;
  login: (email: string, password: string) => Promise<ClientAccountProfile>;
  logout: () => Promise<void>;
}

const ClientAuthContext = createContext<ClientAuthContextValue | null>(null);

export function ClientAuthProvider({ children }: { children: ReactNode }) {
  const [client, setClient] = useState<ClientAccountProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { fetchClientAuthStatus } = await import('../services/bookingApi.ts');
      const status = await fetchClientAuthStatus();
      setClient(status.authenticated ? status.client : null);
    } catch {
      setClient(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const isAccountRoute =
      typeof window !== 'undefined' && window.location.pathname.startsWith('/account');
    if (isAccountRoute) {
      void refresh();
      return;
    }

    // Defer non-critical auth status check until after first paint on public pages
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const handle = (window as unknown as { requestIdleCallback: (cb: () => void, opts: { timeout: number }) => number })
        .requestIdleCallback(() => void refresh(), { timeout: 3000 });
      return () => {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(handle);
      };
    }
    const timer = globalThis.setTimeout(() => void refresh(), 1500);
    return () => globalThis.clearTimeout(timer);
  }, [refresh]);

  const register = useCallback(async (payload: ClientRegisterPayload) => {
    const { registerClientAccount } = await import('../services/bookingApi.ts');
    const res = await registerClientAccount(payload);
    if (!res.client) throw new Error('Account could not be created.');
    setClient(res.client);
    return res.client;
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const { loginClientAccount } = await import('../services/bookingApi.ts');
    const res = await loginClientAccount(email, password);
    if (!res.client) throw new Error('Sign in failed.');
    setClient(res.client);
    return res.client;
  }, []);

  const logout = useCallback(async () => {
    const { logoutClientAccount } = await import('../services/bookingApi.ts');
    await logoutClientAccount();
    setClient(null);
  }, []);

  return (
    <ClientAuthContext.Provider value={{ client, loading, refresh, register, login, logout }}>
      {children}
    </ClientAuthContext.Provider>
  );
}

export function useClientAuth(): ClientAuthContextValue {
  const ctx = useContext(ClientAuthContext);
  if (!ctx) throw new Error('useClientAuth must be used inside ClientAuthProvider.');
  return ctx;
}
