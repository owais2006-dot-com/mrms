import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ShieldCheck, CheckCircle2, Users, Wallet, PiggyBank, ArrowRight, AlertCircle } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { Card, ErrorState, PageHeader, Spinner, Badge } from '../components/ui';
import { Money, Stat, StatusBadge } from '../components/blocks';
import { fmtDate, fmtDateTime, fmtMonth, titleCase } from '../lib/format';

const COLORS: Record<string, string> = { PAID: '#10b981', PARTIAL: '#f59e0b', PENDING: '#6366f1', OVERDUE: '#ef4444', WAIVED: '#94a3b8' };
const short = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n));

export default function Dashboard() {
  const { me, can } = useAuth();
  const { money } = useSettings();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<any>('/dashboard'), refetchInterval: 60_000 });
  const chain = useQuery({ queryKey: ['chain'], enabled: can('audit.view'), queryFn: () => api<{ intact: boolean; entries: number }>('/audit-logs/verify') });

  if (q.isLoading) return <Spinner label="Loading dashboard…" />;
  if (q.isError) return <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />;

  const d = q.data;
  const u = d.units;
  const f = d.finance;

  const monthly = f?.charts?.monthlyCollection?.map((r: any) => ({ month: fmtMonth(r.month + '-01'), collected: Number(r.collected) })) ?? [];
  const trend = f?.charts?.rentTrend?.map((r: any) => ({ month: fmtMonth(r.month + '-01'), expected: Number(r.expected) })) ?? [];
  const bySection = f?.charts?.sectionCollection?.map((r: any) => ({ name: r.code, Expected: Number(r.expected), Collected: Number(r.collected) })) ?? [];
  const pie = f?.charts?.paidVsPending?.filter((r: any) => r.n > 0).map((r: any) => ({ name: titleCase(r.status), key: r.status, value: r.n })) ?? [];
  const yearly = f?.charts?.yearlyIncome?.map((r: any) => ({ year: String(r.year), income: Number(r.income) })) ?? [];

  return (
    <>
      <PageHeader
        title={`Welcome, ${me?.fullName || 'Hammad'}`}
        subtitle={`Market Rent Management System · Central Central Database · ${fmtDate(d.asOf)}`}
      />

      {/* Overdue Tenant High-Priority Alerts */}
      {f?.overdueAlerts?.length > 0 && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50/80 dark:border-red-900/60 dark:bg-red-950/40 p-4">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-red-200 dark:border-red-900/60">
            <h2 className="text-sm font-semibold text-red-800 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-red-600" />
              Overdue Rent Alerts ({f.overdueAlerts.length} Tenants)
            </h2>
            <Link to="/rent/overdue" className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline flex items-center gap-1">
              View All Overdue <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {f.overdueAlerts.slice(0, 6).map((oa: any) => (
              <div key={oa.id} className="flex items-center justify-between bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-red-100 dark:border-red-900/40">
                <div>
                  <Link to={`/tenants/${oa.id}`} className="text-xs font-semibold hover:underline text-slate-900 dark:text-slate-100">
                    {oa.tenantName}
                  </Link>
                  <p className="text-[11px] text-slate-500">{oa.phone || 'No phone'}</p>
                </div>
                <div className="text-right">
                  <span className="text-xs font-bold text-red-600 block"><Money v={oa.overdueBalance} /></span>
                  <span className="text-[10px] text-slate-400">{oa.recordsCount} record(s)</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top Occupancy & Unit Metrics */}
      <section aria-label="Units Overview" className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4 xl:grid-cols-6">
        <Stat label="Total units" value={u.total} sub={`${u.shops} shops · ${u.stalls} stalls${u.other ? ` · ${u.other} other` : ''}`} />
        <Stat label="Occupied units" value={u.occupied} tone="green" sub={u.total ? `${Math.round((u.occupied / u.total) * 100)}% occupancy` : ''} />
        <Stat label="Vacant units" value={u.vacant} tone={u.vacant ? 'amber' : undefined} />
        <Stat label="Active tenants" value={u.activeTenants ?? '—'} sub="Registered tenants" />
        <Stat label="Sections" value={u.sections} />
        {can('audit.view') ? (
          <Card className="p-4">
            <p className="text-xs text-slate-500">Audit Log Chain</p>
            {chain.isLoading ? (
              <p className="mt-1 text-sm">Verifying…</p>
            ) : (
              <p className={`mt-1 flex items-center gap-1.5 text-sm font-semibold ${chain.data?.intact ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}`}>
                <ShieldCheck className="h-4 w-4" aria-hidden />
                {chain.data?.intact ? 'Intact & Verified' : 'TAMPERING DETECTED'}
              </p>
            )}
            <p className="text-xs text-slate-500">{chain.data?.entries ?? 0} hash entries</p>
          </Card>
        ) : <div />}
      </section>

      {/* Financial Overview (Actual DB records) */}
      {f && (
        <>
          <section aria-label="Financial Summary" className="mb-2">
            <h2 className="mb-3 font-semibold text-base text-slate-900 dark:text-slate-100">
              Financial Summary ({fmtMonth(d.month + '-01')})
            </h2>
          </section>

          <section className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-6">
            <Stat label="Expected rent" value={money(f.expected)} />
            <Stat label="Collected rent" value={money(f.collected)} tone="green" />
            <Stat label="Pending this month" value={money(f.pending)} tone="amber" />
            <Stat label="Overdue rent" value={money(f.overdue)} tone={Number(f.overdue) ? 'red' : undefined} />
            <Stat label="Advance balance" value={money(f.advanceBalance ?? 0)} sub="Unallocated credits" tone="indigo" />
            <Stat label="Security deposits" value={money(f.totalSecurityDeposits ?? 0)} sub="Segregated deposits" />
          </section>

          {/* Collection Rate Progress */}
          <div className="mb-6 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="w-full sm:w-auto">
              <span className="text-sm font-medium">Monthly Collection Rate</span>
              <p className="text-xs text-slate-500">{money(f.collected)} of {money(f.expected)} collected</p>
            </div>
            <div className="w-full sm:w-96 flex items-center gap-3">
              <div className="flex-1 h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${Math.min(100, f.collectionRate)}%` }} />
              </div>
              <span className="text-sm font-bold">{f.collectionRate}%</span>
            </div>
          </div>

          {/* Financial Charts */}
          <section className="mb-6 grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h3 className="mb-3 font-semibold text-sm">Monthly Collection (Past 12 Months)</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthly}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="month" fontSize={11} />
                    <YAxis tickFormatter={short} fontSize={11} width={40} />
                    <Tooltip formatter={(v) => money(Number(v))} />
                    <Bar dataKey="collected" name="Collected" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4">
              <h3 className="mb-3 font-semibold text-sm">Section-wise Collection ({fmtMonth(d.month + '-01')})</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={bySection}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" fontSize={11} />
                    <YAxis tickFormatter={short} fontSize={11} width={40} />
                    <Tooltip formatter={(v) => money(Number(v))} />
                    <Legend />
                    <Bar dataKey="Expected" fill="#c7d2fe" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Collected" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4">
              <h3 className="mb-3 font-semibold text-sm">Paid vs Pending (Rent Records This Month)</h3>
              {pie.length ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={pie} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2} label={(e) => `${e.name} ${e.value}`}>
                        {pie.map((p: any) => (
                          <Cell key={p.key} fill={COLORS[p.key] ?? '#94a3b8'} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-16 text-center text-sm text-slate-500">No rent generated for this month yet.</p>
              )}
            </Card>

            <Card className="p-4">
              <h3 className="mb-3 font-semibold text-sm">Rent Trend & Yearly Income</h3>
              <div className="h-32">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="month" fontSize={10} />
                    <YAxis tickFormatter={short} fontSize={10} width={36} />
                    <Tooltip formatter={(v) => money(Number(v))} />
                    <Line dataKey="expected" name="Expected rent" stroke="#4f46e5" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 h-28">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={yearly}>
                    <XAxis dataKey="year" fontSize={11} />
                    <YAxis tickFormatter={short} fontSize={10} width={36} />
                    <Tooltip formatter={(v) => money(Number(v))} />
                    <Bar dataKey="income" name="Annual Income" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </section>
        </>
      )}

      {/* Activity & Quick Alerts */}
      <section className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-semibold text-sm">Contracts Expiring Soon</h3>
            <Link to="/contracts?status=EXPIRING_SOON" className="text-xs text-brand-700 dark:text-brand-400 hover:underline">
              View all
            </Link>
          </div>
          {d.contractsExpiring.length === 0 ? (
            <p className="flex items-center gap-2 py-6 text-sm text-slate-500">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              No contracts expire within {d.expiryWarningDays} days.
            </p>
          ) : (
            <ul className="space-y-2">
              {d.contractsExpiring.map((c: any) => (
                <li key={c.id}>
                  <Link to={`/contracts/${c.id}`} className="flex items-center justify-between rounded-lg p-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                    <span>
                      <span className="font-medium">{c.unitCode}</span> <span className="text-slate-500">· {c.tenantName}</span>
                    </span>
                    <span className={`flex items-center gap-1 text-xs font-medium ${c.daysLeft < 0 ? 'text-red-600' : c.daysLeft <= 14 ? 'text-red-600' : 'text-amber-600'}`}>
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                      {c.daysLeft < 0 ? `Expired ${-c.daysLeft}d ago` : `${c.daysLeft} days`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {f && (
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-semibold text-sm">Recent Payments</h3>
              <Link to="/payments" className="text-xs text-brand-700 dark:text-brand-400 hover:underline">
                View all
              </Link>
            </div>
            {f.recentPayments.length === 0 ? (
              <p className="py-6 text-sm text-slate-500">No payments yet.</p>
            ) : (
              <ul className="space-y-2">
                {f.recentPayments.map((p: any) => (
                  <li key={p.id}>
                    <Link to={`/payments/${p.id}`} className="flex items-center justify-between rounded-lg p-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                      <span>
                        <span className="font-medium">{p.unitCode ?? '—'}</span> <span className="text-slate-500">· {p.tenantName}</span>
                        <span className="block text-xs text-slate-500">
                          {fmtDate(p.paymentDate)} · {p.receiptNo}
                        </span>
                      </span>
                      <Money v={p.amount} className="font-semibold" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        <Card className="p-4">
          <h3 className="mb-3 font-semibold text-sm">Recent Audit Activities</h3>
          {d.recentActivity.length === 0 ? (
            <p className="py-6 text-sm text-slate-500">No activity yet.</p>
          ) : (
            <ul className="space-y-3">
              {d.recentActivity.map((a: any) => (
                <li key={a.id} className="text-sm">
                  <p>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{a.username ?? 'system'}</span>{' '}
                    <span className="text-slate-600 dark:text-slate-400">{titleCase(a.action).toLowerCase()}</span>
                    {a.entityLabel ? <span className="text-slate-500"> · {a.entityLabel}</span> : null}
                  </p>
                  <p className="text-xs text-slate-400">{fmtDateTime(a.occurredAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>
    </>
  );
}
