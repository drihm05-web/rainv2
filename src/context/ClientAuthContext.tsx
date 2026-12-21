import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  fetchClientAuthStatus,
  loginClientAccount,
  logoutClientAccount,
  registerClientAccount,
  type ClientRegisterPayload,
} from '../services/bookingApi.ts';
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
      const status = await fetchClientAuthStatus();
      setClient(status.authenticated ? status.client : null);
    } catch {
      setClient(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const register = useCallback(async (payload: ClientRegisterPayload) => {
    const res = await registerClientAccount(payload);
    if (!res.client) throw new Error('Account could not be created.');
    setClient(res.client);
    return res.client;
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await loginClientAccount(email, password);
    if (!res.client) throw new Error('Sign in failed.');
    setClient(res.client);
    return res.client;
  }, []);

  const logout = useCallback(async () => {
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
