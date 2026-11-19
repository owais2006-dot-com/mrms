import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ScrollText, ShieldCheck, ShieldAlert } from 'lucide-react';
import { api, type Page } from '../api/client';
import { fmtDateTime, titleCase } from '../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Pagination, Spinner } from '../components/ui';

interface Entry { id: string; occurredAt: string; username: string | null; action: string; module: string; entityType: string | null; entityLabel: string | null; oldValue: unknown; newValue: unknown; reason: string | null; ip: string | null; userAgent: string | null }
const MODULES = ['auth', 'users', 'roles'];

const tone = (a: string) => /FAILED|LOCKED|BLOCKED|REUSE|DELETED|DISABLED/.test(a) ? 'red' : /CREATED|ENABLED|LOGIN$|UNLOCKED/.test(a) ? 'green' : 'blue';

export default function AuditLogs() {
  const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [module, setModule] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const logs = useQuery({ queryKey: ['audit', page, q, module, from, to], queryFn: () => api<Page<Entry>>('/audit-logs', { query: { page, pageSize: 25, q, module, from, to } }), placeholderData: (p) => p });
  const verify = useQuery({ queryKey: ['chain-page'], enabled: false, queryFn: () => api<{ intact: boolean; entries: number; firstBrokenId: string | null }>('/audit-logs/verify') });
  const f = (fn: () => void) => { fn(); setPage(1); };
  return (
    <>
      <PageHeader title="Audit logs" subtitle="A permanent, read-only record of important actions. Entries cannot be edited or deleted." actions={<Button variant="secondary" loading={verify.isFetching} onClick={() => void verify.refetch()}><ShieldCheck className="h-4 w-4" />Verify integrity</Button>} />
      {verify.data && <div role="status" className={`mb-4 flex items-center gap-2 rounded-xl border p-3 text-sm ${verify.data.intact ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
        {verify.data.intact ? <ShieldCheck className="h-4 w-4" aria-hidden /> : <ShieldAlert className="h-4 w-4" aria-hidden />}
        {verify.data.intact ? `All ${verify.data.entries} entries verified. The log has not been altered.` : `Tampering detected starting at entry #${verify.data.firstBrokenId}.`}</div>}
      <Card>
        <div className="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <input aria-label="Search audit log" placeholder="Search user, action, record, reason" value={q} onChange={(e) => f(() => setQ(e.target.value))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
          <select aria-label="Module" value={module} onChange={(e) => f(() => setModule(e.target.value))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm"><option value="">All modules</option>{MODULES.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}</select>
          <input aria-label="From date" type="date" value={from} onChange={(e) => f(() => setFrom(e.target.value))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
          <input aria-label="To date" type="date" value={to} onChange={(e) => f(() => setTo(e.target.value))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
        </div>
        {logs.isLoading ? <Spinner label="Loading audit log…" /> : logs.isError ? <ErrorState message={(logs.error as Error).message} onRetry={() => void logs.refetch()} /> :
          logs.data!.data.length === 0 ? <EmptyState icon={<ScrollText className="h-8 w-8" />} title="No audit entries match" text="Adjust the filters to see more." /> : <>
          <ul className="divide-y divide-slate-100">{logs.data!.data.map((e) => {
            const isOpen = open === e.id; const hasDetail = e.oldValue || e.newValue || e.reason;
            return (
              <li key={e.id} className="p-4">
                <button className="flex w-full items-start gap-3 text-left" onClick={() => setOpen(isOpen ? null : e.id)} aria-expanded={isOpen} disabled={!hasDetail && false}>
                  {isOpen ? <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-slate-400" aria-hidden /> : <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" aria-hidden />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><Badge tone={tone(e.action)}>{titleCase(e.action)}</Badge><span className="text-sm font-medium">{e.username ?? 'system'}</span><span className="text-xs text-slate-500">in {titleCase(e.module)}{e.entityLabel ? ` · ${e.entityLabel}` : ''}</span></div>
                    <p className="mt-1 text-xs text-slate-500">{fmtDateTime(e.occurredAt)}{e.ip ? ` · ${e.ip}` : ''}</p>
                  </div>
                </button>
                {isOpen && <div className="ml-7 mt-3 space-y-3 text-sm">
                  {e.reason && <p><span className="font-medium">Reason:</span> {e.reason}</p>}
                  {e.userAgent && <p className="break-words text-xs text-slate-500">Device: {e.userAgent}</p>}
                  <div className="grid gap-3 md:grid-cols-2">
                    {e.oldValue != null && <div><p className="mb-1 text-xs font-semibold text-slate-500">OLD VALUE</p><pre className="max-h-64 overflow-auto rounded-lg bg-red-50 p-3 text-xs">{JSON.stringify(e.oldValue, null, 2)}</pre></div>}
                    {e.newValue != null && <div><p className="mb-1 text-xs font-semibold text-slate-500">NEW VALUE</p><pre className="max-h-64 overflow-auto rounded-lg bg-emerald-50 p-3 text-xs">{JSON.stringify(e.newValue, null, 2)}</pre></div>}
                  </div>
                  {!hasDetail && <p className="text-slate-500">No additional detail was recorded for this action.</p>}
                </div>}
              </li>);})}</ul>
          <Pagination {...logs.data!} onPage={setPage} /></>}
      </Card>
    </>
  );
}
