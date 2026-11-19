import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Users as UsersIcon, KeyRound, Unlock, Trash2, Pencil } from 'lucide-react';
import { api, ApiError, type Page } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fmtDateTime } from '../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, Modal, PageHeader, Pagination, ReasonDialog, ResponsiveTable, SelectField, Spinner, TextField, type Column } from '../components/ui';

interface User { id: string; username: string; email: string; fullName: string; phone: string | null; isActive: boolean; mustChangePassword: boolean; lockedUntil: string | null; lastLoginAt: string | null; role: { id: string; code: string; name: string } }
interface Role { id: string; code: string; name: string }

function UserForm({ user, roles, onDone, onClose }: { user?: User; roles: Role[]; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ username: user?.username ?? '', fullName: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '', roleId: user?.role.id ?? '', password: '', isActive: user?.isActive ?? true });
  const [error, setError] = useState<ApiError | null>(null);
  const fieldErr = (name: string) => error?.fields?.find((x) => x.field === name)?.message;
  const m = useMutation({
    mutationFn: () => user
      ? api(`/users/${user.id}`, { method: 'PATCH', body: { fullName: f.fullName, email: f.email, phone: f.phone || null, roleId: f.roleId, isActive: f.isActive } })
      : api('/users', { method: 'POST', body: { username: f.username, fullName: f.fullName, email: f.email, phone: f.phone || null, roleId: f.roleId, password: f.password, mustChangePassword: true } }),
    onSuccess: () => { toast.success(user ? 'User updated' : 'User created'); onDone(); },
    onError: (e) => setError(e as ApiError),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); setError(null); m.mutate(); }} className="space-y-4">
      {!user && <TextField label="Username" required value={f.username} onChange={set('username')} error={fieldErr('username')} hint="Letters, numbers, dot, dash, underscore" />}
      <TextField label="Full name" required value={f.fullName} onChange={set('fullName')} error={fieldErr('fullName')} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Email" type="email" required value={f.email} onChange={set('email')} error={fieldErr('email')} />
        <TextField label="Phone" value={f.phone} onChange={set('phone')} error={fieldErr('phone')} hint="e.g. 0300 1234567" />
      </div>
      <SelectField label="Role" required value={f.roleId} onChange={set('roleId')} error={fieldErr('roleId')}><option value="">Select a role…</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SelectField>
      {!user && <TextField label="Temporary password" type="text" required value={f.password} onChange={set('password')} error={fieldErr('password')} hint="At least 10 characters, letters and numbers. The user must change it at first sign-in." />}
      {user && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} className="h-4 w-4" />Account is active</label>}
      {error && !error.fields?.length && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={m.isPending}>{user ? 'Save changes' : 'Create user'}</Button></div>
    </form>
  );
}

export default function Users() {
  const qc = useQueryClient(); const toast = useToast(); const { me } = useAuth();
  const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [roleId, setRoleId] = useState(''); const [status, setStatus] = useState('');
  const [edit, setEdit] = useState<User | 'new' | null>(null); const [del, setDel] = useState<User | null>(null); const [reset, setReset] = useState<User | null>(null);
  const [delErr, setDelErr] = useState(''); const [pw, setPw] = useState(''); const [pwErr, setPwErr] = useState('');
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const users = useQuery({ queryKey: ['users', page, q, roleId, status], queryFn: () => api<Page<User>>('/users', { query: { page, pageSize: 10, q, roleId, status } }), placeholderData: (p) => p });
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const unlock = useMutation({ mutationFn: (u: User) => api(`/users/${u.id}/unlock`, { method: 'POST' }), onSuccess: () => { toast.success('Account unlocked'); void refresh(); }, onError: (e) => toast.error((e as Error).message) });

  const cols: Column<User>[] = [
    { key: 'name', header: 'User', primary: true, cell: (u) => <div><div className="font-medium">{u.fullName}</div><div className="text-xs text-slate-500">{u.username} · {u.email}</div></div> },
    { key: 'role', header: 'Role', cell: (u) => <Badge tone="indigo">{u.role.name}</Badge> },
    { key: 'status', header: 'Status', cell: (u) => u.lockedUntil && new Date(u.lockedUntil) > new Date() ? <Badge tone="amber">Locked</Badge> : u.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="slate">Disabled</Badge> },
    { key: 'login', header: 'Last sign-in', cell: (u) => <span className="text-slate-600">{fmtDateTime(u.lastLoginAt)}</span> },
    { key: 'actions', header: 'Actions', cell: (u) => (
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" onClick={() => setEdit(u)} aria-label={`Edit ${u.fullName}`}><Pencil className="h-4 w-4" />Edit</Button>
        <Button variant="ghost" size="sm" onClick={() => { setReset(u); setPw(''); setPwErr(''); }} aria-label={`Reset password for ${u.fullName}`}><KeyRound className="h-4 w-4" />Reset</Button>
        {u.lockedUntil && new Date(u.lockedUntil) > new Date() && <Button variant="ghost" size="sm" onClick={() => unlock.mutate(u)}><Unlock className="h-4 w-4" />Unlock</Button>}
        {u.id !== me?.id && <Button variant="ghost" size="sm" className="text-red-600" onClick={() => { setDel(u); setDelErr(''); }} aria-label={`Delete ${u.fullName}`}><Trash2 className="h-4 w-4" />Delete</Button>}
      </div>) },
  ];
  const reload = (fn: () => void) => { fn(); setPage(1); };

  return (
    <>
      <PageHeader title="Users" subtitle="Accounts that can sign in. Deleting a user archives it; history is never lost." actions={<Button onClick={() => setEdit('new')}><Plus className="h-4 w-4" />Add user</Button>} />
      <Card>
        <div className="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-3">
          <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden /><input aria-label="Search users" placeholder="Search name, username, email" value={q} onChange={(e) => reload(() => setQ(e.target.value))} className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-3 text-sm" /></div>
          <select aria-label="Filter by role" value={roleId} onChange={(e) => reload(() => setRoleId(e.target.value))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm"><option value="">All roles</option>{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <select aria-label="Filter by status" value={status} onChange={(e) => reload(() => setStatus(e.target.value))} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm"><option value="">All statuses</option><option value="active">Active</option><option value="disabled">Disabled</option><option value="locked">Locked</option></select>
        </div>
        {users.isLoading ? <Spinner label="Loading users…" /> : users.isError ? <ErrorState message={(users.error as Error).message} onRetry={() => void users.refetch()} /> :
          users.data!.data.length === 0 ? <EmptyState icon={<UsersIcon className="h-8 w-8" />} title="No users found" text="Try changing the filters, or add a new user." action={<Button onClick={() => setEdit('new')}><Plus className="h-4 w-4" />Add user</Button>} /> :
          <><ResponsiveTable caption="Users" columns={cols} rows={users.data!.data} rowKey={(u) => u.id} /><Pagination {...users.data!} onPage={setPage} /></>}
      </Card>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'Add user' : 'Edit user'}>
        {edit && <UserForm user={edit === 'new' ? undefined : edit} roles={roles.data ?? []} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void refresh(); }} />}
      </Modal>
      <ReasonDialog open={!!del} onClose={() => setDel(null)} title="Delete user" confirmLabel="Delete user" error={delErr}
        message={<>This removes <b>{del?.fullName}</b>'s access immediately. The account is archived (not erased) and all their past activity stays in the audit log.</>}
        onConfirm={async (reason) => { try { await api(`/users/${del!.id}`, { method: 'DELETE', body: { reason } }); toast.success('User deleted'); setDel(null); void refresh(); } catch (e) { setDelErr((e as Error).message); } }} />
      <Modal open={!!reset} onClose={() => setReset(null)} title="Reset password">
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); try { await api(`/users/${reset!.id}/reset-password`, { method: 'POST', body: { newPassword: pw } }); toast.success('Password reset. The user must change it at next sign-in.'); setReset(null); void refresh(); } catch (err) { setPwErr((err as Error).message); } }}>
          <p className="text-sm text-slate-600">Set a temporary password for <b>{reset?.fullName}</b>. They will be signed out everywhere and must choose a new password.</p>
          <TextField label="Temporary password" required value={pw} onChange={(e) => setPw(e.target.value)} error={pwErr} />
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setReset(null)}>Cancel</Button><Button type="submit" disabled={!pw}>Reset password</Button></div>
        </form>
      </Modal>
    </>
  );
}
