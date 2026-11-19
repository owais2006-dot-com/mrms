import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, FilePlus2, Pencil, Trash2, Wallet, PlusCircle, CheckCircle2, Store } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, Card, EmptyState, ErrorState, PageHeader, ResponsiveTable, Spinner, Badge } from '../components/ui';
import { Detail, DocumentsPanel, FormModal, HistoryPanel, Money, Stat, StatusBadge, Tabs, useReasonAction } from '../components/blocks';
import { fmtDate, fmtMonth } from '../lib/format';
import { tenantBody, tenantFields } from './Tenants';
import { PaymentModal } from './Payments';

export default function TenantDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState('payments');
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(false);
  const [applyingAdv, setApplyingAdv] = useState(false);

  const q = useQuery({ queryKey: ['tenant', id], queryFn: () => api<any>(`/tenants/${id}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['tenant', id] });
    void qc.invalidateQueries({ queryKey: ['tenants'] });
  };

  const del = useReasonAction(
    (reason) => api(`/tenants/${id}`, { method: 'DELETE', body: { reason } }),
    'Tenant moved to Recycle Bin',
    () => nav('/tenants')
  );

  const applyAdvance = async () => {
    setApplyingAdv(true);
    try {
      const res = await api<{ appliedTotal: string; allocationsCount: number }>('/payments/apply-advance', {
        method: 'POST',
        body: { tenantId: id },
      });
      toast.success(`Rs. ${res.appliedTotal} advance credit applied across ${res.allocationsCount} rent record(s).`);
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setApplyingAdv(false);
    }
  };

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />;

  const t = q.data;
  const manage = can('tenants.manage');
  const hasActive = t.currentUnits.length > 0;
  const hasAdvance = Number(t.advanceBalance) > 0;
  const hasOutstanding = Number(t.outstanding) > 0;

  return (
    <>
      <Link to="/tenants" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
        <ArrowLeft className="h-4 w-4" />All tenants
      </Link>

      <PageHeader
        title={t.fullName}
        subtitle={[t.businessName, t.businessType].filter(Boolean).join(' · ') || undefined}
        actions={
          <>
            {can('payments.record') && hasAdvance && hasOutstanding && (
              <Button variant="secondary" loading={applyingAdv} onClick={applyAdvance}>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Apply Advance Credit
              </Button>
            )}
            {can('payments.record') && (
              <Button onClick={() => setPay(true)}>
                <Wallet className="h-4 w-4" />
                Record Payment
              </Button>
            )}
            {manage && (
              <Button variant="secondary" onClick={() => setEdit(true)}>
                <Pencil className="h-4 w-4" />
                Edit
              </Button>
            )}
            {manage && !hasActive && t.recordStatus === 'ACTIVE' && (
              <>
                <Button
                  variant="secondary"
                  onClick={async () => {
                    try {
                      await api(`/tenants/${id}/archive`, { method: 'POST' });
                      toast.success('Tenant archived');
                      refresh();
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                >
                  <Archive className="h-4 w-4" />
                  Archive
                </Button>
                <Button variant="ghost" className="text-red-600" onClick={() => del.open()}>
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
              </>
            )}
            {manage && t.recordStatus === 'ARCHIVED' && (
              <Button
                variant="secondary"
                onClick={async () => {
                  await api(`/tenants/${id}/unarchive`, { method: 'POST' });
                  refresh();
                }}
              >
                Unarchive
              </Button>
            )}
          </>
        }
      />

      {/* Financial Summary Stat Cards */}
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Stat label="Payment status" value={<StatusBadge status={t.paymentStatus === 'NONE' ? 'PENDING' : t.paymentStatus} />} />
        <Stat label="Outstanding rent" value={<Money v={t.outstanding} />} tone={Number(t.outstanding) ? 'amber' : 'green'} />
        <Stat label="Overdue rent" value={<Money v={t.overdue} />} tone={Number(t.overdue) ? 'red' : undefined} />
        <Stat label="Advance credit balance" value={<Money v={t.advanceBalance ?? 0} />} tone={hasAdvance ? 'indigo' : undefined} sub="Available for future rent" />
        <Stat label="Security deposits" value={<Money v={t.depositBalance ?? 0} />} sub="Held in escrow" />
      </div>

      {/* Multi-Shop Breakdown Card (Essential for tenants with multiple shops) */}
      {t.unitBreakdown && t.unitBreakdown.length > 0 && (
        <Card className="mb-6 p-4">
          <div className="flex items-center gap-2 mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <Store className="h-5 w-5 text-brand-600" />
            <h2 className="font-semibold text-sm">
              Units Rented ({t.unitBreakdown.length} {t.unitBreakdown.length === 1 ? 'Unit' : 'Units'} Under Contract)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="py-2 px-3">Unit</th>
                  <th className="py-2 px-3">Monthly Rent</th>
                  <th className="py-2 px-3">Unit Outstanding</th>
                  <th className="py-2 px-3">Unit Advance Balance</th>
                  <th className="py-2 px-3">Deposit Held</th>
                  <th className="py-2 px-3 text-right">Contract</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {t.unitBreakdown.map((ub: any) => (
                  <tr key={ub.unitId} className="hover:bg-slate-50 dark:hover:bg-slate-900">
                    <td className="py-2.5 px-3 font-semibold text-brand-700 dark:text-brand-400">
                      <Link to={`/units/${ub.unitId}`}>{ub.unitCode}</Link>
                    </td>
                    <td className="py-2.5 px-3"><Money v={ub.monthlyRent} /></td>
                    <td className="py-2.5 px-3 font-medium">
                      <span className={Number(ub.outstanding) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}>
                        <Money v={ub.outstanding} />
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-indigo-600 dark:text-indigo-400 font-medium">
                      <Money v={ub.advanceBalance} />
                    </td>
                    <td className="py-2.5 px-3"><Money v={ub.depositBalance} /></td>
                    <td className="py-2.5 px-3 text-right">
                      {ub.contractId && (
                        <Link to={`/contracts/${ub.contractId}`} className="text-xs text-brand-700 dark:text-brand-400 hover:underline">
                          View Contract
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Tenant Profile Details */}
      <Card className="mb-6 p-5">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Status"><StatusBadge status={t.status} /></Detail>
          <Detail label="CNIC">{t.cnic || '—'}</Detail>
          <Detail label="Primary Phone">{t.phone}</Detail>
          <Detail label="Alternate Phone">{t.altPhone || '—'}</Detail>
          <Detail label="Email">{t.email || '—'}</Detail>
          <Detail label="Father / Husband Name">{t.fatherHusbandName || '—'}</Detail>
          <Detail label="Emergency Contact">{[t.emergencyContactName, t.emergencyContactPhone].filter(Boolean).join(' · ') || '—'}</Detail>
          <Detail label="Address">{t.address || '—'}</Detail>
          {t.notes && (
            <div className="sm:col-span-2 lg:col-span-4">
              <Detail label="Notes">{t.notes}</Detail>
            </div>
          )}
        </dl>
      </Card>

      {/* Tabs */}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'payments', label: 'Payments', count: t.payments.length },
          { id: 'rent', label: 'Rent Obligations', count: t.rentRecords.length },
          { id: 'advance', label: 'Advance Credit', count: t.advanceCredits?.length ?? 0 },
          { id: 'deposits', label: 'Security Deposits', count: t.securityDeposits?.length ?? 0 },
          { id: 'contracts', label: 'Contracts', count: t.contracts.length },
          { id: 'units', label: 'Unit History', count: t.occupancyHistory.length },
          { id: 'docs', label: 'Documents', count: t.documentCount },
          { id: 'audit', label: 'Activity' },
        ]}
      />

      <Card>
        {tab === 'payments' ? (
          t.payments.length ? (
            <ResponsiveTable
              caption="Payments"
              rows={t.payments}
              rowKey={(r: any) => r.id}
              columns={[
                {
                  key: 'r',
                  header: 'Receipt #',
                  primary: true,
                  cell: (r: any) =>
                    r.receiptNo ? (
                      <Link className="text-brand-700 dark:text-brand-400 hover:underline font-medium" to={`/payments/${r.id}`}>
                        {r.receiptNo}
                      </Link>
                    ) : (
                      <span className="text-slate-500">Reversal</span>
                    ),
                },
                { key: 'd', header: 'Payment Date', cell: (r: any) => fmtDate(r.paymentDate) },
                { key: 'u', header: 'Unit', cell: (r: any) => r.unitCode ?? '—' },
                { key: 'm', header: 'Method', cell: (r: any) => r.method.replace('_', ' ') },
                { key: 'a', header: 'Amount Received', cell: (r: any) => <Money v={r.amount} className="font-semibold" /> },
                { key: 's', header: 'Status', cell: (r: any) => <StatusBadge status={r.kind === 'REVERSAL' ? 'REVERSAL' : r.status} /> },
              ]}
            />
          ) : (
            <EmptyState title="No payments recorded yet" />
          )
        ) : tab === 'rent' ? (
          t.rentRecords.length ? (
            <ResponsiveTable
              caption="Rent records"
              rows={t.rentRecords}
              rowKey={(r: any) => r.id}
              columns={[
                { key: 'm', header: 'Rent Month', primary: true, cell: (r: any) => fmtMonth(r.periodMonth) },
                { key: 'u', header: 'Unit', cell: (r: any) => r.unitCode },
                { key: 'd', header: 'Due Amount', cell: (r: any) => <Money v={Number(r.amountDue) + Number(r.lateFee)} /> },
                { key: 'p', header: 'Amount Paid', cell: (r: any) => <Money v={r.amountPaid} /> },
                { key: 'b', header: 'Remaining Balance', cell: (r: any) => <Money v={r.balance} className="font-semibold" /> },
                {
                  key: 'c',
                  header: 'Calculation',
                  cell: (r: any) =>
                    r.calculationType === 'PRORATED' ? (
                      <Badge tone="amber">Prorated ({r.calculationDetails?.daysActive}d)</Badge>
                    ) : (
                      <span className="text-xs text-slate-500">Full Month</span>
                    ),
                },
                { key: 's', header: 'Status', cell: (r: any) => <StatusBadge status={r.status} /> },
              ]}
            />
          ) : (
            <EmptyState title="No rent records found" />
          )
        ) : tab === 'advance' ? (
          t.advanceCredits?.length ? (
            <ResponsiveTable
              caption="Advance Credits"
              rows={t.advanceCredits}
              rowKey={(r: any) => r.id}
              columns={[
                { key: 'd', header: 'Date', primary: true, cell: (r: any) => fmtDate(r.createdAt) },
                { key: 'u', header: 'Unit', cell: (r: any) => r.unitCode ?? 'Market-wide' },
                { key: 'a', header: 'Total Advance', cell: (r: any) => <Money v={r.amount} /> },
                { key: 'al', header: 'Applied to Rent', cell: (r: any) => <Money v={r.allocatedAmount} /> },
                { key: 'b', header: 'Available Balance', cell: (r: any) => <Money v={r.balance} className="font-bold text-indigo-600 dark:text-indigo-400" /> },
                { key: 'n', header: 'Notes', cell: (r: any) => r.notes || '—' },
                { key: 's', header: 'Status', cell: (r: any) => <StatusBadge status={r.status} /> },
              ]}
            />
          ) : (
            <EmptyState
              title="No advance credit records"
              text="When a tenant pays more than their outstanding rent, the surplus is automatically stored here as advance credit."
            />
          )
        ) : tab === 'deposits' ? (
          t.securityDeposits?.length ? (
            <ResponsiveTable
              caption="Security Deposits"
              rows={t.securityDeposits}
              rowKey={(r: any) => r.id}
              columns={[
                { key: 'r', header: 'Receipt #', primary: true, cell: (r: any) => r.receiptNo || 'Deposit Transaction' },
                { key: 'd', header: 'Date', cell: (r: any) => fmtDate(r.transactionDate) },
                { key: 'u', header: 'Unit', cell: (r: any) => r.unitCode },
                { key: 't', header: 'Type', cell: (r: any) => <Badge tone={r.transactionType === 'RECEIVED' ? 'green' : 'amber'}>{r.transactionType}</Badge> },
                { key: 'm', header: 'Method', cell: (r: any) => r.paymentMethod.replace('_', ' ') },
                { key: 'a', header: 'Amount', cell: (r: any) => <Money v={r.amount} className="font-semibold" /> },
                { key: 'n', header: 'Notes', cell: (r: any) => r.notes || '—' },
              ]}
            />
          ) : (
            <EmptyState title="No security deposits on file" text="Security deposits are maintained in a separate ledger and are not counted as rent income." />
          )
        ) : tab === 'contracts' ? (
          t.contracts.length ? (
            <ResponsiveTable
              caption="Contracts"
              rows={t.contracts}
              rowKey={(r: any) => r.id}
              columns={[
                {
                  key: 'n',
                  header: 'Contract #',
                  primary: true,
                  cell: (r: any) => (
                    <Link className="text-brand-700 dark:text-brand-400 hover:underline font-medium" to={`/contracts/${r.id}`}>
                      {r.contractNo}
                    </Link>
                  ),
                },
                { key: 'u', header: 'Unit', cell: (r: any) => r.unitCode },
                { key: 'p', header: 'Period', cell: (r: any) => `${fmtDate(r.startDate)} → ${fmtDate(r.endDate)}` },
                { key: 'r', header: 'Monthly Rent', cell: (r: any) => <Money v={r.monthlyRent} /> },
                { key: 'd', header: 'Deposit Terms', cell: (r: any) => <Money v={r.securityDeposit} /> },
                { key: 's', header: 'Status', cell: (r: any) => <StatusBadge status={r.status} /> },
              ]}
            />
          ) : (
            <EmptyState
              title="No contracts"
              action={
                can('contracts.manage') ? (
                  <Link
                    to={`/contracts?newTenant=${id}`}
                    className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-700"
                  >
                    <FilePlus2 className="h-4 w-4" />New contract
                  </Link>
                ) : undefined
              }
            />
          )
        ) : tab === 'units' ? (
          t.occupancyHistory.length ? (
            <ResponsiveTable
              caption="Unit history"
              rows={t.occupancyHistory}
              rowKey={(r: any) => r.id}
              columns={[
                {
                  key: 'u',
                  header: 'Unit',
                  primary: true,
                  cell: (r: any) => (
                    <Link className="text-brand-700 dark:text-brand-400 hover:underline" to={`/units/${r.unitId}`}>
                      {r.unitCode}
                    </Link>
                  ),
                },
                { key: 'f', header: 'From', cell: (r: any) => fmtDate(r.startDate) },
                { key: 't', header: 'To', cell: (r: any) => (r.endDate ? fmtDate(r.endDate) : 'Present') },
              ]}
            />
          ) : (
            <EmptyState title="Never assigned to a unit" />
          )
        ) : tab === 'docs' ? (
          <div className="p-4">
            <DocumentsPanel entityType="TENANT" entityId={id!} canUpload={manage} />
          </div>
        ) : (
          <div className="p-4">
            <HistoryPanel type="tenant" id={id!} />
          </div>
        )}
      </Card>

      <FormModal
        open={edit}
        onClose={() => setEdit(false)}
        wide
        title="Edit tenant"
        fields={tenantFields}
        initial={t}
        submitLabel="Save changes"
        onSubmit={async (v) => {
          await api(`/tenants/${id}`, { method: 'PATCH', body: tenantBody(v) });
          toast.success('Tenant updated');
          setEdit(false);
          refresh();
        }}
      />

      {pay && (
        <PaymentModal
          open
          onClose={() => setPay(false)}
          tenant={{ id: t.id, name: t.fullName }}
          onDone={() => {
            setPay(false);
            refresh();
          }}
        />
      )}

      {del.dialog({
        title: 'Delete tenant',
        message: 'The tenant is moved to the Recycle Bin. Their contracts, rent, advance credits, and payment history are never deleted.',
        confirmLabel: 'Delete tenant',
      })}
    </>
  );
}
