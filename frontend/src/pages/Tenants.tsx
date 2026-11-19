import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
import { api, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, PageHeader, EmptyState, type Column } from '../components/ui';
import { FilterSelect, FormModal, ListCard, SearchBox, StatusBadge, useSections, type Field } from '../components/blocks';

export const tenantFields: Field[] = [
  { name: 'fullName', label: 'Full name', required: true }, { name: 'fatherHusbandName', label: 'Father / husband name' },
  { name: 'cnic', label: 'CNIC', placeholder: '12345-1234567-1', hint: 'Dashes optional' }, { name: 'phone', label: 'Phone', required: true, placeholder: '0300 1234567' },
  { name: 'altPhone', label: 'Alternate phone' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'businessName', label: 'Business name' }, { name: 'businessType', label: 'Business type' },
  { name: 'address', label: 'Address', type: 'textarea' }, { name: 'emergencyContactName', label: 'Emergency contact name' }, { name: 'emergencyContactPhone', label: 'Emergency contact phone' }, { name: 'notes', label: 'Notes', type: 'textarea' },
];
export const tenantBody = (v: Record<string, any>) => Object.fromEntries(tenantFields.map((f) => [f.name, v[f.name] === '' ? null : v[f.name]]).map(([k, x]) => [k, k === 'fullName' || k === 'phone' ? x ?? '' : x]));

export default function Tenants() {
  const { can } = useAuth(); const toast = useToast(); const nav = useNavigate(); const sections = useSections();
  const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [sec, setSec] = useState(''); const [add, setAdd] = useState(false); const f = (fn: () => void) => { fn(); setPage(1); };
  const list = useQuery({ queryKey: ['tenants', page, q, status, sec], queryFn: () => api<Page<any>>('/tenants', { query: { page, pageSize: 20, q, status, sectionId: sec } }), placeholderData: (p) => p });
  const cols: Column<any>[] = [
    { key: 'n', header: 'Tenant', primary: true, cell: (t) => <div><Link to={`/tenants/${t.id}`} className="font-semibold text-brand-700 hover:underline">{t.fullName}</Link><div className="text-xs text-slate-500">{t.businessName ?? '—'}</div></div> },
    { key: 'u', header: 'Unit(s)', cell: (t) => t.currentUnits.length ? t.currentUnits.map((x: any) => <Link key={x.unitId} to={`/units/${x.unitId}`} className="mr-2 text-brand-700 hover:underline">{x.unitCode}</Link>) : '—' },
    { key: 'c', header: 'CNIC', cell: (t) => t.cnic ?? '—' }, { key: 'p', header: 'Phone', cell: (t) => t.phone }, { key: 's', header: 'Status', cell: (t) => <StatusBadge status={t.status} /> },
  ];
  return (
    <>
      <PageHeader title="Tenants" subtitle="People and businesses renting units. Former tenants keep their full history." actions={can('tenants.manage') && <Button onClick={() => setAdd(true)}><Plus className="h-4 w-4" />Add tenant</Button>} />
      <ListCard q={list} columns={cols} rowKey={(t) => t.id} page={page} setPage={setPage} caption="Tenants"
        toolbar={<><div className="w-72"><SearchBox value={q} onChange={(v) => f(() => setQ(v))} placeholder="Name, CNIC, phone, unit or business" label="Search tenants" /></div>
          <FilterSelect label="Status" value={status} onChange={(v) => f(() => setStatus(v))}><option value="">Active & former</option><option value="ACTIVE">Active</option><option value="FORMER">Former</option><option value="ARCHIVED">Archived</option></FilterSelect>
          <FilterSelect label="Section" value={sec} onChange={(v) => f(() => setSec(v))}><option value="">All sections</option>{sections.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</FilterSelect></>}
        empty={<EmptyState icon={<Users className="h-8 w-8" />} title="No tenants found" text={q ? 'Try a different search.' : 'Add your first tenant to get started.'} action={can('tenants.manage') ? <Button onClick={() => setAdd(true)}><Plus className="h-4 w-4" />Add tenant</Button> : undefined} />} />
      <FormModal open={add} onClose={() => setAdd(false)} wide title="Add tenant" fields={tenantFields} submitLabel="Create tenant"
        onSubmit={async (v) => { const t = await api<any>('/tenants', { method: 'POST', body: tenantBody(v) }); toast.success('Tenant created'); setAdd(false); nav(`/tenants/${t.id}`); }} />
    </>
  );
}
