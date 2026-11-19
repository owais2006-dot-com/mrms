import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { api, apiBlob, saveBlob } from '../api/client';
import { useToast } from '../context/ToastContext';
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from '../components/ui';
import { DateInput, FilterSelect, MonthInput, useSections } from '../components/blocks';
import { monthOffset, thisMonth, todayStr } from '../lib/format';
import { useSettings } from '../context/SettingsContext';
import { printBlob } from './PaymentDetail';

interface Cat { key: string; title: string; description: string; params: string[]; kind: 'report' | 'export' }
export default function Reports() {
  const toast = useToast(); const { money } = useSettings(); const sections = useSections();
  const cats = useQuery({ queryKey: ['report-catalogue'], queryFn: () => api<Cat[]>('/reports') });
  const [key, setKey] = useState(''); const [month, setMonth] = useState(thisMonth()); const [from, setFrom] = useState(monthOffset(0) + '-01'); const [to, setTo] = useState(todayStr()); const [year, setYear] = useState(String(new Date().getFullYear())); const [sec, setSec] = useState(''); const [days, setDays] = useState('90'); const [busy, setBusy] = useState('');
  const sel = cats.data?.find((c) => c.key === key) ?? cats.data?.find((c) => c.kind === 'report') ?? cats.data?.[0];
  const params = useMemo(() => { const p: Record<string, string> = {}; const w = sel?.params ?? []; if (w.includes('month')) p.month = month; if (w.includes('range')) { p.from = from; p.to = to; } if (w.includes('year')) p.year = year; if (w.includes('section') && sec) p.sectionId = sec; if (w.includes('days')) p.days = days; return p; }, [sel, month, from, to, year, sec, days]);
  const res = useQuery({ queryKey: ['report', sel?.key, params], enabled: !!sel, queryFn: () => api<any>(`/reports/${sel!.key}`, { query: params }) });
  const get = async (fmt: 'csv' | 'xlsx' | 'pdf', then: (b: Blob, name: string) => void) => { setBusy(fmt); try { then(await apiBlob(`/reports/${sel!.key}`, { ...params, format: fmt }), `${sel!.key}-${todayStr()}.${fmt}`); } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); } };
  const fmt = (c: any, v: any) => (v === null || v === undefined || v === '' ? '' : c.type === 'money' ? money(v) : c.type === 'percent' ? `${v}%` : c.type === 'date' ? String(v).slice(0, 10) : String(v));
  if (cats.isLoading) return <Spinner />; if (cats.isError) return <ErrorState message={(cats.error as Error).message} />;
  const reports = cats.data!.filter((c) => c.kind === 'report'); const exports = cats.data!.filter((c) => c.kind === 'export');
  return (
    <>
      <PageHeader title="Reports" subtitle="Every figure is calculated live from the database." />
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <nav aria-label="Reports" className="space-y-4">
          <Card className="p-2"><p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Reports</p><ul>{reports.map((c) => <li key={c.key}><button onClick={() => setKey(c.key)} aria-current={sel?.key === c.key} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${sel?.key === c.key ? 'bg-brand-50 font-medium text-brand-700' : 'hover:bg-slate-100'}`}>{c.title}</button></li>)}</ul></Card>
          {exports.length > 0 && <Card className="p-2"><p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Data exports</p><ul>{exports.map((c) => <li key={c.key}><button onClick={() => setKey(c.key)} aria-current={sel?.key === c.key} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${sel?.key === c.key ? 'bg-brand-50 font-medium text-brand-700' : 'hover:bg-slate-100'}`}>{c.title}</button></li>)}</ul></Card>}
        </nav>
        <div className="min-w-0">
          {!sel ? <Card><EmptyState icon={<BarChart3 className="h-8 w-8" />} title="No reports available" text="Your role does not include any reports." /></Card> : <>
            <Card className="mb-4 p-4"><h2 className="font-semibold">{sel.title}</h2><p className="mb-3 text-sm text-slate-500">{sel.description}</p>
              <div className="flex flex-wrap items-center gap-3">
                {sel.params.includes('month') && <MonthInput value={month} onChange={setMonth} />}{sel.params.includes('range') && <><DateInput label="From date" value={from} onChange={setFrom} /><DateInput label="To date" value={to} onChange={setTo} /></>}
                {sel.params.includes('year') && <input aria-label="Year" type="number" min="2000" max="2100" value={year} onChange={(e) => setYear(e.target.value)} className="w-24 rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />}
                {sel.params.includes('days') && <label className="flex items-center gap-2 text-sm">Within <input aria-label="Days" type="number" min="0" value={days} onChange={(e) => setDays(e.target.value)} className="w-20 rounded-lg border border-slate-300 px-3 py-2.5" /> days</label>}
                {sel.params.includes('section') && <FilterSelect label="Section" value={sec} onChange={setSec}><option value="">All sections</option>{sections.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</FilterSelect>}
                <div className="ml-auto flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" loading={busy === 'pdf'} onClick={() => get('pdf', (b, n) => saveBlob(b, n))}><FileText className="h-4 w-4" />PDF</Button>
                  <Button variant="secondary" size="sm" loading={busy === 'xlsx'} onClick={() => get('xlsx', (b, n) => saveBlob(b, n))}><FileSpreadsheet className="h-4 w-4" />Excel</Button>
                  <Button variant="secondary" size="sm" loading={busy === 'csv'} onClick={() => get('csv', (b, n) => saveBlob(b, n))}><Download className="h-4 w-4" />CSV</Button>
                  <Button variant="secondary" size="sm" loading={busy === 'print'} onClick={async () => { setBusy('print'); try { await printBlob(await apiBlob(`/reports/${sel.key}`, { ...params, format: 'pdf' })); } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); } }}><Printer className="h-4 w-4" />Print</Button></div></div></Card>
            <Card>{res.isLoading ? <Spinner label="Running report…" /> : res.isError ? <ErrorState message={(res.error as Error).message} onRetry={() => void res.refetch()} /> : <>
              <div className="border-b border-slate-200 p-4"><p className="font-semibold">{res.data.title}</p><p className="text-sm text-slate-500">{res.data.subtitle} · {res.data.rows.length} row{res.data.rows.length === 1 ? '' : 's'}</p></div>
              {res.data.rows.length === 0 ? <EmptyState title="No records for these filters" /> : <div className="max-h-[70vh] overflow-auto"><table className="min-w-full text-sm"><caption className="sr-only">{res.data.title}</caption>
                <thead className="sticky top-0 bg-slate-50"><tr>{res.data.columns.map((c: any) => <th key={c.key} scope="col" className={`whitespace-nowrap px-3 py-2.5 font-medium text-slate-600 ${['money', 'int', 'percent'].includes(c.type) ? 'text-right' : 'text-left'}`}>{c.label}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">{res.data.rows.map((r: any, i: number) => <tr key={i} className="hover:bg-slate-50/60">{res.data.columns.map((c: any) => <td key={c.key} className={`px-3 py-2 ${['money', 'int', 'percent'].includes(c.type) ? 'text-right tabular-nums' : ''}`}>{fmt(c, r[c.key])}</td>)}</tr>)}</tbody>
                {res.data.totals && <tfoot className="sticky bottom-0 bg-indigo-50 font-semibold"><tr>{res.data.columns.map((c: any, i: number) => <td key={c.key} className={`px-3 py-2 ${['money', 'int', 'percent'].includes(c.type) ? 'text-right tabular-nums' : ''}`}>{i === 0 ? 'Total' : res.data.totals[c.key] !== undefined ? fmt(c, res.data.totals[c.key]) : ''}</td>)}</tr></tfoot>}</table></div>}</>}</Card></>}
        </div>
      </div>
    </>
  );
}
