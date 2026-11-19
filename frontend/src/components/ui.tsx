import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';

const cx = (...c: (string | false | undefined | null)[]) => c.filter(Boolean).join(' ');

/* ---------- Button ---------- */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; loading?: boolean; size?: 'sm' | 'md' };
export function Button({ variant = 'primary', loading, size = 'md', className, children, disabled, ...rest }: BtnProps) {
  const styles = {
    primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-600/50',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:opacity-50',
    danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-600/50',
    ghost: 'text-slate-600 hover:bg-slate-100 disabled:opacity-50',
  }[variant];
  return (
    <button {...rest} disabled={disabled || loading}
      className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed', size === 'sm' ? 'px-3 py-1.5 text-sm' : 'px-4 py-2.5 text-sm min-h-[44px] sm:min-h-0', styles, className)}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/* ---------- Form fields ---------- */
interface FieldShell { label: string; error?: string; hint?: string; required?: boolean }
function Shell({ label, error, hint, required, id, children }: FieldShell & { id: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}{required && <span aria-hidden className="text-red-600"> *</span>}</label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">{hint}</p>}
      {error && <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
const inputCls = (error?: string) => cx('block w-full rounded-lg border bg-white px-3 py-2.5 text-sm shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 disabled:bg-slate-100', error ? 'border-red-400' : 'border-slate-300');
const describe = (id: string, e?: string, h?: string) => (e ? `${id}-err` : h ? `${id}-hint` : undefined);

export function TextField({ label, error, hint, required, ...p }: FieldShell & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return <Shell {...{ label, error, hint, required, id }}><input id={id} required={required} aria-invalid={!!error} aria-describedby={describe(id, error, hint)} className={inputCls(error)} {...p} /></Shell>;
}
export function SelectField({ label, error, hint, required, children, ...p }: FieldShell & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return <Shell {...{ label, error, hint, required, id }}><select id={id} required={required} aria-invalid={!!error} aria-describedby={describe(id, error, hint)} className={inputCls(error)} {...p}>{children}</select></Shell>;
}
export function TextAreaField({ label, error, hint, required, ...p }: FieldShell & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return <Shell {...{ label, error, hint, required, id }}><textarea id={id} required={required} rows={3} aria-invalid={!!error} aria-describedby={describe(id, error, hint)} className={inputCls(error)} {...p} /></Shell>;
}

/* ---------- Badge ---------- */
export type Tone = 'green' | 'amber' | 'red' | 'slate' | 'blue' | 'indigo';
export function Badge({ tone = 'slate', children }: { tone?: Tone; children: ReactNode }) {
  const t = { green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', amber: 'bg-amber-50 text-amber-800 ring-amber-600/20', red: 'bg-red-50 text-red-700 ring-red-600/20',
    slate: 'bg-slate-100 text-slate-700 ring-slate-500/20', blue: 'bg-sky-50 text-sky-700 ring-sky-600/20', indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20' }[tone];
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', t)}>{children}</span>;
}

/* ---------- Modal (focus trap, Esc, restores focus) ---------- */
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const root = ref.current!;
    const focusables = () => [...root.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')];
    (root.querySelector<HTMLElement>('input,select,textarea') ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab') {
        const f = focusables(); if (!f.length) return;
        const first = f[0]!, last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; previous?.focus(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className={cx('max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-xl sm:rounded-2xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close dialog" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/** Destructive-action dialog. Always asks for a reason, because every delete is recorded in the audit log. */
export function ReasonDialog({ open, onClose, title, message, confirmLabel, onConfirm, error }:
  { open: boolean; onClose: () => void; title: string; message: ReactNode; confirmLabel: string; onConfirm: (reason: string) => Promise<void>; error?: string }) {
  return <Modal open={open} onClose={onClose} title={title}><ReasonForm {...{ message, confirmLabel, onConfirm, onClose, error }} /></Modal>;
}
function ReasonForm({ message, confirmLabel, onConfirm, onClose, error }: { message: ReactNode; confirmLabel: string; onConfirm: (r: string) => Promise<void>; onClose: () => void; error?: string }) {
  const [reason, setReason] = useState(''); const [loading, setLoading] = useState(false);
  const tooShort = reason.trim().length < 5;
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (tooShort) return; setLoading(true); try { await onConfirm(reason.trim()); } finally { setLoading(false); } }} className="space-y-4">
      <div className="text-sm text-slate-600">{message}</div>
      <TextAreaField label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} hint="Recorded permanently in the audit log (at least 5 characters)." />
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="danger" loading={loading} disabled={tooShort}>{confirmLabel}</Button>
      </div>
    </form>
  );
}

/* ---------- Feedback ---------- */
export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return <div role="status" className="flex items-center justify-center gap-2 py-16 text-slate-500"><Loader2 className="h-5 w-5 animate-spin" aria-hidden /><span>{label}</span></div>;
}
export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      {icon && <div className="mb-3 text-slate-400">{icon}</div>}
      <p className="font-medium text-slate-900">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-slate-500">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <p>{message}</p>{onRetry && <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/* ---------- Card / page header ---------- */
export const Card = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('rounded-2xl border border-slate-200 bg-white shadow-sm', className)}>{children}</div>;
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div><h1 className="text-2xl font-semibold tracking-tight">{title}</h1>{subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/* ---------- Pagination ---------- */
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1; const to = Math.min(total, page * pageSize);
  const window = Array.from({ length: Math.min(5, pages) }, (_, i) => { const start = Math.min(Math.max(1, page - 2), Math.max(1, pages - 4)); return start + i; });
  return (
    <nav aria-label="Pagination" className="flex flex-col items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 sm:flex-row">
      <p className="text-sm text-slate-600">Showing <b>{from}</b>–<b>{to}</b> of <b>{total}</b></p>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" />Previous</Button>
        {window.map((n) => <button key={n} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined}
          className={cx('h-9 min-w-9 rounded-lg px-2 text-sm', n === page ? 'bg-brand-600 font-semibold text-white' : 'text-slate-700 hover:bg-slate-100')}>{n}</button>)}
        <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">Next<ChevronRight className="h-4 w-4" /></Button>
      </div>
    </nav>
  );
}

/* ---------- Responsive table: real <table> on desktop, stacked cards on mobile ---------- */
export interface Column<T> { key: string; header: string; cell: (row: T) => ReactNode; primary?: boolean; className?: string }
export function ResponsiveTable<T>({ columns, rows, rowKey, caption }: { columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string; caption: string }) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-slate-50"><tr>{columns.map((c) => <th key={c.key} scope="col" className="px-4 py-3 text-left font-medium text-slate-600">{c.header}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => <tr key={rowKey(r)} className="hover:bg-slate-50/60">{columns.map((c) => <td key={c.key} className={cx('px-4 py-3 align-top', c.className)}>{c.cell(r)}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-slate-100 md:hidden" aria-label={caption}>
        {rows.map((r) => (
          <li key={rowKey(r)} className="space-y-2 p-4">
            {columns.filter((c) => c.primary).map((c) => <div key={c.key} className="font-medium">{c.cell(r)}</div>)}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              {columns.filter((c) => !c.primary).map((c) => <div key={c.key} className={c.key === 'actions' ? 'col-span-2' : ''}><dt className="text-xs text-slate-500">{c.header}</dt><dd>{c.cell(r)}</dd></div>)}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
