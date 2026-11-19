import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, Bell, CheckCircle2, Info, RefreshCw } from 'lucide-react';
import { api, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, Card, EmptyState, ErrorState, PageHeader, Pagination, Spinner } from '../components/ui';
import { fmtDateTime } from '../lib/format';

const ICON: Record<string, any> = { CRITICAL: [AlertOctagon, 'text-red-600'], WARNING: [AlertTriangle, 'text-amber-500'], SUCCESS: [CheckCircle2, 'text-emerald-600'], INFO: [Info, 'text-sky-600'] };
export default function Notifications() {
  const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const nav = useNavigate(); const [page, setPage] = useState(1); const [unread, setUnread] = useState(false);
  const q = useQuery({ queryKey: ['notifications', page, unread], queryFn: () => api<Page<any>>('/notifications', { query: { page, pageSize: 20, unread: String(unread) } }), placeholderData: (p) => p });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['notifications'] }); void qc.invalidateQueries({ queryKey: ['unread'] }); };
  const readAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: refresh });
  const regen = useMutation({ mutationFn: () => api('/notifications/refresh', { method: 'POST' }), onSuccess: () => { toast.success('Alerts refreshed from live data'); refresh(); }, onError: (e) => toast.error((e as Error).message) });
  return (
    <>
      <PageHeader title="Notifications" subtitle="In-app alerts only. Nothing is ever sent to tenants automatically." actions={<><label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={unread} onChange={(e) => { setUnread(e.target.checked); setPage(1); }} />Unread only</label>
        {can('notifications.manage') && <Button variant="secondary" loading={regen.isPending} onClick={() => regen.mutate()}><RefreshCw className="h-4 w-4" />Refresh alerts</Button>}<Button variant="secondary" onClick={() => readAll.mutate()}>Mark all read</Button></>} />
      <Card>{q.isLoading ? <Spinner /> : q.isError ? <ErrorState message={(q.error as Error).message} /> : q.data!.data.length === 0 ? <EmptyState icon={<Bell className="h-8 w-8" />} title="You're all caught up" text="New alerts about overdue rent, expiring contracts, vacancies and backups appear here." /> : <>
        <ul className="divide-y divide-slate-100">{q.data!.data.map((n) => { const [Icon, color] = ICON[n.severity] ?? ICON.INFO;
          return <li key={n.id}><button onClick={async () => { if (!n.read) await api(`/notifications/${n.id}/read`, { method: 'POST' }); refresh(); if (n.link) nav(n.link); }} className={`flex w-full items-start gap-3 p-4 text-left hover:bg-slate-50 ${n.read ? '' : 'bg-indigo-50/40'}`}>
            <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color}`} aria-hidden /><span className="min-w-0 flex-1"><span className={`block ${n.read ? '' : 'font-semibold'}`}>{n.title}</span>{n.body && <span className="block break-words text-sm text-slate-600">{n.body}</span>}<span className="block pt-1 text-xs text-slate-500">{fmtDateTime(n.createdAt)}</span></span>{!n.read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-brand-600" aria-label="Unread" />}</button></li>; })}</ul>
        <Pagination page={page} pageSize={q.data!.pageSize} total={q.data!.total} onPage={setPage} /></>}</Card>
    </>
  );
}
