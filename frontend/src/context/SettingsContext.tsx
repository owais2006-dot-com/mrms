import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from './AuthContext';

interface Pub { market: { name: string; address?: string; phone?: string; logo?: string | null }; currency: { code: string; symbol: string }; notifications: { contract_expiry_warning_days: number } }
interface Ctx { market: Pub['market']; symbol: string; warnDays: number; money: (v?: string | number | null) => string }
const C = createContext<Ctx>({ market: { name: 'Market Rent Manager' }, symbol: 'Rs.', warnDays: 60, money: (v) => `Rs. ${v ?? 0}` });
export const useSettings = () => useContext(C);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const q = useQuery({ queryKey: ['settings-public'], enabled: status === 'authed', queryFn: () => api<Pub>('/settings/public'), staleTime: 5 * 60_000 });
  const value = useMemo<Ctx>(() => {
    const symbol = q.data?.currency.symbol ?? 'Rs.';
    return { market: q.data?.market ?? { name: 'Market Rent Manager' }, symbol, warnDays: q.data?.notifications.contract_expiry_warning_days ?? 60,
      money: (v) => (v === null || v === undefined || v === '' ? '—' : `${symbol} ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`) };
  }, [q.data]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
