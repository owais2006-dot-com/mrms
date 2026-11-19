import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from '../components/ui';
import { FormModal, Money, MonthInput, useReasonAction } from '../components/blocks';
import { thisMonth } from '../lib/format';

export const sectionFields = [{ name: 'code', label: 'Code', required: true, hint: 'Short letters/numbers, e.g. A' }, { name: 'name', label: 'Name', required: true }, { name: 'description', label: 'Description', type: 'textarea' as const }];

export default function Sections() {
  const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const [month, setMonth] = useState(thisMonth()); const [archived, setArchived] = useState(false);
  const [edit, setEdit] = useState<any | 'new' | null>(null);
  const q = useQuery({ queryKey: ['sections', month, archived], queryFn: () => api<any[]>('/sections', { query: { month, includeArchived: String(archived) } }) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['sections'] }); void qc.invalidateQueries({ queryKey: ['sections-lite'] }); };
  const del = useReasonAction((reason, s) => api(`/sections/${s.id}`, { method: 'DELETE', body: { reason } }), 'Section deleted (see Recycle Bin)', refresh);
  const manage = can('sections.manage');
  return (
    <>
      <PageHeader title="Sections" subtitle="Each section's units, occupancy and rent for the selected month." actions={<><MonthInput value={month} onChange={setMonth} />{manage && <Button onClick={() => setEdit('new')}><Plus className="h-4 w-4" />Add section</Button>}</>} />
      <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} className="h-4 w-4" />Show archived sections</label>
      {q.isLoading ? <Spinner /> : q.isError ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : q.data!.length === 0 ? <Card><EmptyState icon={<Layers className="h-8 w-8" />} title="No sections yet" text="Create your first section, then generate its shops and stalls." action={manage ? <Button onClick={() => setEdit('new')}><Plus className="h-4 w-4" />Add section</Button> : undefined} /></Card> :
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{q.data!.map((s) => (
          <Card key={s.id} className="flex flex-col p-5">
            <div className="flex items-start justify-between"><div><Link to={`/sections/${s.id}`} className="text-lg font-semibold hover:text-brand-700">{s.name}</Link><p className="text-xs text-slate-500">Code {s.code}</p></div>{s.recordStatus === 'ARCHIVED' && <Badge>Archived</Badge>}</div>
            <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              <div><dt className="text-xs text-slate-500">Total units</dt><dd className="font-semibold">{s.totalUnits}</dd></div><div><dt className="text-xs text-slate-500">Shops / stalls</dt><dd className="font-semibold">{s.shops} / {s.stalls}</dd></div>
              <div><dt className="text-xs text-slate-500">Occupied</dt><dd className="font-semibold text-emerald-700">{s.occupied}</dd></div><div><dt className="text-xs text-slate-500">Vacant</dt><dd className="font-semibold text-amber-600">{s.vacant}</dd></div>
              <div className="col-span-2 border-t border-slate-100 pt-2"><dt className="text-xs text-slate-500">Expected / collected / pending</dt><dd className="text-sm"><Money v={s.expectedRent} /> · <Money v={s.collectedRent} className="text-emerald-700" /> · <Money v={s.pendingRent} className="text-amber-600" /></dd></div></dl>
            <div className="mt-4 flex flex-wrap gap-1 border-t border-slate-100 pt-3"><Link to={`/sections/${s.id}`} className="rounded-lg px-3 py-1.5 text-sm text-brand-700 hover:bg-brand-50">Open</Link>
              {manage && <><Button variant="ghost" size="sm" onClick={() => setEdit(s)}><Pencil className="h-4 w-4" />Edit</Button>
                <Button variant="ghost" size="sm" onClick={async () => { try { await api(`/sections/${s.id}/${s.recordStatus === 'ARCHIVED' ? 'unarchive' : 'archive'}`, { method: 'POST' }); toast.success(s.recordStatus === 'ARCHIVED' ? 'Section restored' : 'Section archived'); refresh(); } catch (e) { toast.error((e as Error).message); } }}><Archive className="h-4 w-4" />{s.recordStatus === 'ARCHIVED' ? 'Unarchive' : 'Archive'}</Button>
                <Button variant="ghost" size="sm" className="text-red-600" onClick={() => del.open(s)}><Trash2 className="h-4 w-4" />Delete</Button></>}</div>
          </Card>))}</div>}
      <FormModal open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'Add section' : 'Edit section'} fields={sectionFields} initial={edit === 'new' ? {} : edit ?? {}} submitLabel={edit === 'new' ? 'Create section' : 'Save changes'}
        onSubmit={async (v) => { const body = { code: v.code, name: v.name, description: v.description || null }; await (edit === 'new' ? api('/sections', { method: 'POST', body }) : api(`/sections/${edit.id}`, { method: 'PATCH', body })); toast.success('Section saved'); setEdit(null); refresh(); }} />
      {del.dialog({ title: 'Delete section', message: 'The section is moved to the Recycle Bin. A section can only be deleted when it has no units.', confirmLabel: 'Delete section' })}
    </>
  );
}
