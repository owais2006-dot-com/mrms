import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Receipt, TrendingUp } from 'lucide-react';
import { api, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { Button, EmptyState, type Column } from '../components/ui';
import { PageHeader } from '../components/ui';
import { FilterSelect, FormModal, ListCard, Money, MonthInput, SearchBox, Stat, StatusBadge, Tabs, useReasonAction, useSections } from '../components/blocks';
import { fmtDate, fmtMonth, thisMonth } from '../lib/format';
import { PaymentModal } from './Payments';

export default function Rent({ mode }: { mode: 'monthly' | 'pending' | 'overdue' }) {
  const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const { money } = useSettings(); const sections = useSections();
  const [month, setMonth] = useState(mode === 'monthly' ? thisMonth() : ''); const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [sec, setSec] = useState(''); const [status, setStatus] = useState(''); const [bucket, setBucket] = useState(mode === 'pending' ? 'pending' : mode === 'overdue' ? 'overdue' : '');
  const [pay, setPay] = useState<any>(null); const [adjust, setAdjust] = useState<any>(null); const [gen, setGen] = useState(false); const f = (fn: () => void) => { fn(); setPage(1); };
  const list = useQuery({ queryKey: ['rent', mode, month, page, q, sec, status, bucket], queryFn: () => api<Page<any> & { totals: any }>('/rent', { query: { month, page, pageSize: 25, q, sectionId: sec, status: mode === 'monthly' ? status : '', bucket } }), placeholderData: (p) => p });
  const summary = useQuery({ queryKey: ['rent-summary', month, sec], enabled: mode === 'monthly', queryFn: () => api<any>('/rent/summary', { query: { month, sectionId: sec } }) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['rent'] }); void qc.invalidateQueries({ queryKey: ['rent-summary'] }); void qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const waive = useReasonAction((reason, r) => api(`/rent/${r.id}/waive`, { method: 'POST', body: { reason } }), 'Rent waived', refresh);
  const cancel = useReasonAction((reason, r) => api(`/rent/${r.id}/cancel`, { method: 'POST', body: { reason } }), 'Rent record cancelled', refresh);
  const open = (r: any) => ['PENDING', 'PARTIAL', 'OVERDUE'].includes(r.status);
  const cols: Column<any>[] = [
    { key: 'u', header: 'Unit', primary: true, cell: (r) => <Link to={`/units/${r.unitId}`} className="font-semibold text-brand-700 hover:underline">{r.unitCode}</Link> },
    { key: 't', header: 'Tenant', cell: (r) => <Link to={`/tenants/${r.tenantId}`} className="hover:underline">{r.tenantName}</Link> }, { key: 'm', header: 'Month', cell: (r) => fmtMonth(r.periodMonth) },
    { key: 'd', header: 'Rent due', cell: (r) => <><Money v={Number(r.amountDue) + Number(r.lateFee)} />{Number(r.lateFee) > 0 && <span className="block text-xs text-red-600">incl. late fee {money(r.lateFee)}</span>}</> },
    { key: 'p', header: 'Paid', cell: (r) => <Money v={r.amountPaid} /> }, { key: 'b', header: 'Balance', cell: (r) => <Money v={r.balance} className="font-semibold" /> },
    { key: 'due', header: 'Due date', cell: (r) => fmtDate(r.dueDate) },
    { key: 's', header: 'Status', cell: (r) => <div><StatusBadge status={r.status} />{r.status === 'OVERDUE' && <span className="block pt-1 text-xs text-red-600">{r.daysOverdue} day{r.daysOverdue === 1 ? '' : 's'} overdue</span>}</div> },
    { key: 'actions', header: 'Actions', cell: (r) => open(r) ? <div className="flex flex-wrap gap-1">
      {can('payments.record') && <Button size="sm" onClick={() => setPay(r)}>Pay</Button>}
      {can('rent.adjust') && <><Button size="sm" variant="ghost" onClick={() => setAdjust(r)}>Adjust</Button>{Number(r.amountPaid) === 0 && <><Button size="sm" variant="ghost" onClick={() => waive.open(r)}>Waive</Button><Button size="sm" variant="ghost" className="text-red-600" onClick={() => cancel.open(r)}>Cancel</Button></>}</>}</div> : <span className="text-xs text-slate-500">{r.statusReason ?? ''}</span> },
  ];
  const title = { monthly: 'Monthly rent', pending: 'Pending rent', overdue: 'Overdue rent' }[mode];
  const s = summary.data;
  return (
    <>
      <PageHeader title={title} subtitle={mode === 'monthly' ? 'Rent obligations for the selected month.' : mode === 'pending' ? 'Unpaid or partly paid rent that is not yet overdue.' : 'Rent past its due date plus grace period. Late fees apply automatically.'}
        actions={<>{mode === 'monthly' && <MonthInput value={month} onChange={(v) => f(() => setMonth(v))} />}{mode === 'monthly' && can('rent.generate') && <Button variant="secondary" onClick={() => setGen(true)}><CalendarPlus className="h-4 w-4" />Generate rent</Button>}
          {can('rent.adjust') && mode === 'monthly' && <Button variant="secondary" onClick={async () => { try { const r = await api<any>('/rent/increases/apply', { method: 'POST', body: {} }); toast.success(r.applied ? `${r.applied} scheduled rent increase(s) applied` : 'No scheduled increases are due'); refresh(); } catch (e) { toast.error((e as Error).message); } }}><TrendingUp className="h-4 w-4" />Apply due increases</Button>}</>} />
      {mode === 'monthly' && s && <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-5"><Stat label="Expected" value={money(s.expected)} /><Stat label="Collected" value={money(s.collected)} tone="green" /><Stat label="Pending" value={money(s.pending)} tone="amber" /><Stat label="Overdue" value={money(s.overdue)} tone={Number(s.overdue) ? 'red' : undefined} /><Stat label="Collection rate" value={`${s.collectionRate}%`} /></div>}
      {mode === 'pending' && <Tabs value={bucket} onChange={(v) => f(() => setBucket(v))} tabs={[{ id: 'pending', label: 'All pending' }, { id: 'today', label: 'Due today' }, { id: 'upcoming', label: 'Upcoming' }]} />}
      <ListCard q={list} columns={cols} rowKey={(r) => r.id} page={page} setPage={setPage} caption={title}
        toolbar={<><div className="w-60"><SearchBox value={q} onChange={(v) => f(() => setQ(v))} placeholder="Tenant or unit" label="Search rent" /></div>
          {mode !== 'monthly' && <MonthInput label="Month (optional)" value={month} onChange={(v) => f(() => setMonth(v))} />}{mode !== 'monthly' && month && <Button variant="ghost" size="sm" onClick={() => f(() => setMonth(''))}>All months</Button>}
          <FilterSelect label="Section" value={sec} onChange={(v) => f(() => setSec(v))}><option value="">All sections</option>{sections.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FilterSelect>
          {mode === 'monthly' && <FilterSelect label="Status" value={status} onChange={(v) => f(() => setStatus(v))}><option value="">All statuses</option>{['PAID', 'PARTIAL', 'PENDING', 'OVERDUE', 'WAIVED', 'CANCELLED'].map((x) => <option key={x} value={x}>{x[0] + x.slice(1).toLowerCase()}</option>)}</FilterSelect>}</>}
        footer={list.data && <p className="border-t border-slate-200 px-4 py-3 text-right text-sm">Rent due <Money v={list.data.totals.due} className="font-semibold" /> · Paid <Money v={list.data.totals.paid} className="font-semibold text-emerald-700" /> · Balance <Money v={list.data.totals.balance} className="font-semibold text-amber-600" /></p>}
        empty={mode === 'overdue' ? <EmptyState icon={<Receipt className="h-8 w-8" />} title="No overdue rent 🎉" text="All rent payments are up to date." /> : <EmptyState icon={<Receipt className="h-8 w-8" />} title="No rent records" text={mode === 'monthly' ? 'Generate this month’s rent to create the obligations.' : 'Nothing matches these filters.'} action={mode === 'monthly' && can('rent.generate') ? <Button onClick={() => setGen(true)}>Generate rent</Button> : undefined} />} />
      {pay && <PaymentModal open onClose={() => setPay(null)} tenant={{ id: pay.tenantId, name: pay.tenantName }} rentRecordId={pay.id} onDone={refresh} />}
      <FormModal open={gen} onClose={() => setGen(false)} title="Generate monthly rent" submitLabel="Generate" initial={{ month: month || thisMonth() }} intro="Creates a rent record for every active contract that does not have one for the month. Running it again never creates duplicates."
        fields={[{ name: 'month', label: 'Month', type: 'month', required: true }]} onSubmit={async (v) => { const r = await api<any>('/rent/generate', { method: 'POST', body: { month: v.month } }); toast.success(`${r.created} created, ${r.skippedExisting} already existed (${money(r.totalAmount)})`); setGen(false); setMonth(v.month); refresh(); }} />
      <FormModal open={!!adjust} onClose={() => setAdjust(null)} title="Adjust rent amount" submitLabel="Save adjustment" initial={{ amountDue: adjust?.amountDue, lateFee: adjust?.lateFee }} intro={adjust && <>Changing {fmtMonth(adjust.periodMonth)} rent for {adjust.unitCode}. Already paid: <b>{money(adjust.amountPaid)}</b>. The old amount is kept in the audit log.</>}
        fields={[{ name: 'amountDue', label: 'Rent due', type: 'number', step: '0.01', required: true }, { name: 'lateFee', label: 'Late fee', type: 'number', step: '0.01' }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
        onSubmit={async (v) => { await api(`/rent/${adjust.id}/adjust`, { method: 'POST', body: { amountDue: String(v.amountDue), lateFee: String(v.lateFee || '0'), reason: v.reason } }); toast.success('Rent adjusted'); setAdjust(null); refresh(); }} />
      {waive.dialog({ title: 'Waive rent', message: 'Waived rent is no longer collected. The record stays for the books.', confirmLabel: 'Waive rent' })}{cancel.dialog({ title: 'Cancel rent record', message: 'Use this for rent generated by mistake. The record is kept; the month can be generated again.', confirmLabel: 'Cancel record' })}
    </>
  );
}
