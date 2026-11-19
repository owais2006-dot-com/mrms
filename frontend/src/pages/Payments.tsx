import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Wallet } from 'lucide-react';
import { api, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useToast } from '../context/ToastContext';
import { Button, EmptyState, Modal, PageHeader, SelectField, TextAreaField, TextField, type Column } from '../components/ui';
import { DateInput, FilterSelect, ListCard, Money, SearchBox, StatusBadge } from '../components/blocks';
import { fmtDate, fmtMonth, todayStr } from '../lib/format';

const METHODS = [['CASH', 'Cash'], ['BANK_TRANSFER', 'Bank transfer'], ['CHEQUE', 'Cheque'], ['OTHER', 'Other']];
const paisa = (s: string | number) => Math.round(Number(s || 0) * 100);

/** Record a payment. Auto mode pays the oldest unpaid months first; manual mode lets staff choose months and amounts. */
export function PaymentModal({ open, onClose, tenant: preset, rentRecordId, onDone, correct }: { open: boolean; onClose: () => void; tenant?: { id: string; name: string }; rentRecordId?: string; onDone?: () => void; correct?: { paymentId: string; tenantId: string; tenantName: string } }) {
  const nav = useNavigate(); const toast = useToast(); const { money } = useSettings();
  const [tenant, setTenant] = useState(preset ?? (correct ? { id: correct.tenantId, name: correct.tenantName } : null)); const [search, setSearch] = useState('');
  const found = useQuery({ queryKey: ['pay-tenant-search', search], enabled: open && !tenant && search.length >= 2, queryFn: () => api<Page<any>>('/tenants', { query: { q: search, pageSize: 8 } }) });
  const rent = useQuery({ queryKey: ['unpaid', tenant?.id], enabled: open && !!tenant, queryFn: () => api<Page<any>>('/rent', { query: { tenantId: tenant!.id, bucket: 'unpaid', pageSize: 100 } }) });
  const [mode, setMode] = useState<'auto' | 'manual'>('auto'); const [amount, setAmount] = useState(''); const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [date, setDate] = useState(todayStr()); const [method, setMethod] = useState('CASH'); const [ref, setRef] = useState(''); const [notes, setNotes] = useState(''); const [reason, setReason] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const rows = (rent.data?.data ?? []).filter((r) => r.status !== 'WAIVED' && r.status !== 'CANCELLED').sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));
  const outstanding = rows.reduce((s, r) => s + paisa(r.balance), 0);
  useEffect(() => { if (rentRecordId && rows.length) { const r = rows.find((x) => x.id === rentRecordId); if (r) { setMode('manual'); setAlloc({ [r.id]: r.balance }); } } }, [rentRecordId, rent.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const manualTotal = useMemo(() => Object.values(alloc).reduce((s, v) => s + paisa(v), 0), [alloc]);
  const effective = mode === 'manual' ? manualTotal / 100 : Number(amount || 0);
  const autoPlan = useMemo(() => { let left = paisa(amount); return rows.map((r) => { const take = Math.min(left, paisa(r.balance)); left -= take; return { r, take }; }).filter((x) => x.take > 0); }, [rows, amount]);
  const surplus = (mode === 'auto' || rows.length === 0) && paisa(amount) > outstanding ? (paisa(amount) - outstanding) / 100 : 0;
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      const payment = { amount: effective.toFixed(2), paymentDate: date, method, referenceNo: ref || null, notes: notes || null, ...(mode === 'manual' ? { allocations: Object.entries(alloc).filter(([, v]) => paisa(v) > 0).map(([rentRecordId, v]) => ({ rentRecordId, amount: Number(v).toFixed(2) })) } : {}) };
      const p = correct ? await api<any>(`/payments/${correct.paymentId}/correct`, { method: 'POST', body: { reason, payment } }) : await api<any>('/payments', { method: 'POST', body: { tenantId: tenant!.id, ...payment } });
      toast.success(`${correct ? 'Corrected' : 'Recorded'}: receipt ${p.receiptNo}`); onDone?.(); onClose(); nav(`/payments/${p.id}`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const canSubmit = !!tenant && effective > 0 && (!correct || reason.trim().length >= 5);
  return (
    <Modal open={open} onClose={onClose} title={correct ? 'Correct payment' : 'Record payment'} wide>
      {!tenant ? (
        <div className="space-y-3"><SearchBox value={search} onChange={setSearch} placeholder="Find tenant by name, CNIC, phone or unit" label="Find tenant" />
          {found.data?.data.map((t) => <button key={t.id} onClick={() => setTenant({ id: t.id, name: t.fullName })} className="block w-full rounded-lg border border-slate-200 p-3 text-left hover:border-brand-500"><span className="font-medium">{t.fullName}</span><span className="block text-xs text-slate-500">{t.currentUnits?.map((u: any) => u.unitCode).join(', ') || 'No unit'} · {t.phone}</span></button>)}
          {search.length >= 2 && found.data?.data.length === 0 && <p className="text-sm text-slate-500">No tenants match.</p>}</div>
      ) : (
        <div className="space-y-4">
          {correct && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">The original payment is voided (and kept for the record) and replaced by the corrected one below.</p>}
          <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3"><div><p className="font-semibold">{tenant.name}</p><p className="text-xs text-slate-500">Outstanding rent: <b>{money(outstanding / 100)}</b>{correct && ' (after voiding the original, its amount becomes payable again)'}</p></div>{!preset && !correct && <Button variant="ghost" size="sm" onClick={() => { setTenant(null); setAlloc({}); }}>Change</Button>}</div>
          {rent.isLoading ? <p className="text-sm text-slate-500">Loading rent…</p> : (
            <>
              {rows.length === 0 && !correct && (
                <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 text-sm text-blue-800">
                  Tenant has no unpaid rent bills. Any amount recorded here will be safely stored as <b>Advance Credit</b> and automatically applied to future rent.
                </div>
              )}
              {!correct && rows.length > 0 && <div role="radiogroup" aria-label="Allocation" className="flex gap-2">{(['auto', 'manual'] as const).map((m) => <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`rounded-lg border px-3 py-2 text-sm ${mode === m ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-slate-300'}`}>{m === 'auto' ? 'Pay oldest months first' : 'Choose months'}</button>)}</div>}
              {(mode === 'auto' || rows.length === 0 || correct) ? <>
                <TextField label="Amount" type="number" step="0.01" min="0" required value={amount} onChange={(e) => setAmount(e.target.value)} hint={correct ? 'Allocated oldest month first' : undefined} />
                {surplus > 0 && (
                  <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
                    Overpayment detected: <b>{money(surplus)}</b> will be retained as <b>Advance Credit</b> in the tenant's ledger and can be applied toward future months.
                  </div>
                )}
                {autoPlan.length > 0 && <ul className="rounded-lg border border-slate-200 text-sm">{autoPlan.map(({ r, take }) => <li key={r.id} className="flex justify-between border-b border-slate-100 p-2 last:border-0"><span>{fmtMonth(r.periodMonth)} · {r.unitCode}</span><span>{money(take / 100)} <span className="text-xs text-slate-500">of {money(r.balance)}</span></span></li>)}</ul>}</> :
                <div className="overflow-hidden rounded-lg border border-slate-200"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="p-2">Month</th><th className="p-2">Unit</th><th className="p-2">Balance</th><th className="p-2 text-right">Pay now</th></tr></thead><tbody>
                  {rows.map((r) => <tr key={r.id} className="border-t border-slate-100"><td className="p-2">{fmtMonth(r.periodMonth)} <StatusBadge status={r.status} /></td><td className="p-2">{r.unitCode}</td><td className="p-2">{money(r.balance)}</td>
                    <td className="p-2 text-right"><input aria-label={`Amount for ${fmtMonth(r.periodMonth)}`} type="number" step="0.01" min="0" max={r.balance} value={alloc[r.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [r.id]: e.target.value })} className="w-28 rounded border border-slate-300 px-2 py-1 text-right" /><button className="ml-1 text-xs text-brand-700 hover:underline" onClick={() => setAlloc({ ...alloc, [r.id]: r.balance })}>full</button></td></tr>)}</tbody></table>
                  <p className="border-t border-slate-200 bg-slate-50 p-2 text-right text-sm font-semibold">Total: {money(manualTotal / 100)}</p></div>}
              <div className="grid gap-4 sm:grid-cols-2"><TextField label="Payment date" type="date" max={todayStr()} value={date} onChange={(e) => setDate(e.target.value)} required />
                <SelectField label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
                <TextField label="Reference / cheque no." value={ref} onChange={(e) => setRef(e.target.value)} /><TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
              {correct && <TextAreaField label="Reason for correction" required value={reason} onChange={(e) => setReason(e.target.value)} hint="Recorded permanently in the audit log" />}
            </>
          )}
          {err && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!canSubmit} onClick={submit}>{correct ? 'Void & replace' : 'Record payment'} {effective > 0 && `· ${money(effective)}`}</Button></div>
        </div>)}
    </Modal>
  );
}

export default function Payments() {
  const { can } = useAuth(); const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [method, setMethod] = useState(''); const [status, setStatus] = useState(''); const [rec, setRec] = useState(false);
  const f = (fn: () => void) => { fn(); setPage(1); };
  const list = useQuery({ queryKey: ['payments', page, q, from, to, method, status], queryFn: () => api<Page<any> & { totalPosted: string }>('/payments', { query: { page, pageSize: 20, q, from, to, method, status } }), placeholderData: (p) => p });
  const cols: Column<any>[] = [
    { key: 'r', header: 'Receipt', primary: true, cell: (p) => <Link to={`/payments/${p.id}`} className="font-semibold text-brand-700 hover:underline">{p.receiptNo}</Link> }, { key: 'd', header: 'Date', cell: (p) => fmtDate(p.paymentDate) },
    { key: 't', header: 'Tenant', cell: (p) => <Link to={`/tenants/${p.tenantId}`} className="hover:underline">{p.tenantName}</Link> }, { key: 'u', header: 'Unit', cell: (p) => p.unitCode ?? '—' },
    { key: 'm', header: 'Method', cell: (p) => p.method.replace('_', ' ').toLowerCase() }, { key: 'a', header: 'Amount', cell: (p) => <Money v={p.amount} className="font-semibold" /> }, { key: 's', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> }];
  return (
    <>
      <PageHeader title="Payments" subtitle="Payments are never deleted. A wrong payment is voided or corrected, and both stay on record." actions={can('payments.record') && <Button onClick={() => setRec(true)}><Plus className="h-4 w-4" />Record payment</Button>} />
      <ListCard q={list} columns={cols} rowKey={(p) => p.id} page={page} setPage={setPage} caption="Payments"
        toolbar={<><div className="w-64"><SearchBox value={q} onChange={(v) => f(() => setQ(v))} placeholder="Receipt, tenant, unit or reference" label="Search payments" /></div><DateInput label="From date" value={from} onChange={(v) => f(() => setFrom(v))} /><DateInput label="To date" value={to} onChange={(v) => f(() => setTo(v))} />
          <FilterSelect label="Method" value={method} onChange={(v) => f(() => setMethod(v))}><option value="">All methods</option>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</FilterSelect>
          <FilterSelect label="Status" value={status} onChange={(v) => f(() => setStatus(v))}><option value="">All</option><option value="POSTED">Posted</option><option value="VOIDED">Voided</option></FilterSelect></>}
        footer={list.data && <p className="border-t border-slate-200 px-4 py-3 text-right text-sm">Total received (posted, matching filters): <Money v={list.data.totalPosted} className="font-semibold" /></p>}
        empty={<EmptyState icon={<Wallet className="h-8 w-8" />} title="No payments found" text="Recorded payments will appear here." action={can('payments.record') ? <Button onClick={() => setRec(true)}><Plus className="h-4 w-4" />Record payment</Button> : undefined} />} />
      {rec && <PaymentModal open onClose={() => setRec(false)} onDone={() => void list.refetch()} />}
    </>
  );
}
