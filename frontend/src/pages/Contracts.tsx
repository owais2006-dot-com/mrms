import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FileText } from 'lucide-react';
import { api, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, PageHeader, EmptyState, type Column } from '../components/ui';
import { FilterSelect, FormModal, ListCard, Money, SearchBox, StatusBadge, useSections } from '../components/blocks';
import { fmtDate, todayStr } from '../lib/format';

export const termFields = [
  { name: 'monthlyRent', label: 'Monthly rent', type: 'number' as const, step: '0.01', required: true }, { name: 'securityDeposit', label: 'Security deposit', type: 'number' as const, step: '0.01' }, { name: 'advanceAmount', label: 'Advance rent (received)', type: 'number' as const, step: '0.01' },
  { name: 'rentIncreasePercent', label: 'Annual rent increase %', type: 'number' as const, step: '0.01', hint: 'Applied automatically each interval' }, { name: 'rentIncreaseIntervalMonths', label: 'Increase every (months)', type: 'number' as const },
  { name: 'dueDay', label: 'Rent due day (1–28)', type: 'number' as const, hint: 'Blank = market default' }, { name: 'graceDays', label: 'Grace days', type: 'number' as const, hint: 'Blank = market default' }, { name: 'lateFee', label: 'Late fee', type: 'number' as const, step: '0.01', hint: 'Blank = market default' },
  { name: 'prorationEnabled', label: 'Mid-month rent proration', type: 'checkbox' as const, hint: 'Calculate proportional rent for first month if starting mid-month' },
  { name: 'specialConditions', label: 'Special conditions', type: 'textarea' as const }, { name: 'notes', label: 'Notes', type: 'textarea' as const }];
export const termsBody = (v: any) => ({ monthlyRent: String(v.monthlyRent), securityDeposit: String(v.securityDeposit || '0'), advanceAmount: String(v.advanceAmount || '0'), rentIncreasePercent: Number(v.rentIncreasePercent || 0), rentIncreaseIntervalMonths: Number(v.rentIncreaseIntervalMonths || 12),
  dueDay: v.dueDay === '' ? null : Number(v.dueDay), graceDays: v.graceDays === '' ? null : Number(v.graceDays), lateFee: v.lateFee === '' ? null : String(v.lateFee), prorationEnabled: v.prorationEnabled !== undefined ? Boolean(v.prorationEnabled) : true, specialConditions: v.specialConditions || null, notes: v.notes || null });

export default function Contracts() {
  const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const [params, setParams] = useSearchParams(); const sections = useSections();
  const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [status, setStatus] = useState(params.get('status') ?? ''); const [sec, setSec] = useState(''); const [add, setAdd] = useState(false);
  useEffect(() => { if (params.get('newUnit') || params.get('newTenant')) setAdd(true); }, [params]);
  const f = (fn: () => void) => { fn(); setPage(1); };
  const list = useQuery({ queryKey: ['contracts', page, q, status, sec], queryFn: () => api<Page<any>>('/contracts', { query: { page, pageSize: 20, q, status, sectionId: sec } }), placeholderData: (p) => p });
  const cols: Column<any>[] = [
    { key: 'n', header: 'Contract', primary: true, cell: (c) => <Link to={`/contracts/${c.id}`} className="font-semibold text-brand-700 hover:underline">{c.contractNo}</Link> },
    { key: 't', header: 'Tenant', cell: (c) => <Link to={`/tenants/${c.tenantId}`} className="hover:underline">{c.tenantName}</Link> }, { key: 'u', header: 'Unit', cell: (c) => <Link to={`/units/${c.unitId}`} className="hover:underline">{c.unitCode}</Link> },
    { key: 'p', header: 'Period', cell: (c) => `${fmtDate(c.startDate)} → ${fmtDate(c.endDate)}` }, { key: 'r', header: 'Rent', cell: (c) => <Money v={c.monthlyRent} /> },
    { key: 'l', header: 'Remaining', cell: (c) => (c.effectiveStatus === 'ACTIVE' || c.effectiveStatus === 'EXPIRING_SOON' ? `${c.daysLeft} days` : c.effectiveStatus === 'EXPIRED' ? `Expired ${-c.daysLeft}d ago` : '—') },
    { key: 's', header: 'Status', cell: (c) => <StatusBadge status={c.effectiveStatus} /> }];
  const close = () => { setAdd(false); setParams({}); };
  return (
    <>
      <PageHeader title="Contracts" subtitle="Rental agreements. Renewing or ending a contract never deletes history." actions={can('contracts.manage') && <Button onClick={() => setAdd(true)}><FilePlus2 className="h-4 w-4" />New contract</Button>} />
      <ListCard q={list} columns={cols} rowKey={(c) => c.id} page={page} setPage={setPage} caption="Contracts"
        toolbar={<><div className="w-64"><SearchBox value={q} onChange={(v) => f(() => setQ(v))} placeholder="Contract no, tenant or unit" label="Search contracts" /></div>
          <FilterSelect label="Status" value={status} onChange={(v) => f(() => setStatus(v))}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="EXPIRING_SOON">Expiring soon</option><option value="EXPIRED">Expired</option><option value="RENEWED">Renewed</option><option value="TERMINATED">Terminated</option></FilterSelect>
          <FilterSelect label="Section" value={sec} onChange={(v) => f(() => setSec(v))}><option value="">All sections</option>{sections.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</FilterSelect></>}
        empty={<EmptyState icon={<FileText className="h-8 w-8" />} title="No contracts found" text="Create a contract to assign a tenant to a vacant unit." />} />
      <FormModal open={add} onClose={close} wide title="New contract" submitLabel="Create contract" intro="Creating a contract occupies the unit, starts its rent history and begins monthly rent generation."
        initial={{ tenantId: params.get('newTenant') ?? '', unitId: params.get('newUnit') ?? '', startDate: todayStr(), rentIncreaseIntervalMonths: 12, rentIncreasePercent: 10 }}
        fields={[{ name: 'tenantId', label: 'Tenant', type: 'pick', required: true, pick: { endpoint: '/tenants', params: { status: '' }, label: (t) => t.fullName, sub: (t) => [t.cnic, t.businessName].filter(Boolean).join(' · ') } }, { name: 'unitId', label: 'Vacant unit', type: 'pick', required: true, pick: { endpoint: '/units', params: { status: 'VACANT' }, label: (u) => u.unitCode ?? '', sub: (u) => `${u.typeName} · ${u.sectionName}` } },
          { name: 'startDate', label: 'Start date', type: 'date', required: true }, { name: 'endDate', label: 'End date', type: 'date', required: true }, ...termFields]}
        onSubmit={async (v) => { const c = await api<any>('/contracts', { method: 'POST', body: { tenantId: v.tenantId, unitId: v.unitId, startDate: v.startDate, endDate: v.endDate, ...termsBody(v) } }); toast.success(`Contract ${c.contractNo} created`); close(); void qc.invalidateQueries({ queryKey: ['contracts'] }); void qc.invalidateQueries({ queryKey: ['units'] }); }} />
    </>
  );
}
