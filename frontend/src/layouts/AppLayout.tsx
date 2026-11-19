import { useEffect, useRef, useState } from 'react';
import { Link as RLink, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Store,
  Users as UsersIcon,
  FileText,
  Wallet,
  Receipt,
  BarChart3,
  FolderOpen,
  Bell,
  ShieldCheck,
  Settings,
  Menu,
  X,
  LogOut,
  UserCircle,
  ChevronDown,
  Search,
  Sun,
  Moon,
  WifiOff,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useTheme } from '../context/ThemeContext';

interface Item {
  label: string;
  to: string;
  icon?: typeof Store;
  perm?: string[];
  any?: string[];
}
interface Group {
  label?: string;
  icon?: typeof Store;
  items: Item[];
}

// Single-owner Navigation: Multi-user 'Users' and 'Roles' pages removed
const NAV: Group[] = [
  { items: [{ label: 'Dashboard', to: '/', icon: LayoutDashboard, perm: ['dashboard.view'] }] },
  {
    label: 'Market',
    icon: Store,
    items: [
      { label: 'Sections', to: '/sections', perm: ['sections.view'] },
      { label: 'Units', to: '/units', perm: ['units.view'] },
      { label: 'Vacant Units', to: '/units/vacant', perm: ['units.view'] },
    ],
  },
  {
    items: [
      { label: 'Tenants', to: '/tenants', icon: UsersIcon, perm: ['tenants.view'] },
      { label: 'Contracts', to: '/contracts', icon: FileText, perm: ['contracts.view'] },
    ],
  },
  {
    label: 'Rent & Collections',
    icon: Receipt,
    items: [
      { label: 'Monthly Rent', to: '/rent', perm: ['rent.view'] },
      { label: 'Pending Rent', to: '/rent/pending', perm: ['rent.view'] },
      { label: 'Overdue Rent', to: '/rent/overdue', perm: ['rent.view'] },
    ],
  },
  {
    items: [
      { label: 'Payments', to: '/payments', icon: Wallet, perm: ['payments.view'] },
      { label: 'Reports', to: '/reports', icon: BarChart3, any: ['reports.financial', 'reports.operational'] },
      { label: 'Documents', to: '/documents', icon: FolderOpen, perm: ['documents.view'] },
      { label: 'Notifications', to: '/notifications', icon: Bell, perm: ['notifications.view'] },
    ],
  },
  {
    label: 'Administration',
    icon: ShieldCheck,
    items: [
      { label: 'Audit Logs', to: '/admin/audit', perm: ['audit.view'] },
      { label: 'Recycle Bin', to: '/admin/recycle-bin', perm: ['recycle.view'] },
      { label: 'Backups', to: '/admin/backups', perm: ['backups.view'] },
      { label: 'Import', to: '/admin/import', perm: ['data.import'] },
    ],
  },
  { items: [{ label: 'Settings', to: '/settings', icon: Settings, perm: ['settings.view'] }] },
];

function GlobalSearch() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDq(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const r = useQuery({
    queryKey: ['search', dq],
    enabled: dq.length >= 2,
    queryFn: () => api<Record<string, { id: string; title: string; subtitle: string }[]>>('/search', { query: { q: dq } }),
  });

  const groups: [string, string, string][] = [
    ['tenants', 'Tenants', '/tenants/'],
    ['units', 'Units', '/units/'],
    ['sections', 'Sections', '/sections/'],
    ['contracts', 'Contracts', '/contracts/'],
    ['payments', 'Receipts', '/payments/'],
  ];
  const any = groups.some(([k]) => r.data?.[k]?.length);

  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
      <input
        ref={ref}
        role="combobox"
        aria-expanded={open && dq.length >= 2}
        aria-label="Search tenants, units, receipts, contracts"
        placeholder="Search… (Ctrl+K)"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 py-2 pl-9 pr-3 text-sm focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
      />
      {open && dq.length >= 2 && (
        <div className="absolute left-0 right-0 z-40 mt-2 max-h-96 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 shadow-lg">
          {r.isLoading ? (
            <p className="p-3 text-sm text-slate-500">Searching…</p>
          ) : !any ? (
            <p className="p-3 text-sm text-slate-500">No matches for “{dq}”.</p>
          ) : (
            groups.map(([k, label, base]) =>
              r.data?.[k]?.length ? (
                <div key={k}>
                  <p className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
                  {r.data[k]!.map((x) => (
                    <button
                      key={x.id}
                      onMouseDown={() => {
                        nav(base + x.id);
                        setQ('');
                        setOpen(false);
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <span className="font-medium">{x.title}</span>
                      {x.subtitle && <span className="block text-xs text-slate-500">{x.subtitle}</span>}
                    </button>
                  ))}
                </div>
              ) : null
            )
          )}
        </div>
      )}
    </div>
  );
}

export default function AppLayout() {
  const { me, can, logout } = useAuth();
  const { market } = useSettings();
  const { isDark, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const loc = useLocation();
  const close = () => setOpen(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const unread = useQuery({
    queryKey: ['unread'],
    enabled: can('notifications.view'),
    queryFn: () => api<{ count: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  });

  const allowed = (it: Item) => (!it.perm || can(...it.perm)) && (!it.any || it.any.some((p) => can(p)));

  const nav = (
    <nav aria-label="Main" className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
      {NAV.map((g, i) => {
        const items = g.items.filter(allowed);
        if (!items.length) return null;
        return (
          <div key={i}>
            {g.label && (
              <p className="mb-1 flex items-center gap-2 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
                {g.icon && <g.icon className="h-3.5 w-3.5" aria-hidden />}
                {g.label}
              </p>
            )}
            <ul className="space-y-0.5">
              {items.map((it) => (
                <li key={it.to}>
                  <NavLink
                    to={it.to}
                    end
                    onClick={close}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                        isActive
                          ? 'bg-brand-50 dark:bg-brand-950 font-medium text-brand-700 dark:text-brand-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`
                    }
                  >
                    {it.icon && <it.icon className="h-4 w-4" aria-hidden />}
                    <span className="flex-1">{it.label}</span>
                    {it.to === '/notifications' && !!unread.data?.count && (
                      <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-semibold text-white">
                        {unread.data.count}
                      </span>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  const brand = (
    <div className="flex h-16 items-center gap-2 border-b border-slate-200 dark:border-slate-800 px-5">
      {market.logo ? (
        <img src={market.logo} alt="" className="h-7 w-7 rounded object-contain" />
      ) : (
        <Store className="h-6 w-6 text-brand-600" aria-hidden />
      )}
      <span className="truncate font-semibold text-slate-900 dark:text-white">{market.name}</span>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 lg:flex pb-16 sm:pb-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[70] focus:rounded focus:bg-white focus:p-2">
        Skip to content
      </a>

      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:flex">
        {brand}
        {nav}
      </aside>

      {/* Mobile Drawer Menu */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={close} />
          <aside className="relative flex h-full w-72 flex-col bg-white dark:bg-slate-900 shadow-xl">
            <div className="absolute right-3 top-4">
              <button onClick={close} aria-label="Close menu" className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="h-5 w-5" />
              </button>
            </div>
            {brand}
            {nav}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Offline Warning Banner */}
        {!isOnline && (
          <div role="status" className="bg-amber-500 text-white px-4 py-1.5 text-xs font-medium text-center flex items-center justify-center gap-2">
            <WifiOff className="h-4 w-4" />
            <span>You are currently offline. Viewing cached data. Changes will sync when connection is restored.</span>
          </div>
        )}

        {/* Top Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 px-4 backdrop-blur sm:px-6">
          <button className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-2">
            {/* Theme Toggle (Light / Dark) */}
            <button
              onClick={toggleTheme}
              aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun className="h-5 w-5 text-amber-400" /> : <Moon className="h-5 w-5 text-slate-600" />}
            </button>

            {can('notifications.view') && (
              <RLink to="/notifications" aria-label={`Notifications${unread.data?.count ? `, ${unread.data.count} unread` : ''}`} className="relative rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800">
                <Bell className="h-5 w-5" />
                {!!unread.data?.count && (
                  <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
                    {unread.data.count > 99 ? '99+' : unread.data.count}
                  </span>
                )}
              </RLink>
            )}

            {/* Owner Profile Dropdown */}
            <div className="relative">
              <button
                onClick={() => setMenu((m) => !m)}
                aria-haspopup="menu"
                aria-expanded={menu}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900 text-sm font-semibold text-brand-700 dark:text-brand-300">
                  {me?.fullName?.slice(0, 1).toUpperCase() ?? 'H'}
                </span>
                <span className="hidden text-left text-sm sm:block">
                  <span className="block font-medium leading-tight">{me?.fullName || 'Hammad'}</span>
                  <span className="block text-xs text-slate-500">Market Owner</span>
                </span>
                <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden />
              </button>
              {menu && (
                <div role="menu" className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 shadow-lg" onMouseLeave={() => setMenu(false)}>
                  <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 text-xs">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{me?.fullName || 'Hammad'}</p>
                    <p className="text-slate-500">{me?.email}</p>
                  </div>
                  <NavLink role="menuitem" to="/profile" onClick={() => setMenu(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                    <UserCircle className="h-4 w-4" />
                    Owner Profile & Devices
                  </NavLink>
                  <button role="menuitem" onClick={() => void logout()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50">
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main id="main" key={loc.pathname} className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (Smart, App-like Touch Access) */}
      <nav aria-label="Mobile Navigation" className="lg:hidden fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 py-2 px-1 backdrop-blur shadow-lg">
        <NavLink
          to="/"
          end
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`
          }
        >
          <LayoutDashboard className="h-5 w-5" />
          <span>Overview</span>
        </NavLink>
        <NavLink
          to="/units"
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`
          }
        >
          <Store className="h-5 w-5" />
          <span>Units</span>
        </NavLink>
        <NavLink
          to="/tenants"
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`
          }
        >
          <UsersIcon className="h-5 w-5" />
          <span>Tenants</span>
        </NavLink>
        <NavLink
          to="/rent"
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`
          }
        >
          <Receipt className="h-5 w-5" />
          <span>Rent</span>
        </NavLink>
        <NavLink
          to="/payments"
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`
          }
        >
          <Wallet className="h-5 w-5" />
          <span>Payments</span>
        </NavLink>
      </nav>
    </div>
  );
}
