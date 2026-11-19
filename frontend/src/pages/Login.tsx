import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { Store } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../api/client';
import { Button, TextField } from '../components/ui';

export default function Login() {
  const { status, login } = useAuth();
  const [username, setU] = useState(''); const [password, setP] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  if (status === 'authed') return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await login(username, password); } catch (err) { setError(err instanceof ApiError ? err.message : 'Sign-in failed. Please try again.'); setP(''); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 to-brand-50 p-4">
      <main className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center"><div className="mb-3 rounded-xl bg-brand-600 p-3 text-white"><Store className="h-6 w-6" aria-hidden /></div>
          <h1 className="text-xl font-semibold">Market Rent Manager</h1><p className="text-sm text-slate-500">Sign in to continue</p></div>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <TextField label="Username or email" autoComplete="username" required value={username} onChange={(e) => setU(e.target.value)} autoFocus />
          <TextField label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setP(e.target.value)} />
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <Button type="submit" className="w-full" loading={busy} disabled={!username || !password}>Sign in</Button>
        </form>
      </main>
    </div>
  );
}
