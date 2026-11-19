import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, CheckCircle2, Download, DatabaseBackup, History, RotateCcw, ShieldCheck } from 'lucide-react';
import { api, apiBlob, saveBlob, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Card, EmptyState, Modal, PageHeader, type Column } from '../components/ui';
import { FormModal, ListCard, StatusBadge } from '../components/blocks';
import { fmtBytes, fmtDateTime, titleCase } from '../lib/format';

export default function Backups() {
  const { can, logout } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const [page, setPage] = useState(1); const [restore, setRestore] = useState<any>(null); const [vr, setVr] = useState<any>(null); const [busy, setBusy] = useState('');
  const q = useQuery({ queryKey: ['backups', page], queryFn: () => api<Page<any> & { status: any }>('/backups', { query: { page, pageSize: 15 } }), refetchInterval: (s) => (s.state.data?.data.some((b: any) => b.status === 'RUNNING') ? 3000 : 30_000), placeholderData: (p) => p });
  const rs = useQuery({ queryKey: ['restore-status'], queryFn: () => api<any>('/backups/restore-status'), refetchInterval: (s) => (s.state.data?.state === 'running' ? 2000 : false), retry: true });
  const st = q.data?.status; const refresh = () => void qc.invalidateQueries({ queryKey: ['backups'] });
  useEffect(() => { if (rs.data?.state === 'done' || rs.data?.state === 'failed') refresh(); }, [rs.data?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const cols: Column<any>[] = [
    { key: 'd', header: 'Started', primary: true, cell: (b) => <span className="font-medium">{fmtDateTime(b.startedAt)}</span> },
    { key: 'o', header: 'Kind', cell: (b) => (b.operation === 'BACKUP' ? <Badge tone="indigo">{titleCase(b.type ?? 'backup')}</Badge> : <Badge>{titleCase(b.operation)}</Badge>) },
    { key: 's', header: 'Status', cell: (b) => <div><StatusBadge status={b.status} />{b.error && <p className="mt-1 max-w-xs break-words text-xs text-red-600">{b.error}</p>}</div> },
    { key: 'v', header: 'Verified', cell: (b) => (b.operation === 'BACKUP' && b.status === 'SUCCESS' ? (b.verified ? <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-4 w-4" />Yes</span> : 'No') : '—') },
    { key: 'z', header: 'Size', cell: (b) => (b.sizeBytes ? fmtBytes(Number(b.sizeBytes)) : '—') }, { key: 'r', header: 'Second copy', cell: (b) => (b.operation === 'BACKUP' && b.status === 'SUCCESS' ? (b.remote ? 'Yes' : <span className="text-amber-600">Server only</span>) : '—') },
    { key: 'actions', header: 'Actions', cell: (b) => b.operation === 'BACKUP' && b.status === 'SUCCESS' && b.available ? <div className="flex flex-wrap gap-1">
      {can('backups.create') && <Button size="sm" variant="ghost" loading={busy === 'v' + b.id} onClick={async () => { setBusy('v' + b.id); try { setVr(await api('/backups/' + b.id + '/verify', { method: 'POST', body: { deep: true } })); refresh(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); } }}><ShieldCheck className="h-4 w-4" />Verify</Button>}
      {can('backups.download') && <Button size="sm" variant="ghost" onClick={async () => { try { saveBlob(await apiBlob(`/backups/${b.id}/download`), `backup-${b.id}.bak.enc`); } catch (e) { toast.error((e as Error).message); } }}><Download className="h-4 w-4" />Download</Button>}
      {can('backups.restore') && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setRestore(b)}><RotateCcw className="h-4 w-4" />Restore</Button>}</div> : null }];
  return (
    <>
      <PageHeader title="Backups" subtitle="Encrypted, verified backups stored in two places. A backup only counts as successful after it passes verification."
        actions={can('backups.create') && <Button loading={busy === 'new'} onClick={async () => { setBusy('new'); try { await api('/backups', { method: 'POST' }); toast.success('Backup started'); refresh(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); } }}><DatabaseBackup className="h-4 w-4" />Create backup now</Button>} />
      {rs.data && rs.data.state !== 'idle' && <div role="status" className={`mb-4 rounded-xl border p-4 text-sm ${rs.data.state === 'running' ? 'border-amber-300 bg-amber-50 text-amber-900' : rs.data.state === 'done' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}`}>
        {rs.data.state === 'running' ? <><b>Restore in progress:</b> {rs.data.step}… The system is read-only. Do not close this page.</> : rs.data.state === 'done' ? <><b>Restore complete.</b> {rs.data.message} <Button size="sm" className="ml-2" onClick={() => void logout()}>Sign in again</Button></> : <><b>Restore failed:</b> {rs.data.message}</>}</div>}
      {st?.warnings?.map((w: string) => <div key={w} role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800"><AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{w}</div>)}
      {st && <div className="mb-6 grid gap-4 md:grid-cols-3">
        <Card className="p-4"><p className="text-sm text-slate-500">Last verified backup</p>{st.lastSuccessful ? <><p className="mt-1 flex items-center gap-2 text-lg font-semibold text-emerald-700"><CheckCircle2 className="h-5 w-5" aria-hidden />{fmtDateTime(st.lastSuccessful.finishedAt)}</p><p className="text-xs text-slate-500">{titleCase(st.lastSuccessful.type ?? '')} · {fmtBytes(Number(st.lastSuccessful.sizeBytes))}</p></> : <p className="mt-1 text-lg font-semibold text-red-600">No verified backup yet</p>}
          {st.lastAttempt && st.lastAttempt.status === 'FAILED' && <p className="mt-2 text-xs text-red-600">Last attempt FAILED: {st.lastAttempt.error}</p>}</Card>
        <Card className="p-4"><p className="text-sm text-slate-500">Next scheduled ({st.timezone})</p><dl className="mt-1 space-y-0.5 text-sm"><div className="flex justify-between"><dt>Daily</dt><dd className="font-medium">{st.next.daily}</dd></div><div className="flex justify-between"><dt>Weekly</dt><dd className="font-medium">{st.next.weekly}</dd></div><div className="flex justify-between"><dt>Monthly</dt><dd className="font-medium">{st.next.monthly}</dd></div></dl>{!st.schedulerEnabled && <p className="mt-2 text-xs text-red-600">Scheduler is disabled on this server.</p>}</Card>
        <Card className="p-4"><p className="text-sm text-slate-500">Protection</p><ul className="mt-1 space-y-1 text-sm"><li className="flex items-center gap-2">{st.encryptionConfigured ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <AlertOctagon className="h-4 w-4 text-red-600" />}Encrypted (AES-256)</li><li className="flex items-center gap-2">{st.remoteConfigured ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <AlertOctagon className="h-4 w-4 text-red-600" />}Separate second location</li><li className="text-xs text-slate-500">Keep daily {st.retention.dailyDays}d · weekly {st.retention.weeklyWeeks}w · monthly {st.retention.monthlyMonths}m</li></ul></Card></div>}
      <ListCard q={q as any} columns={cols} rowKey={(b) => b.id} page={page} setPage={setPage} caption="Backups" empty={<EmptyState icon={<History className="h-8 w-8" />} title="No backups yet" text="Create the first backup now, then confirm the scheduler is running." />} />
      <FormModal danger open={!!restore} onClose={() => setRestore(null)} title="Restore from backup" submitLabel="Restore this backup" initial={{}}
        intro={restore && <div className="space-y-2"><p className="rounded-lg bg-red-50 p-3 font-medium text-red-800">⚠ All data entered after {fmtDateTime(restore.startedAt)} will be replaced by this backup.</p>
          <ol className="list-decimal space-y-1 pl-5"><li>The backup is verified first.</li><li>A <b>safety backup of the current data</b> is created automatically, so this restore can itself be undone.</li><li>The system becomes read-only while it restores, then everyone must sign in again.</li></ol></div>}
        fields={[{ name: 'confirmText', label: 'Type RESTORE to confirm', required: true, half: false }, { name: 'password', label: 'Your password', type: 'password', required: true, half: false }]}
        onSubmit={async (v) => { await api(`/backups/${restore.id}/restore`, { method: 'POST', body: { confirmText: v.confirmText, password: v.password } }); toast.success('Restore started'); setRestore(null); void rs.refetch(); }} />
      <Modal open={!!vr} onClose={() => setVr(null)} title={vr?.ok ? 'Backup verified' : 'Backup FAILED verification'}>
        {vr && <ul className="space-y-2">{vr.checks.map((c: any) => <li key={c.name} className="flex items-start gap-2 text-sm">{c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}<span><b>{c.name}</b><span className="block text-xs text-slate-500">{c.detail}</span></span></li>)}</ul>}</Modal>
    </>
  );
}
