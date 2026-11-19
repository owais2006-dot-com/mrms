import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, Smartphone, ShieldCheck, KeyRound, LogOut, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api, ApiError, setAccessToken } from '../api/client';
import { Button, Card, PageHeader, TextField, Badge, Spinner } from '../components/ui';
import { fmtDateTime } from '../lib/format';

interface SessionItem {
  id: string;
  ip: string | null;
  userAgent: string | null;
  issuedAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export default function Profile({ forced }: { forced?: boolean }) {
  const { me, logout } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const mismatch = again.length > 0 && next !== again;

  // Query active device sessions (Laptop & Mobile)
  const sessionsQ = useQuery({
    queryKey: ['auth-sessions'],
    enabled: !forced,
    queryFn: () => api<{ data: SessionItem[] }>('/auth/sessions'),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) return;
    setBusy(true);
    setError('');
    try {
      await api('/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
      toast.success('Password changed successfully. Please sign in again with your new password.');
      setAccessToken(null);
      await logout();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not change password.');
    } finally {
      setBusy(false);
    }
  };

  const revokeSession = async (id: string) => {
    setRevokingId(id);
    try {
      await api(`/auth/sessions/${id}/revoke`, { method: 'POST' });
      toast.success('Session revoked successfully.');
      void qc.invalidateQueries({ queryKey: ['auth-sessions'] });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRevokingId(null);
    }
  };

  const revokeAllOthers = async () => {
    try {
      const res = await api<{ message: string }>('/auth/sessions/revoke-others', { method: 'POST' });
      toast.success(res.message);
      void qc.invalidateQueries({ queryKey: ['auth-sessions'] });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const getDeviceIcon = (ua: string | null) => {
    if (!ua) return <Laptop className="h-5 w-5 text-slate-500" />;
    const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
    return isMobile ? (
      <Smartphone className="h-5 w-5 text-indigo-500" />
    ) : (
      <Laptop className="h-5 w-5 text-slate-600 dark:text-slate-400" />
    );
  };

  const formatDeviceName = (ua: string | null) => {
    if (!ua) return 'Standard Device';
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/Android/i.test(ua)) return 'Android Device';
    if (/Windows/i.test(ua)) return 'Windows PC / Laptop';
    if (/Macintosh/i.test(ua)) return 'Mac / MacBook';
    return 'Web Browser Session';
  };

  return (
    <div className={forced ? 'mx-auto max-w-lg p-4 pt-12' : 'space-y-6'}>
      <PageHeader
        title={forced ? 'Set a new password' : 'Owner Profile & Security'}
        subtitle={
          forced
            ? 'Your account uses a temporary password. Choose a new one to continue.'
            : 'Strictly Single-Owner System · Connected to Central Central PostgreSQL Database'
        }
      />

      {!forced && (
        <Card className="p-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
            <h2 className="font-semibold text-base flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-brand-600" />
              Owner Account Information
            </h2>
            <Badge tone="green">Single-User Protected</Badge>
          </div>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-slate-500">Owner Name</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">{me?.fullName || 'Hammad'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Username</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">{me?.username}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Email</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100">{me?.email}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Role / Privileges</dt>
              <dd>
                <Badge tone="indigo">Super Admin (Sole Owner)</Badge>
              </dd>
            </div>
          </dl>
        </Card>
      )}

      {/* Active Device Sessions Card */}
      {!forced && (
        <Card className="p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
            <div>
              <h2 className="font-semibold text-base">Active Devices & Cross-Device Sessions</h2>
              <p className="text-xs text-slate-500">
                You can log in simultaneously from your laptop and mobile phone. All devices sync to the same central database.
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={revokeAllOthers}>
              Revoke All Other Devices
            </Button>
          </div>

          {sessionsQ.isLoading ? (
            <Spinner label="Loading device sessions…" />
          ) : !sessionsQ.data?.data.length ? (
            <p className="text-sm text-slate-500">No active sessions found.</p>
          ) : (
            <div className="space-y-3">
              {sessionsQ.data.data.map((s) => (
                <div
                  key={s.id}
                  className={`flex items-center justify-between p-3 rounded-xl border ${
                    s.isCurrent
                      ? 'border-brand-300 bg-brand-50/50 dark:border-brand-800 dark:bg-brand-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      {getDeviceIcon(s.userAgent)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm text-slate-900 dark:text-slate-100">
                          {formatDeviceName(s.userAgent)}
                        </span>
                        {s.isCurrent && (
                          <Badge tone="indigo">
                            <CheckCircle2 className="h-3 w-3 mr-1 inline" /> Current Device
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        IP: {s.ip || 'Unknown'} · Signed in: {fmtDateTime(s.issuedAt)}
                      </p>
                    </div>
                  </div>
                  {!s.isCurrent && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                      loading={revokingId === s.id}
                      onClick={() => revokeSession(s.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Password Change Card */}
      <Card className="p-5">
        <h2 className="mb-1 font-semibold text-base flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-slate-600" />
          Change Password
        </h2>
        <p className="text-xs text-slate-500 mb-4">
          Never hardcode production passwords. Keep your credentials private.
        </p>
        <form onSubmit={submit} className="max-w-md space-y-4">
          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
            value={cur}
            onChange={(e) => setCur(e.target.value)}
          />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            required
            value={next}
            onChange={(e) => setNext(e.target.value)}
            hint="At least 10 characters, with letters and numbers. Must not contain your username."
          />
          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            required
            value={again}
            onChange={(e) => setAgain(e.target.value)}
            error={mismatch ? 'Passwords do not match' : undefined}
          />
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" loading={busy} disabled={!cur || !next || next !== again}>
              Change password
            </Button>
            {forced && (
              <Button type="button" variant="secondary" onClick={() => void logout()}>
                Sign out
              </Button>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}
