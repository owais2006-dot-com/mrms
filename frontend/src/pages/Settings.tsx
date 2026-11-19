import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Card, ErrorState, PageHeader, SelectField, Spinner, TextField } from '../components/ui';
import { FormModal, Tabs } from '../components/blocks';

type F = { name: string; label: string; type?: 'text' | 'number' | 'time' | 'bool' | 'select'; options?: [string, string][]; hint?: string; step?: string };
const SECTIONS: { id: string; label: string; superOnly: boolean; fields: F[] }[] = [
  { id: 'market', label: 'Market', superOnly: true, fields: [{ name: 'name', label: 'Market name' }, { name: 'address', label: 'Address' }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email' }] },
  { id: 'currency', label: 'Currency', superOnly: true, fields: [{ name: 'code', label: 'Currency code', hint: 'e.g. PKR' }, { name: 'symbol', label: 'Symbol shown', hint: 'e.g. Rs.' }] },
  { id: 'rent', label: 'Rent rules', superOnly: false, fields: [{ name: 'due_day', label: 'Default rent due day (1–28)', type: 'number' }, { name: 'grace_days', label: 'Grace period (days)', type: 'number' }, { name: 'late_fee', label: 'Late fee (per overdue rent)', type: 'number', step: '0.01', hint: '0 = no late fee. Contracts can override.' }, { name: 'default_increase_percent', label: 'Default annual increase %', type: 'number', step: '0.01' }, { name: 'increase_interval_months', label: 'Increase every (months)', type: 'number' }] },
  { id: 'receipt', label: 'Receipts', superOnly: true, fields: [{ name: 'prefix', label: 'Receipt number prefix', hint: 'Receipts look like MR-2026-000123' }, { name: 'footer', label: 'Receipt footer text' }, { name: 'show_signature_area', label: 'Show signature lines', type: 'bool' }] },
  { id: 'notifications', label: 'Notifications', superOnly: false, fields: [{ name: 'contract_expiry_warning_days', label: 'Contract expiry warning (days)', type: 'number' }, { name: 'upcoming_rent_days', label: 'Upcoming rent window (days)', type: 'number' }, { name: 'overdue_alerts', label: 'Alert on overdue rent', type: 'bool' }, { name: 'vacant_alerts', label: 'Alert on vacant units', type: 'bool' }, { name: 'backup_alerts', label: 'Alert on successful backups', type: 'bool' }] },
  { id: 'backup', label: 'Backups', superOnly: true, fields: [{ name: 'daily_time', label: 'Daily backup time', type: 'time' }, { name: 'weekly_day', label: 'Weekly backup day', type: 'select', options: [['0', 'Sunday'], ['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday']] }, { name: 'weekly_time', label: 'Weekly backup time', type: 'time' }, { name: 'monthly_day', label: 'Monthly backup day (1–28)', type: 'number' }, { name: 'monthly_time', label: 'Monthly backup time', type: 'time' },
    { name: 'daily_retention_days', label: 'Keep daily backups (days)', type: 'number' }, { name: 'weekly_retention_weeks', label: 'Keep weekly backups (weeks)', type: 'number' }, { name: 'monthly_retention_months', label: 'Keep monthly backups (months)', type: 'number', hint: 'Schedule changes apply after the server restarts.' }] },
  { id: 'security', label: 'Security', superOnly: true, fields: [{ name: 'max_failed_logins', label: 'Lock account after failed sign-ins', type: 'number' }, { name: 'lockout_minutes', label: 'Lockout duration (minutes)', type: 'number' }, { name: 'min_password_length', label: 'Minimum password length', type: 'number' }] },
];

function SettingsForm({ sec, data, canEdit, onSaved }: { sec: (typeof SECTIONS)[number]; data: any; canEdit: boolean; onSaved: () => void }) {
  const toast = useToast(); const [v, setV] = useState<any>(data); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); useEffect(() => setV(data), [data]);
  const logoTooBig = (f: File) => f.size > 140_000;
  const save = async () => {
    setBusy(true); setErr('');
    try { const body = Object.fromEntries(sec.fields.map((f) => [f.name, f.type === 'number' ? Number(v[f.name]) : f.type === 'select' ? Number(v[f.name]) : v[f.name]])); if (sec.id === 'market') body.logo = v.logo ?? null; await api(`/settings/${sec.id}`, { method: 'PUT', body }); toast.success('Settings saved'); onSaved(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Card className="p-5"><div className="grid gap-4 sm:grid-cols-2">{sec.fields.map((f) => f.type === 'bool' ? <label key={f.name} className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" className="h-4 w-4" disabled={!canEdit} checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} />{f.label}</label>
      : f.type === 'select' ? <SelectField key={f.name} label={f.label} disabled={!canEdit} value={String(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}>{f.options!.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</SelectField>
      : <TextField key={f.name} label={f.label} hint={f.hint} disabled={!canEdit} type={f.type === 'time' ? 'time' : f.type === 'number' ? 'number' : 'text'} step={f.step} value={v[f.name] ?? ''} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />)}
      {sec.id === 'market' && <div className="sm:col-span-2"><p className="mb-1 text-sm font-medium">Logo (used on receipts and reports)</p><div className="flex items-center gap-3">{v.logo && <img src={v.logo} alt="Current logo" className="h-12 w-12 rounded border border-slate-200 object-contain" />}
        <input type="file" accept="image/png,image/jpeg" disabled={!canEdit} aria-label="Upload logo" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; if (logoTooBig(f)) { setErr('Logo must be under 140 KB.'); return; } const r = new FileReader(); r.onload = () => setV({ ...v, logo: r.result }); r.readAsDataURL(f); }} />{v.logo && canEdit && <Button size="sm" variant="ghost" onClick={() => setV({ ...v, logo: null })}>Remove</Button>}</div></div>}</div>
      {err && <p role="alert" className="mt-3 text-sm text-red-600">{err}</p>}{canEdit ? <div className="mt-4"><Button loading={busy} onClick={save}>Save changes</Button></div> : <p className="mt-4 text-sm text-slate-500">Only a Super Admin can change these settings.</p>}</Card>
  );
}

function DemoData() {
  const toast = useToast(); const qc = useQueryClient(); const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['demo'], queryFn: () => api<any>('/admin/demo') });
  if (!q.data) return <Spinner />; const d = q.data; const has = d.tenants + d.units + d.sections + d.payments > 0;
  return (
    <Card className="p-5"><h2 className="font-semibold">Demo data</h2><p className="mt-1 text-sm text-slate-600">Demo/test data (created with <code>npm run seed-demo</code>) is labelled separately from your real records and can be removed without touching them.</p>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{[['Sections', d.sections], ['Units', d.units], ['Tenants', d.tenants], ['Contracts', d.contracts], ['Rent records', d.rentRecords], ['Payments', d.payments]].map(([l, n]) => <div key={l as string}><dt className="text-xs text-slate-500">{l}</dt><dd className="font-semibold">{n}</dd></div>)}</dl>
      <p className="mt-3 text-sm">Your real data: <b>{d.realTenants}</b> tenants, <b>{d.realPayments}</b> payments <Badge tone="green">never touched</Badge></p>
      <div className="mt-4"><Button variant="danger" disabled={!has} onClick={() => setOpen(true)}>Remove all demo data</Button>{!has && <span className="ml-3 text-sm text-slate-500">No demo data present.</span>}</div>
      <FormModal danger open={open} onClose={() => setOpen(false)} title="Remove demo data" submitLabel="Remove demo data" initial={{}} intro="Only records marked as demo are deleted. If any real record refers to demo data, nothing is deleted."
        fields={[{ name: 'confirmText', label: 'Type REMOVE DEMO DATA to confirm', required: true, half: false }, { name: 'password', label: 'Your password', type: 'password', required: true, half: false }]}
        onSubmit={async (v) => { await api('/admin/demo/purge', { method: 'POST', body: { confirmText: v.confirmText, password: v.password } }); toast.success('Demo data removed'); setOpen(false); void qc.invalidateQueries(); }} /></Card>
  );
}

export default function Settings() {
  const { can, me } = useAuth(); const qc = useQueryClient(); const [tab, setTab] = useState('market'); const isSuper = me?.role.code === 'SUPER_ADMIN';
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<Record<string, any>>('/settings') });
  if (q.isLoading) return <Spinner />; if (q.isError) return <ErrorState message={(q.error as Error).message} />;
  const sec = SECTIONS.find((s) => s.id === tab);
  return (
    <>
      <PageHeader title="Settings" subtitle="Business rules are configured here, never hard-coded." />
      <Tabs value={tab} onChange={setTab} tabs={[...SECTIONS.map((s) => ({ id: s.id, label: s.label })), ...(can('recycle.purge') ? [{ id: 'demo', label: 'Demo data' }] : [])]} />
      {sec ? <SettingsForm sec={sec} data={q.data![sec.id]} canEdit={can('settings.manage') && (!sec.superOnly || isSuper)} onSaved={() => { void qc.invalidateQueries({ queryKey: ['settings'] }); void qc.invalidateQueries({ queryKey: ['settings-public'] }); }} /> : <DemoData />}
    </>
  );
}
