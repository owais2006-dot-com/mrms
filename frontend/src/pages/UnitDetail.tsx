import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, FilePlus2, Pencil, TrendingUp, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, Card, EmptyState, ErrorState, PageHeader, ResponsiveTable, Spinner } from '../components/ui';
import { Detail, DocumentsPanel, FormModal, HistoryPanel, Money, StatusBadge, Tabs, useReasonAction } from '../components/blocks';
import { fmtDate } from '../lib/format';

export default function UnitDetail() {
  const { id } = useParams(); const nav = useNavigate(); const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const [tab, setTab] = useState('occupancy'); const [modal, setModal] = useState<'edit' | 'rent' | null>(null);
  const q = useQuery({ queryKey: ['unit', id], queryFn: () => api<any>(`/units/${id}`) }); const refresh = () => { void qc.invalidateQueries({ queryKey: ['unit', id] }); void qc.invalidateQueries({ queryKey: ['units'] }); };
  const del = useReasonAction((reason) => api(`/units/${id}`, { method: 'DELETE', body: { reason } }), 'Unit deleted (see Recycle Bin)', () => nav('/units'));
  if (q.isLoading) return <Spinner />; if (q.isError) return <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />;
  const u = q.data; const manage = can('units.manage'); const occupied = u.status === 'OCCUPIED';
  const nextFirst = (() => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); })();
  return (
    <>
      <Link to={`/sections/${u.sectionId}`} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" />{u.sectionName}</Link>
      <PageHeader title={u.unitCode} subtitle={`${u.typeName} in ${u.sectionName}`} actions={<>
        {u.status === 'VACANT' && can('contracts.manage') && <Link to={`/contracts?newUnit=${u.id}`} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-700"><FilePlus2 className="h-4 w-4" />New contract</Link>}
        {can('rent.adjust') && <Button variant="secondary" onClick={() => setModal('rent')}><TrendingUp className="h-4 w-4" />Change rent</Button>}
        {manage && !occupied && <Button variant="secondary" onClick={() => setModal('edit')}><Pencil className="h-4 w-4" />Edit</Button>}
        {manage && !occupied && <><Button variant="secondary" onClick={async () => { try { await api(`/units/${id}/archive`, { method: 'POST' }); toast.success('Unit archived'); refresh(); } catch (e) { toast.error((e as Error).message); } }}><Archive className="h-4 w-4" />Archive</Button><Button variant="ghost" className="text-red-600" onClick={() => del.open()}><Trash2 className="h-4 w-4" />Delete</Button></>}</>} />
      <Card className="mb-6 p-5"><dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Detail label="Status"><StatusBadge status={u.status} /></Detail><Detail label="Current tenant">{u.tenantId ? <Link className="text-brand-700 hover:underline" to={`/tenants/${u.tenantId}`}>{u.tenantName}</Link> : null}</Detail>
        <Detail label="Current rent">{u.currentRent ? <Money v={u.currentRent} /> : null}</Detail><Detail label="Expected rent (if vacant)"><Money v={u.defaultRent} /></Detail>
        <Detail label="Area">{u.areaSqft ? `${Number(u.areaSqft)} sq ft` : null}</Detail><Detail label="Floor / location">{u.floorLocation}</Detail>
        <Detail label="Active contract">{u.contractId ? <Link className="text-brand-700 hover:underline" to={`/contracts/${u.contractId}`}>{u.contractNo}</Link> : null}</Detail><Detail label="Notes">{u.notes}</Detail></dl></Card>
      <Tabs tabs={[{ id: 'occupancy', label: 'Tenant history', count: u.occupancyHistory.length }, { id: 'rent', label: 'Rent history', count: u.rentHistory.length }, { id: 'contracts', label: 'Contracts', count: u.contracts.length }, { id: 'docs', label: 'Documents' }, { id: 'history', label: 'Activity' }]} value={tab} onChange={setTab} />
      <Card>{tab === 'occupancy' ? (u.occupancyHistory.length ? <ResponsiveTable caption="Tenant history" rows={u.occupancyHistory} rowKey={(r: any) => r.id} columns={[{ key: 't', header: 'Tenant', primary: true, cell: (r: any) => <Link className="text-brand-700 hover:underline" to={`/tenants/${r.tenantId}`}>{r.tenantName}</Link> }, { key: 'b', header: 'Business', cell: (r: any) => r.businessName ?? '—' }, { key: 'c', header: 'Contract', cell: (r: any) => r.contractNo ?? '—' }, { key: 's', header: 'From', cell: (r: any) => fmtDate(r.startDate) }, { key: 'e', header: 'To', cell: (r: any) => (r.endDate ? fmtDate(r.endDate) : 'Present') }]} /> : <EmptyState title="Never occupied" text="No tenant has rented this unit yet." />)
        : tab === 'rent' ? (u.rentHistory.length ? <ResponsiveTable caption="Rent history" rows={u.rentHistory} rowKey={(r: any) => r.id} columns={[{ key: 'r', header: 'Monthly rent', primary: true, cell: (r: any) => <Money v={r.monthlyRent} className="font-semibold" /> }, { key: 'f', header: 'From', cell: (r: any) => fmtDate(r.effectiveFrom) }, { key: 't', header: 'To', cell: (r: any) => (r.effectiveTo ? fmtDate(r.effectiveTo) : 'Current') }, { key: 'why', header: 'Reason', cell: (r: any) => r.reason ?? '—' }]} /> : <EmptyState title="No rent history" text="Rent history starts when a contract is created." />)
        : tab === 'contracts' ? (u.contracts.length ? <ResponsiveTable caption="Contracts" rows={u.contracts} rowKey={(r: any) => r.id} columns={[{ key: 'n', header: 'Contract', primary: true, cell: (r: any) => <Link className="text-brand-700 hover:underline" to={`/contracts/${r.id}`}>{r.contractNo}</Link> }, { key: 't', header: 'Tenant', cell: (r: any) => r.tenantName }, { key: 'p', header: 'Period', cell: (r: any) => `${fmtDate(r.startDate)} → ${fmtDate(r.endDate)}` }, { key: 'r', header: 'Rent', cell: (r: any) => <Money v={r.monthlyRent} /> }, { key: 's', header: 'Status', cell: (r: any) => <StatusBadge status={r.status} /> }]} /> : <EmptyState title="No contracts" />)
        : tab === 'docs' ? <div className="p-4"><DocumentsPanel entityType="UNIT" entityId={id!} canUpload={manage} /></div> : <div className="p-4"><HistoryPanel type="unit" id={id!} /></div>}</Card>
      <FormModal open={modal === 'edit'} onClose={() => setModal(null)} title="Edit unit" initial={{ unitNumber: u.unitNumber, unitCode: u.unitCode, floorLocation: u.floorLocation ?? '', areaSqft: u.areaSqft ?? '', defaultRent: u.defaultRent, notes: u.notes ?? '', status: u.status }}
        fields={[{ name: 'unitNumber', label: 'Number' }, { name: 'unitCode', label: 'Unit code', hint: 'Changing the code is allowed and recorded in the audit log' }, { name: 'floorLocation', label: 'Floor / location' }, { name: 'areaSqft', label: 'Area (sq ft)', type: 'number', step: '0.01' }, { name: 'defaultRent', label: 'Expected monthly rent', type: 'number', step: '0.01' },
          { name: 'status', label: 'Status', type: 'select', options: [{ value: 'VACANT', label: 'Vacant' }, { value: 'RESERVED', label: 'Reserved' }, { value: 'UNDER_MAINTENANCE', label: 'Under maintenance' }] }, { name: 'notes', label: 'Notes', type: 'textarea' }]}
        onSubmit={async (v) => { await api(`/units/${id}`, { method: 'PATCH', body: { unitNumber: v.unitNumber, unitCode: v.unitCode, floorLocation: v.floorLocation || null, areaSqft: v.areaSqft === '' ? null : Number(v.areaSqft), defaultRent: String(v.defaultRent || '0'), notes: v.notes || null, status: occupied ? undefined : v.status } }); toast.success('Unit updated'); setModal(null); refresh(); }} />
      <FormModal open={modal === 'rent'} onClose={() => setModal(null)} title="Change rent" initial={{ effectiveFrom: nextFirst }} submitLabel="Apply new rent" intro="The previous rent is kept in the rent history. Months already billed are not changed."
        fields={[{ name: 'newRent', label: 'New monthly rent', type: 'number', step: '0.01', required: true }, { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true, hint: 'Must be the 1st of a month' }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        onSubmit={async (v) => { await api('/rent/change', { method: 'POST', body: { unitId: id, newRent: String(v.newRent), effectiveFrom: v.effectiveFrom, reason: v.reason } }); toast.success('Rent changed'); setModal(null); refresh(); }} />
      {del.dialog({ title: 'Delete unit', message: 'The unit is moved to the Recycle Bin. Units that are occupied cannot be deleted.', confirmLabel: 'Delete unit' })}
    </>
  );
}
