import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Plus } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Button, ErrorState, PageHeader, Spinner } from '../components/ui';
import { FormModal, HistoryPanel, MonthInput, Stat, Tabs, useSections } from '../components/blocks';
import { useSettings } from '../context/SettingsContext';
import { thisMonth } from '../lib/format';
import { UnitsTable, useUnitForms } from './Units';

export default function SectionDetail() {
  const { id } = useParams(); const { can } = useAuth(); const { money } = useSettings(); const [month, setMonth] = useState(thisMonth()); const [tab, setTab] = useState('units'); const [modal, setModal] = useState<'add' | 'bulk' | null>(null);
  const q = useQuery({ queryKey: ['section', id, month], queryFn: () => api<any>(`/sections/${id}`, { query: { month } }) }); const F = useUnitForms(); useSections();
  if (q.isLoading) return <Spinner />; if (q.isError) return <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />;
  const s = q.data;
  return (
    <>
      <Link to="/sections" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" />All sections</Link>
      <PageHeader title={s.name} subtitle={s.description || `Section code ${s.code}`} actions={<><MonthInput value={month} onChange={setMonth} />{can('units.manage') && <><Button variant="secondary" onClick={() => setModal('bulk')}>Bulk generate</Button><Button onClick={() => setModal('add')}><Plus className="h-4 w-4" />Add unit</Button></>}</>} />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4 xl:grid-cols-7">
        <Stat label="Total units" value={s.totalUnits} /><Stat label="Shops" value={s.shops} /><Stat label="Stalls" value={s.stalls} /><Stat label="Occupied" value={s.occupied} tone="green" /><Stat label="Vacant" value={s.vacant} tone={s.vacant ? 'amber' : undefined} />
        <Stat label="Expected rent" value={money(s.expectedRent)} /><Stat label="Collected / pending" value={money(s.collectedRent)} sub={`Pending ${money(s.pendingRent)}`} tone="green" />
      </div>
      <Tabs tabs={[{ id: 'units', label: 'Units' }, ...(can('sections.view') ? [{ id: 'history', label: 'History' }] : [])]} value={tab} onChange={setTab} />
      {tab === 'units' ? <UnitsTable sectionId={id} /> : <HistoryPanel type="section" id={id!} />}
      <FormModal open={modal === 'add'} onClose={() => setModal(null)} title="Add unit" fields={F.addFields} initial={{ sectionId: id }} submitLabel="Create unit" onSubmit={async (v) => { await F.createUnit(v); setModal(null); void q.refetch(); }} />
      <FormModal open={modal === 'bulk'} onClose={() => setModal(null)} title="Generate units in bulk" fields={F.bulkFields} initial={{ sectionId: id, count: 20, startAt: 1 }} submitLabel="Generate units" onSubmit={async (v) => { await F.bulk(v); setModal(null); void q.refetch(); }} />
    </>
  );
}
