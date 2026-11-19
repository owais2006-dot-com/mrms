import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Lock } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useToast } from '../context/ToastContext';
import { titleCase } from '../lib/format';
import { Badge, Button, Card, ErrorState, Modal, PageHeader, Spinner, TextField } from '../components/ui';

interface Role { id: string; code: string; name: string; description: string | null; isSystem: boolean; permissions: string[]; userCount: number }
interface Perm { code: string; module: string; description: string }

export default function Roles() {
  const qc = useQueryClient(); const toast = useToast();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const perms = useQuery({ queryKey: ['permissions'], queryFn: () => api<Perm[]>('/permissions') });
  const [selId, setSelId] = useState<string>(''); const [draft, setDraft] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false); const [nr, setNr] = useState({ code: '', name: '' }); const [err, setErr] = useState('');
  const sel = roles.data?.find((r) => r.id === selId) ?? roles.data?.[0];
  useEffect(() => { if (sel) { setSelId(sel.id); setDraft(new Set(sel.permissions)); } }, [sel?.id, sel?.permissions.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = sel?.code === 'SUPER_ADMIN';
  const dirty = sel && (draft.size !== sel.permissions.length || sel.permissions.some((p) => !draft.has(p)));
  const save = useMutation({ mutationFn: () => api(`/roles/${sel!.id}/permissions`, { method: 'PUT', body: { permissions: [...draft] } }), onSuccess: () => { toast.success('Permissions saved'); void qc.invalidateQueries({ queryKey: ['roles'] }); }, onError: (e) => toast.error((e as Error).message) });
  const create = useMutation({ mutationFn: () => api<Role>('/roles', { method: 'POST', body: { ...nr, permissions: [] } }), onSuccess: (r) => { toast.success('Role created'); setAdding(false); setNr({ code: '', name: '' }); setSelId(r.id); void qc.invalidateQueries({ queryKey: ['roles'] }); }, onError: (e) => setErr((e as ApiError).message) });
  if (roles.isLoading || perms.isLoading) return <Spinner />;
  if (roles.isError || perms.isError) return <ErrorState message="Could not load roles." onRetry={() => { void roles.refetch(); void perms.refetch(); }} />;
  const modules = [...new Set(perms.data!.map((p) => p.module))];
  const toggle = (c: string) => setDraft((d) => { const n = new Set(d); n.has(c) ? n.delete(c) : n.add(c); return n; });
  return (
    <>
      <PageHeader title="Roles & permissions" subtitle="Permissions are enforced by the server on every request. Changes apply immediately." actions={<Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New role</Button>} />
      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <Card className="h-fit p-2"><ul aria-label="Roles">{roles.data!.map((r) => (
          <li key={r.id}><button onClick={() => setSelId(r.id)} aria-current={r.id === sel?.id} className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm ${r.id === sel?.id ? 'bg-brand-50 font-medium text-brand-700' : 'hover:bg-slate-100'}`}>
            <span>{r.name}<span className="block text-xs font-normal text-slate-500">{r.userCount} user{r.userCount === 1 ? '' : 's'}</span></span>{r.isSystem && <Badge>System</Badge>}</button></li>))}</ul></Card>
        {sel && <Card>
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div><h2 className="font-semibold">{sel.name}</h2><p className="text-sm text-slate-500">{sel.description ?? sel.code}</p></div>
            {locked ? <span className="flex items-center gap-1 text-sm text-slate-500"><Lock className="h-4 w-4" aria-hidden />Always has every permission</span> : <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>Save permissions</Button>}
          </div>
          <div className="divide-y divide-slate-100">{modules.map((m) => (
            <fieldset key={m} className="p-4" disabled={locked}><legend className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{titleCase(m)}</legend>
              <div className="grid gap-2 sm:grid-cols-2">{perms.data!.filter((p) => p.module === m).map((p) => (
                <label key={p.code} className="flex items-start gap-2 rounded-lg p-2 text-sm hover:bg-slate-50"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={locked || draft.has(p.code)} onChange={() => toggle(p.code)} /><span><span className="font-medium">{p.description}</span><span className="block text-xs text-slate-500">{p.code}</span></span></label>))}</div>
            </fieldset>))}</div>
        </Card>}
      </div>
      <Modal open={adding} onClose={() => setAdding(false)} title="New role">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setErr(''); create.mutate(); }}>
          <TextField label="Role name" required value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} />
          <TextField label="Code" required value={nr.code} onChange={(e) => setNr({ ...nr, code: e.target.value.toUpperCase() })} hint="Capital letters, numbers, underscore. e.g. LEASING_AGENT" error={err} />
          <p className="text-sm text-slate-500">The role starts with no permissions; tick what it should do after creating it.</p>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button type="submit" loading={create.isPending}>Create role</Button></div>
        </form>
      </Modal>
    </>
  );
}
