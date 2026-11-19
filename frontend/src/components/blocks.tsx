import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Download, Eye, FileText, Search, Trash2, Upload } from 'lucide-react';
import { api, ApiError, apiBlob, saveBlob, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fmtBytes, fmtDate, fmtDateTime, titleCase } from '../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, Modal, Pagination, ReasonDialog, ResponsiveTable, SelectField, Spinner, TextAreaField, TextField, type Column, type Tone } from './ui';

/* ---------- status badge: one consistent colour language everywhere ---------- */
const TONES: Record<string, Tone> = {
  PAID: 'green', ACTIVE: 'green', POSTED: 'green', SUCCESS: 'green', OCCUPIED: 'green', RENEWED: 'blue', RESERVED: 'blue', COMPLETED: 'green', COMMITTED: 'green',
  PARTIAL: 'amber', PENDING: 'amber', EXPIRING_SOON: 'amber', WARNING: 'amber', RUNNING: 'amber', VALIDATED: 'amber', UNDER_MAINTENANCE: 'amber',
  OVERDUE: 'red', VOIDED: 'red', FAILED: 'red', TERMINATED: 'red', EXPIRED: 'red', CRITICAL: 'red', ERROR: 'red', DELETED: 'red',
  VACANT: 'slate', ARCHIVED: 'slate', FORMER: 'slate', WAIVED: 'slate', CANCELLED: 'slate', DUPLICATE: 'amber', VALID: 'green', ROLLED_BACK: 'slate', INFO: 'blue', REVERSAL: 'slate',
};
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={TONES[status] ?? 'slate'}>{titleCase(status)}</Badge>;
export const Money = ({ v, className }: { v?: string | number | null; className?: string }) => { const { money } = useSettings0(); return <span className={`tabular-nums ${className ?? ''}`}>{money(v)}</span>; };
import { useSettings as useSettings0 } from '../context/SettingsContext';

/* ---------- search box (debounced) ---------- */
export function SearchBox({ value, onChange, placeholder = 'Search…', label = 'Search' }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  const [local, setLocal] = useState(value); useEffect(() => setLocal(value), [value]);
  useEffect(() => { if (local === value) return; const t = setTimeout(() => onChange(local), 300); return () => clearTimeout(t); }, [local]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden /><input aria-label={label} placeholder={placeholder} value={local} onChange={(e) => setLocal(e.target.value)} className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm" /></div>;
}
export const FilterSelect = ({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) =>
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm">{children}</select>;
export const MonthInput = ({ value, onChange, label = 'Month' }: { value: string; onChange: (v: string) => void; label?: string }) =>
  <input aria-label={label} type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm" />;
export const DateInput = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) =>
  <input aria-label={label} type="date" value={value} onChange={(e) => onChange(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm" />;

/* ---------- list card: loading / error / empty / table / pagination in one place ---------- */
export function ListCard<T>({ q, columns, rowKey, page, setPage, caption, empty, toolbar, footer }: { q: UseQueryResult<Page<T>>; columns: Column<T>[]; rowKey: (r: T) => string; page: number; setPage: (p: number) => void; caption: string; empty: ReactNode; toolbar?: ReactNode; footer?: ReactNode }) {
  return (
    <Card>
      {toolbar && <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">{toolbar}</div>}
      {q.isLoading ? <Spinner label={`Loading ${caption.toLowerCase()}…`} /> : q.isError ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> :
        q.data!.data.length === 0 ? empty : <><ResponsiveTable caption={caption} columns={columns} rows={q.data!.data} rowKey={rowKey} />{footer}<Pagination page={page} pageSize={q.data!.pageSize} total={q.data!.total} onPage={setPage} /></>}
    </Card>
  );
}

/* ---------- generic validated form modal; keeps input on failure and maps server field errors ---------- */
export interface PickCfg { endpoint: string; params?: Record<string, string>; label: (r: any) => string; sub?: (r: any) => string }
export interface Field { name: string; label: string; pick?: PickCfg; type?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'password' | 'email' | 'month' | 'checkbox' | 'pick'; options?: { value: string; label: string }[]; required?: boolean; hint?: string; placeholder?: string; step?: string; half?: boolean }
export function FormModal({ open, onClose, title, fields, initial = {}, submitLabel = 'Save', onSubmit, wide, intro, danger }: { open: boolean; onClose: () => void; title: string; fields: Field[]; initial?: Record<string, any>; submitLabel?: string; onSubmit: (v: Record<string, any>) => Promise<unknown>; wide?: boolean; intro?: ReactNode; danger?: boolean }) {
  return <Modal open={open} onClose={onClose} title={title} wide={wide}>{open && <FormBody {...{ fields, initial, submitLabel, onSubmit, onClose, intro, danger }} />}</Modal>;
}
function FormBody({ fields, initial, submitLabel, onSubmit, onClose, intro, danger }: { fields: Field[]; initial: Record<string, any>; submitLabel: string; onSubmit: (v: Record<string, any>) => Promise<unknown>; onClose: () => void; intro?: ReactNode; danger?: boolean }) {
  const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.type === 'checkbox' ? false : '')])));
  const [err, setErr] = useState<ApiError | null>(null); const [busy, setBusy] = useState(false);
  const fe = (n: string) => err?.fields?.find((x) => x.field === n)?.message;
  const submit = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(null); try { await onSubmit(v); } catch (x) { setErr(x as ApiError); } finally { setBusy(false); } };
  return (
    <form onSubmit={submit} className="space-y-4">
      {intro && <div className="text-sm text-slate-600">{intro}</div>}
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => {
          const common = { label: f.label, required: f.required, hint: f.hint, error: fe(f.name), value: v[f.name], onChange: (e: any) => setV({ ...v, [f.name]: f.type === 'checkbox' ? e.target.checked : e.target.value }) };
          const wrap = (n: ReactNode) => <div key={f.name} className={f.half === false || f.type === 'textarea' ? 'sm:col-span-2' : ''}>{n}</div>;
          if (f.type === 'pick' && f.pick) return wrap(<SearchPick label={f.label} required={f.required} cfg={f.pick} value={v[f.name]} error={fe(f.name)} onChange={(id) => setV({ ...v, [f.name]: id })} />);
          if (f.type === 'select') return wrap(<SelectField {...common}><option value="">Select…</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</SelectField>);
          if (f.type === 'textarea') return wrap(<TextAreaField {...common} placeholder={f.placeholder} />);
          if (f.type === 'checkbox') return wrap(<label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" className="h-4 w-4" checked={!!v[f.name]} onChange={common.onChange} />{f.label}</label>);
          return wrap(<TextField {...common} type={f.type ?? 'text'} step={f.step} placeholder={f.placeholder} />);
        })}
      </div>
      {err && !err.fields?.length && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err.message}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>{submitLabel}</Button></div>
    </form>
  );
}

/** Server-side searchable picker: scales to thousands of records (a plain dropdown does not). */
export function SearchPick({ label, cfg, value, onChange, required, error }: { label: string; cfg: PickCfg; value: string; onChange: (id: string) => void; required?: boolean; error?: string }) {
  const id = useId0(); const [q, setQ] = useState(''); const [dq, setDq] = useState(''); const [open, setOpen] = useState(false); const [chosen, setChosen] = useState<string>('');
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  useEffect(() => { if (value && !chosen) api<any>(`${cfg.endpoint}/${value}`).then((r) => setChosen(cfg.label(r))).catch(() => {}); if (!value) setChosen(''); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const res = useQuery({ queryKey: ['pick', cfg.endpoint, cfg.params, dq], enabled: open, queryFn: () => api<Page<any>>(cfg.endpoint, { query: { ...(cfg.params ?? {}), q: dq, pageSize: 8 } }) });
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}{required && <span aria-hidden className="text-red-600"> *</span>}</label>
      <input id={id} role="combobox" aria-expanded={open} aria-autocomplete="list" autoComplete="off" placeholder="Type to search…" value={open ? q : chosen} onFocus={() => { setOpen(true); setQ(''); }} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => setQ(e.target.value)}
        className={`block w-full rounded-lg border bg-white px-3 py-2.5 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${error ? 'border-red-400' : 'border-slate-300'}`} />
      {open && <ul role="listbox" className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
        {res.isLoading ? <li className="p-2 text-sm text-slate-500">Searching…</li> : !res.data?.data.length ? <li className="p-2 text-sm text-slate-500">No matches</li> :
          res.data.data.map((r) => <li key={r.id} role="option" aria-selected={r.id === value}><button type="button" onMouseDown={() => { onChange(r.id); setChosen(cfg.label(r)); setOpen(false); }} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-slate-100"><span className="font-medium">{cfg.label(r)}</span>{cfg.sub && <span className="block text-xs text-slate-500">{cfg.sub(r)}</span>}</button></li>)}</ul>}
      {error && <p role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
const useId0 = useId;

/** Reason prompt that wraps an API call and surfaces the server message inside the dialog. */
export function useReasonAction(run: (reason: string, target: any) => Promise<unknown>, doneMsg: string, after?: () => void) {
  const toast = useToast(); const [target, setTarget] = useState<any>(null); const [error, setError] = useState('');
  return { open: (t: any = true) => { setTarget(t); setError(''); },
    dialog: (p: { title: string; message: ReactNode; confirmLabel: string }) => <ReasonDialog open={!!target} onClose={() => setTarget(null)} {...p} error={error} onConfirm={async (reason) => { try { await run(reason, target); toast.success(doneMsg); setTarget(null); after?.(); } catch (e) { setError((e as Error).message); } }} /> };
}

/* ---------- authenticated file preview (PDF / image) ---------- */
export function FilePreview({ path, name, open, onClose }: { path: string; name: string; open: boolean; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null); const [type, setType] = useState(''); const [err, setErr] = useState('');
  useEffect(() => { if (!open) return; let u: string | null = null; setUrl(null); setErr(''); apiBlob(path).then((b) => { u = URL.createObjectURL(b); setType(b.type); setUrl(u); }).catch((e) => setErr((e as Error).message)); return () => { if (u) URL.revokeObjectURL(u); }; }, [open, path]);
  return (
    <Modal open={open} onClose={onClose} title={name} wide>
      {err ? <ErrorState message={err} /> : !url ? <Spinner label="Loading preview…" /> : type.startsWith('image/') ? <img src={url} alt={name} className="mx-auto max-h-[70vh] rounded-lg" /> :
        <iframe title={name} src={url} className="h-[70vh] w-full rounded-lg border border-slate-200" />}
      {url && <div className="mt-3 flex justify-end"><a href={url} download={name} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50"><Download className="h-4 w-4" />Download</a></div>}
    </Modal>
  );
}

/* ---------- documents attached to a record ---------- */
interface Doc { id: string; docType: string; filename: string; mimeType: string; sizeBytes: string; createdAt: string; uploadedByName: string | null; description: string | null }
const DOC_TYPES = [['CNIC', 'CNIC'], ['RENT_AGREEMENT', 'Rent agreement'], ['SECURITY_DEPOSIT_RECEIPT', 'Security deposit receipt'], ['BUSINESS', 'Business document'], ['PHOTO', 'Photo'], ['OTHER', 'Other']];
export function DocumentsPanel({ entityType, entityId, canUpload }: { entityType: 'TENANT' | 'UNIT' | 'CONTRACT' | 'PAYMENT'; entityId: string; canUpload: boolean }) {
  const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient(); const file = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: ['docs', entityType, entityId], queryFn: () => api<Page<Doc>>('/documents', { query: { entityType, entityId, pageSize: 100 } }) });
  const [docType, setDocType] = useState('CNIC'); const [preview, setPreview] = useState<Doc | null>(null);
  const up = useMutation({ mutationFn: async (f: File) => { const fd = new FormData(); fd.append('entityType', entityType); fd.append('entityId', entityId); fd.append('docType', docType); fd.append('file', f); return api('/documents', { method: 'POST', body: fd }); },
    onSuccess: () => { toast.success('Document uploaded'); void qc.invalidateQueries({ queryKey: ['docs', entityType, entityId] }); }, onError: (e) => toast.error((e as Error).message), onSettled: () => { if (file.current) file.current.value = ''; } });
  const del = useReasonAction((reason, d: Doc) => api(`/documents/${d.id}`, { method: 'DELETE', body: { reason } }), 'Document deleted (recoverable from the Recycle Bin)', () => qc.invalidateQueries({ queryKey: ['docs', entityType, entityId] }));
  return (
    <div>
      {canUpload && can('documents.upload') && (
        <div className="mb-4 flex flex-wrap items-end gap-3"><div className="w-56"><SelectField label="Document type" value={docType} onChange={(e) => setDocType(e.target.value)}>{DOC_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField></div>
          <input ref={file} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="sr-only" id={`up-${entityId}`} onChange={(e) => e.target.files?.[0] && up.mutate(e.target.files[0])} />
          <Button loading={up.isPending} onClick={() => file.current?.click()}><Upload className="h-4 w-4" />Upload file</Button><p className="text-xs text-slate-500">PDF, JPG, PNG or WebP · max 10 MB</p></div>)}
      {q.isLoading ? <Spinner /> : q.isError ? <ErrorState message={(q.error as Error).message} /> : q.data!.data.length === 0 ? <EmptyState icon={<FileText className="h-8 w-8" />} title="No documents yet" text="Upload CNIC copies, agreements and receipts here." /> :
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{q.data!.data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><div className="min-w-0"><p className="truncate font-medium">{d.filename}</p><p className="text-xs text-slate-500">{titleCase(d.docType)} · {fmtBytes(Number(d.sizeBytes))} · {fmtDate(d.createdAt)}{d.uploadedByName ? ` · ${d.uploadedByName}` : ''}</p></div>
            <div className="flex gap-1"><Button variant="ghost" size="sm" onClick={() => setPreview(d)}><Eye className="h-4 w-4" />Preview</Button>
              <Button variant="ghost" size="sm" onClick={async () => saveBlob(await apiBlob(`/documents/${d.id}/file`, { download: 1 }), d.filename)}><Download className="h-4 w-4" />Download</Button>
              {can('documents.delete') && <Button variant="ghost" size="sm" className="text-red-600" onClick={() => del.open(d)}><Trash2 className="h-4 w-4" />Delete</Button>}</div></li>))}</ul>}
      {preview && <FilePreview open path={`/documents/${preview.id}/file`} name={preview.filename} onClose={() => setPreview(null)} />}
      {del.dialog({ title: 'Delete document', message: 'The document is hidden but kept: an administrator can restore it from the Recycle Bin.', confirmLabel: 'Delete document' })}
    </div>
  );
}

/* ---------- audit history for one record ---------- */
export function HistoryPanel({ type, id }: { type: string; id: string }) {
  const q = useQuery({ queryKey: ['history', type, id], queryFn: () => api<any[]>(`/history/${type}/${id}`) }); const [open, setOpen] = useState<number | null>(null);
  if (q.isLoading) return <Spinner />; if (q.isError) return <ErrorState message={(q.error as Error).message} />;
  if (!q.data!.length) return <EmptyState title="No history recorded yet" />;
  return <ul className="divide-y divide-slate-100">{q.data!.map((e) => (
    <li key={e.id} className="py-3"><button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>
      <span><Badge tone="indigo">{titleCase(e.action)}</Badge> <span className="ml-2 text-sm">{e.username ?? 'system'}</span>{e.reason && <span className="block pt-1 text-xs text-slate-500">Reason: {e.reason}</span>}</span><span className="shrink-0 text-xs text-slate-500">{fmtDateTime(e.occurredAt)}</span></button>
      {open === e.id && <div className="mt-2 grid gap-2 md:grid-cols-2">{e.oldValue != null && <pre className="max-h-48 overflow-auto rounded-lg bg-red-50 p-2 text-xs">{JSON.stringify(e.oldValue, null, 2)}</pre>}{e.newValue != null && <pre className="max-h-48 overflow-auto rounded-lg bg-emerald-50 p-2 text-xs">{JSON.stringify(e.newValue, null, 2)}</pre>}</div>}</li>))}</ul>;
}

/* ---------- tabs ---------- */
export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string; count?: number }[]; value: string; onChange: (id: string) => void }) {
  return <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">{tabs.map((t) => (
    <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)} className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium ${value === t.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{t.label}{t.count !== undefined && <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs">{t.count}</span>}</button>))}</div>;
}
export const Stat = ({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'red' | 'green' | 'amber' | 'indigo' }) =>
  <Card className="p-4"><p className="text-sm text-slate-500">{label}</p><p className={`mt-1 text-2xl font-semibold tracking-tight ${tone === 'red' ? 'text-red-600' : tone === 'green' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-600' : tone === 'indigo' ? 'text-indigo-600 dark:text-indigo-400' : ''}`}>{value}</p>{sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}</Card>;
export const Detail = ({ label, children }: { label: string; children: ReactNode }) => <div><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-0.5 text-sm font-medium">{children || '—'}</dd></div>;
export const useSections = () => useQuery({ queryKey: ['sections-lite'], queryFn: () => api<any[]>('/sections'), staleTime: 60_000 });
export const useUnitTypes = () => useQuery({ queryKey: ['unit-types'], queryFn: () => api<any[]>('/unit-types'), staleTime: 60_000 });
export { fmtDate, fmtDateTime, useMemo };
