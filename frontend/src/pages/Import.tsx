import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, Undo2 } from 'lucide-react';
import { api, apiBlob, saveBlob, type Page } from '../api/client';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Card, EmptyState, PageHeader, SelectField, ResponsiveTable, Pagination } from '../components/ui';
import { FormModal, Stat, StatusBadge, Tabs } from '../components/blocks';
import { fmtDateTime } from '../lib/format';

export default function Import() {
  const toast = useToast(); const qc = useQueryClient(); const file = useRef<HTMLInputElement>(null); const [entity, setEntity] = useState('TENANTS'); const [job, setJob] = useState<any>(null); const [busy, setBusy] = useState(''); const [tab, setTab] = useState(''); const [page, setPage] = useState(1); const [rb, setRb] = useState<any>(null);
  const jobs = useQuery({ queryKey: ['import-jobs'], queryFn: () => api<any[]>('/imports/jobs') });
  const rows = useQuery({ queryKey: ['import-rows', job?.id, tab, page], enabled: !!job, queryFn: () => api<any>(`/imports/jobs/${job.id}`, { query: { status: tab, page, pageSize: 25 } }) });
  const upload = async (f: File) => { setBusy('up'); try { const fd = new FormData(); fd.append('file', f); const r = await api<any>(`/imports/jobs/${entity}`, { method: 'POST', body: fd }); setJob(r); setTab(''); setPage(1); void qc.invalidateQueries({ queryKey: ['import-jobs'] }); } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); if (file.current) file.current.value = ''; } };
  const commit = async () => { setBusy('commit'); try { const r = await api<any>(`/imports/jobs/${job.id}/commit`, { method: 'POST' }); toast.success(`Imported ${r.created} record(s). Skipped ${r.skippedErrors} with errors and ${r.skippedDuplicates} duplicates.`); setJob(null); void qc.invalidateQueries(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); } };
  return (
    <>
      <PageHeader title="Import data" subtitle="Bring in existing tenants and units from Excel or CSV. Nothing is saved until you review and confirm." />
      <Card className="mb-6 p-5"><div className="flex flex-wrap items-end gap-3"><div className="w-56"><SelectField label="What are you importing?" value={entity} onChange={(e) => { setEntity(e.target.value); setJob(null); }}><option value="TENANTS">Tenants</option><option value="UNITS">Units</option></SelectField></div>
        <Button variant="secondary" onClick={async () => saveBlob(await apiBlob(`/imports/template/${entity.toLowerCase()}`), `${entity.toLowerCase()}-template.csv`)}><Download className="h-4 w-4" />Download template</Button>
        <input ref={file} type="file" accept=".csv,.xlsx" className="sr-only" aria-label="Choose import file" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /><Button loading={busy === 'up'} onClick={() => file.current?.click()}><FileUp className="h-4 w-4" />Choose file & preview</Button></div>
        <p className="mt-3 text-xs text-slate-500">.csv or .xlsx · max 5 MB / 5,000 rows · the first row must contain the column names from the template. Existing records are never overwritten: duplicates are skipped.</p></Card>
      {job && <Card className="mb-6"><div className="border-b border-slate-200 p-4"><h2 className="font-semibold">Preview — nothing imported yet</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4"><Stat label="Rows" value={job.total} /><Stat label="Ready to import" value={job.valid} tone="green" /><Stat label="Errors" value={job.error} tone={job.error ? 'red' : undefined} /><Stat label="Duplicates (skipped)" value={job.duplicate} tone={job.duplicate ? 'amber' : undefined} /></div></div>
        <div className="px-4 pt-4"><Tabs value={tab} onChange={(t) => { setTab(t); setPage(1); }} tabs={[{ id: '', label: 'All rows' }, { id: 'ERROR', label: 'Errors' }, { id: 'DUPLICATE', label: 'Duplicates' }, { id: 'VALID', label: 'Ready' }]} /></div>
        {rows.data && <><ResponsiveTable caption="Import preview" rows={rows.data.data} rowKey={(r: any) => String(r.row)} columns={[{ key: 'n', header: 'Row', primary: true, cell: (r: any) => `Row ${r.row}` }, { key: 's', header: 'Result', cell: (r: any) => <StatusBadge status={r.status} /> }, { key: 'd', header: 'Data', cell: (r: any) => <span className="text-xs text-slate-600">{Object.values(r.raw).filter(Boolean).slice(0, 4).join(' · ')}</span> }, { key: 'e', header: 'Problems', cell: (r: any) => (r.errors ? <span className="text-xs text-red-600">{r.errors.join('; ')}</span> : '—') }]} />
          <Pagination page={page} pageSize={rows.data.pageSize} total={rows.data.total} onPage={setPage} /></>}
        <div className="flex justify-end gap-2 border-t border-slate-200 p-4"><Button variant="secondary" onClick={() => setJob(null)}>Discard</Button><Button loading={busy === 'commit'} disabled={!job.valid} onClick={commit}>Import {job.valid} record{job.valid === 1 ? '' : 's'}</Button></div></Card>}
      <h2 className="mb-3 font-semibold">Recent imports</h2>
      <Card>{!jobs.data?.length ? <EmptyState title="No imports yet" /> : <ResponsiveTable caption="Recent imports" rows={jobs.data} rowKey={(j: any) => j.id} columns={[{ key: 'f', header: 'File', primary: true, cell: (j: any) => <div><p className="font-medium">{j.filename}</p><p className="text-xs text-slate-500">{fmtDateTime(j.createdAt)} · {j.createdByName}</p></div> }, { key: 'e', header: 'Type', cell: (j: any) => <Badge tone="indigo">{j.entity}</Badge> }, { key: 'r', header: 'Rows', cell: (j: any) => `${j.valid} ready / ${j.errors} errors / ${j.duplicates} duplicates` }, { key: 's', header: 'Status', cell: (j: any) => <StatusBadge status={j.status} /> },
          { key: 'actions', header: 'Actions', cell: (j: any) => (j.status === 'COMMITTED' ? <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setRb(j)}><Undo2 className="h-4 w-4" />Undo import</Button> : null) }]} />}</Card>
      <FormModal danger open={!!rb} onClose={() => setRb(null)} title="Undo import" submitLabel="Undo import" initial={{}} intro="The imported records move to the Recycle Bin. This is blocked if any of them already has contracts."
        fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]} onSubmit={async (v) => { await api(`/imports/jobs/${rb.id}/rollback`, { method: 'POST', body: { reason: v.reason } }); toast.success('Import undone'); setRb(null); void qc.invalidateQueries(); }} />
    </>
  );
}
