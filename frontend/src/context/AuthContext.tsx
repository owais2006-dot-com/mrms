import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, refreshSession, setAccessToken, setSessionLostHandler } from '../api/client';

export interface Me {
  id: string; username: string; fullName: string; email: string;
  role: { id: string; code: string; name: string }; mustChangePassword: boolean; permissions: string[];
}
interface AuthState {
  status: 'loading' | 'authed' | 'anon'; me: Me | null;
  login: (username: string, password: string) => Promise<void>; logout: () => Promise<void>;
  can: (...perms: string[]) => boolean; reload: () => Promise<void>;
}
const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [me, setMe] = useState<Me | null>(null);

  const loadMe = useCallback(async () => { const m = await api<Me>('/auth/me'); setMe(m); setStatus('authed'); }, []);
  const clear = useCallback(() => { setAccessToken(null); setMe(null); setStatus('anon'); }, []);

  useEffect(() => {
    setSessionLostHandler(clear);
    (async () => { if (await refreshSession()) { try { await loadMe(); return; } catch { /* fall through */ } } clear(); })();
  }, [clear, loadMe]);

  const value = useMemo<AuthState>(() => ({
    status, me,
    login: async (username, password) => {
      const r = await api<{ accessToken: string }>('/auth/login', { method: 'POST', body: { username, password } });
      setAccessToken(r.accessToken); await loadMe();
    },
    logout: async () => { try { await api('/auth/logout', { method: 'POST' }); } finally { clear(); } },
    can: (...perms) => !!me && perms.every((p) => me.permissions.includes(p)),
    reload: loadMe,
  }), [status, me, loadMe, clear]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
