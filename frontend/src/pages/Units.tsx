import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DoorOpen, Layers3, Plus } from 'lucide-react';
import { api, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Card, EmptyState, PageHeader, type Column } from '../components/ui';
import { FilterSelect, FormModal, ListCard, Money, SearchBox, StatusBadge, useSections, useUnitTypes } from '../components/blocks';

const STATUSES = ['VACANT', 'OCCUPIED', 'RESERVED', 'UNDER_MAINTENANCE'];

export function UnitsTable({ sectionId, vacantOnly }: { sectionId?: string; vacantOnly?: boolean }) {
  const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [sec, setSec] = useState(sectionId ?? ''); const [type, setType] = useState(''); const [status, setStatus] = useState(vacantOnly ? 'VACANT' : '');
  const sections = useSections(); const types = useUnitTypes(); const f = (fn: () => void) => { fn(); setPage(1); };
  const list = useQuery({ queryKey: ['units', page, q, sec, type, status], queryFn: () => api<Page<any>>('/units', { query: { page, pageSize: 20, q, sectionId: sec, unitTypeId: type, status } }), placeholderData: (p) => p });
  const cols: Column<any>[] = [
    { key: 'unit', header: 'Unit', primary: true, cell: (u) => <Link to={`/units/${u.id}`} className="font-semibold text-brand-700 hover:underline">{u.unitCode}</Link> },
    { key: 'section', header: 'Section', cell: (u) => u.sectionName }, { key: 'type', header: 'Type', cell: (u) => u.typeName },
    { key: 'area', header: 'Area', cell: (u) => (u.areaSqft ? `${Number(u.areaSqft)} sq ft` : '—') },
    { key: 'rent', header: 'Rent', cell: (u: any) => <Money v={u.currentRent ?? u.defaultRent} /> },
    { key: 'status', header: 'Status', cell: (u) => <StatusBadge status={u.status} /> },
    { key: 'tenant', header: 'Tenant', cell: (u) => (u.tenantId ? <Link to={`/tenants/${u.tenantId}`} className="hover:underline">{u.tenantName}</Link> : '—') },
  ];
  return (
    <ListCard q={list} columns={cols} rowKey={(u) => u.id} page={page} setPage={setPage} caption="Units"
      toolbar={<><div className="w-64"><SearchBox value={q} onChange={(v) => f(() => setQ(v))} placeholder="Unit, tenant or business" label="Search units" /></div>
        {!sectionId && <FilterSelect label="Section" value={sec} onChange={(v) => f(() => setSec(v))}><option value="">All sections</option>{sections.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</FilterSelect>}
        <FilterSelect label="Unit type" value={type} onChange={(v) => f(() => setType(v))}><option value="">Shops & stalls</option>{types.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</FilterSelect>
        {!vacantOnly && <FilterSelect label="Status" value={status} onChange={(v) => f(() => setStatus(v))}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ').toLowerCase()}</option>)}</FilterSelect>}</>}
      empty={<EmptyState icon={<DoorOpen className="h-8 w-8" />} title={vacantOnly ? 'No vacant units 🎉' : 'No units found'} text={vacantOnly ? 'Every unit matching these filters is occupied.' : 'Adjust the filters or add units to this market.'} />} />
  );
}

export function useUnitForms() {
  const sections = useSections(); const types = useUnitTypes(); const toast = useToast(); const qc = useQueryClient();
  const sOpts = sections.data?.map((s) => ({ value: s.id, label: s.name })) ?? []; const tOpts = types.data?.filter((t) => t.isActive).map((t) => ({ value: t.id, label: `${t.name} (${t.codePrefix})` })) ?? [];
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['units'] }); void qc.invalidateQueries({ queryKey: ['sections'] }); };
  const addFields = [{ name: 'sectionId', label: 'Section', type: 'select' as const, options: sOpts, required: true }, { name: 'unitTypeId', label: 'Type', type: 'select' as const, options: tOpts, required: true },
    { name: 'unitNumber', label: 'Number', required: true, hint: 'e.g. 01 → code A-S01' }, { name: 'unitCode', label: 'Custom code (optional)', hint: 'Leave blank to use the standard code' },
    { name: 'floorLocation', label: 'Floor / location' }, { name: 'areaSqft', label: 'Area (sq ft)', type: 'number' as const, step: '0.01' }, { name: 'defaultRent', label: 'Expected monthly rent', type: 'number' as const, step: '0.01' }, { name: 'notes', label: 'Notes', type: 'textarea' as const }];
  const bulkFields = [{ name: 'sectionId', label: 'Section', type: 'select' as const, options: sOpts, required: true }, { name: 'unitTypeId', label: 'Type', type: 'select' as const, options: tOpts, required: true },
    { name: 'count', label: 'How many units', type: 'number' as const, required: true, hint: 'e.g. 20 → S01 … S20' }, { name: 'startAt', label: 'Start at number', type: 'number' as const }, { name: 'defaultRent', label: 'Expected monthly rent', type: 'number' as const, step: '0.01' }, { name: 'areaSqft', label: 'Area (sq ft)', type: 'number' as const, step: '0.01' }];
  const num = (v: any) => (v === '' || v === undefined ? undefined : Number(v));
  return { addFields, bulkFields, refresh, toast,
    createUnit: async (v: any) => { await api('/units', { method: 'POST', body: { sectionId: v.sectionId, unitTypeId: v.unitTypeId, unitNumber: v.unitNumber, unitCode: v.unitCode || undefined, floorLocation: v.floorLocation || null, areaSqft: num(v.areaSqft) ?? null, defaultRent: String(v.defaultRent || '0'), notes: v.notes || null } }); toast.success('Unit created'); refresh(); },
    bulk: async (v: any) => { const r = await api<any>('/units/bulk', { method: 'POST', body: { sectionId: v.sectionId, unitTypeId: v.unitTypeId, count: Number(v.count), startAt: num(v.startAt) ?? 1, defaultRent: String(v.defaultRent || '0'), areaSqft: num(v.areaSqft) } }); toast.success(`Created ${r.count} units (${r.first} … ${r.last})`); refresh(); } };
}

export default function Units() {
  const { can } = useAuth(); const [modal, setModal] = useState<'add' | 'bulk' | null>(null); const F = useUnitForms();
  return (
    <>
      <PageHeader title="Units" subtitle="Every shop, stall and other rentable unit." actions={can('units.manage') && <><Button variant="secondary" onClick={() => setModal('bulk')}><Layers3 className="h-4 w-4" />Bulk generate</Button><Button onClick={() => setModal('add')}><Plus className="h-4 w-4" />Add unit</Button></>} />
      <UnitsTable />
      <FormModal open={modal === 'add'} onClose={() => setModal(null)} title="Add unit" fields={F.addFields} submitLabel="Create unit" onSubmit={async (v) => { await F.createUnit(v); setModal(null); }} />
      <FormModal open={modal === 'bulk'} onClose={() => setModal(null)} title="Generate units in bulk" fields={F.bulkFields} initial={{ count: 20, startAt: 1 }} submitLabel="Generate units" intro="Creates numbered units in one step (e.g. A-S01 to A-S20). If any code already exists, nothing is created." onSubmit={async (v) => { await F.bulk(v); setModal(null); }} />
    </>
  );
}

/** Vacant units grouped by section, with the same filters. */
export function VacantUnits() {
  const [sec, setSec] = useState(''); const [type, setType] = useState(''); const [min, setMin] = useState(''); const [max, setMax] = useState(''); const [area, setArea] = useState(''); const sections = useSections(); const types = useUnitTypes();
  const q = useQuery({ queryKey: ['vacant', sec, type, min, max, area], queryFn: () => api<Page<any>>('/units', { query: { status: 'VACANT', pageSize: 100, sectionId: sec, unitTypeId: type, minRent: min, maxRent: max, minArea: area } }) });
  const groups = (q.data?.data ?? []).reduce<Record<string, any[]>>((a, u) => { (a[u.sectionName] ??= []).push(u); return a; }, {});
  return (
    <>
      <PageHeader title="Vacant units" subtitle={q.data ? `${q.data.total} unit${q.data.total === 1 ? '' : 's'} available to rent` : undefined} />
      <Card className="mb-4 flex flex-wrap items-center gap-3 p-4">
        <FilterSelect label="Section" value={sec} onChange={setSec}><option value="">All sections</option>{sections.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</FilterSelect>
        <FilterSelect label="Unit type" value={type} onChange={setType}><option value="">Shops & stalls</option>{types.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</FilterSelect>
        <input aria-label="Minimum rent" type="number" placeholder="Min rent" value={min} onChange={(e) => setMin(e.target.value)} className="w-28 rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
        <input aria-label="Maximum rent" type="number" placeholder="Max rent" value={max} onChange={(e) => setMax(e.target.value)} className="w-28 rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
        <input aria-label="Minimum area" type="number" placeholder="Min sq ft" value={area} onChange={(e) => setArea(e.target.value)} className="w-28 rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
      </Card>
      {q.isLoading ? <p className="py-10 text-center text-slate-500">Loading…</p> : q.data!.total === 0 ? <Card><EmptyState icon={<DoorOpen className="h-8 w-8" />} title="No vacant units 🎉" text="Every unit matching these filters is occupied." /></Card> :
        <div className="space-y-4">{Object.entries(groups).map(([name, units]) => (
          <Card key={name} className="p-4"><h2 className="mb-3 flex items-center gap-2 font-semibold">{name} <Badge tone="blue">{units.length} vacant</Badge></h2>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{units.map((u) => <li key={u.id}><Link to={`/units/${u.id}`} className="block rounded-xl border border-slate-200 p-3 hover:border-brand-500"><p className="font-semibold">{u.unitCode}</p><p className="text-xs text-slate-500">{u.typeName}{u.areaSqft ? ` · ${Number(u.areaSqft)} sq ft` : ''}</p><p className="mt-1 text-sm"><Money v={u.defaultRent} /> / month</p></Link></li>)}</ul></Card>))}</div>}
    </>
  );
}
