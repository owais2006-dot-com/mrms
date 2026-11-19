import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Trash, Trash2 } from 'lucide-react';
import { api, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, EmptyState, PageHeader, type Column } from '../components/ui';
import { FilterSelect, FormModal, ListCard, SearchBox, StatusBadge } from '../components/blocks';
import { fmtDateTime, titleCase } from '../lib/format';

export default function RecycleBin() {
  const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [type, setType] = useState(''); const [state, setState] = useState('all'); const [purge, setPurge] = useState<any>(null); const f = (fn: () => void) => { fn(); setPage(1); };
  const list = useQuery({ queryKey: ['recycle', page, q, type, state], queryFn: () => api<Page<any>>('/recycle-bin', { query: { page, pageSize: 20, q, type, state } }), placeholderData: (p) => p });
  const refresh = () => { void qc.invalidateQueries(); };
  const cols: Column<any>[] = [
    { key: 'l', header: 'Record', primary: true, cell: (r) => <span className="font-medium">{r.label}</span> }, { key: 't', header: 'Type', cell: (r) => <Badge tone="indigo">{titleCase(r.type)}</Badge> }, { key: 's', header: 'State', cell: (r) => <StatusBadge status={r.recordStatus} /> },
    { key: 'by', header: 'Deleted by', cell: (r) => r.deletedByName ?? '—' }, { key: 'd', header: 'Date', cell: (r) => fmtDateTime(r.occurredAt) }, { key: 'w', header: 'Reason', cell: (r) => r.reason ?? '—' },
    { key: 'actions', header: 'Actions', cell: (r) => <div className="flex flex-wrap gap-1">{can('recycle.restore') && <Button size="sm" variant="secondary" onClick={async () => { try { const x = await api<any>(`/recycle-bin/${r.type}/${r.id}/restore`, { method: 'POST' }); toast.success(x.note ?? `${r.label} restored`); refresh(); } catch (e) { toast.error((e as Error).message); } }}><RotateCcw className="h-4 w-4" />Restore</Button>}
      {can('recycle.purge') && r.purgeable && r.recordStatus === 'DELETED' && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setPurge(r)}><Trash2 className="h-4 w-4" />Delete forever</Button>}</div> },
  ];
  return (
    <>
      <PageHeader title="Recycle Bin" subtitle="Deleted and archived records are kept here. Payments, receipts, rent records and audit logs are never deletable." />
      <ListCard q={list} columns={cols} rowKey={(r) => r.type + r.id} page={page} setPage={setPage} caption="Recycle bin"
        toolbar={<><div className="w-64"><SearchBox value={q} onChange={(v) => f(() => setQ(v))} placeholder="Search deleted records" label="Search recycle bin" /></div>
          <FilterSelect label="Type" value={type} onChange={(v) => f(() => setType(v))}><option value="">All types</option>{['SECTION', 'UNIT', 'TENANT', 'CONTRACT', 'DOCUMENT', 'USER'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</FilterSelect>
          <FilterSelect label="State" value={state} onChange={(v) => f(() => setState(v))}><option value="all">Deleted & archived</option><option value="deleted">Deleted only</option><option value="archived">Archived only</option></FilterSelect></>}
        empty={<EmptyState icon={<Trash className="h-8 w-8" />} title="The recycle bin is empty" text="Deleted records will appear here and can be restored." />} />
      <FormModal danger open={!!purge} onClose={() => setPurge(null)} title="Permanently delete" submitLabel="Delete permanently" initial={{}}
        intro={purge && <div className="space-y-2"><p className="rounded-lg bg-red-50 p-3 font-medium text-red-800">⚠ This cannot be undone. “{purge.label}” will be erased from the system (it will remain only in older backups).</p><p>Records that have contracts, rent or payment history cannot be deleted at all.</p></div>}
        fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }, { name: 'confirmText', label: 'Type PERMANENTLY DELETE to confirm', required: true, half: false }, { name: 'password', label: 'Your password', type: 'password', required: true, half: false }]}
        onSubmit={async (v) => { await api(`/recycle-bin/${purge.type}/${purge.id}/purge`, { method: 'POST', body: { reason: v.reason, confirmText: v.confirmText, password: v.password } }); toast.success('Permanently deleted'); setPurge(null); refresh(); }} />
    </>
  );
}
