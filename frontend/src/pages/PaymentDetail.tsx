import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Download, Pencil, Printer, FileText, CheckCircle2 } from 'lucide-react';
import { api, apiBlob, saveBlob } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, ResponsiveTable, Spinner } from '../components/ui';
import { Detail, DocumentsPanel, FilePreview, HistoryPanel, Money, StatusBadge, Tabs, useReasonAction } from '../components/blocks';
import { fmtDate, fmtDateTime, fmtMonth } from '../lib/format';
import { PaymentModal } from './Payments';

export async function printBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  f.src = url;
  document.body.appendChild(f);
  f.onload = () => {
    f.contentWindow?.focus();
    f.contentWindow?.print();
    setTimeout(() => {
      f.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
}

export default function PaymentDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState('receipt');
  const [preview, setPreview] = useState(false);
  const [correct, setCorrect] = useState(false);
  const [busy, setBusy] = useState('');

  const q = useQuery({ queryKey: ['payment', id], queryFn: () => api<any>(`/payments/${id}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['payment', id] });
    void qc.invalidateQueries({ queryKey: ['payments'] });
  };

  const voidA = useReasonAction(
    (reason) => api(`/payments/${id}/void`, { method: 'POST', body: { reason } }),
    'Payment voided — the rent balance has been restored',
    refresh
  );

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} />;

  const p = q.data;
  const isPayment = p.kind === 'PAYMENT';
  const posted = p.status === 'POSTED';
  const hasAdvance = !!p.advanceCredit;

  const run = (k: string, fn: () => Promise<void>) => async () => {
    setBusy(k);
    try {
      await fn();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <Link to="/payments" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
        <ArrowLeft className="h-4 w-4" />All payments
      </Link>

      <PageHeader
        title={p.receiptNo ?? 'Reversal entry'}
        subtitle={
          <span className="flex items-center gap-2">
            <StatusBadge status={isPayment ? p.status : 'REVERSAL'} />
            {p.tenantName}
          </span> as any
        }
        actions={
          isPayment && (
            <div className="flex flex-wrap gap-2">
              {can('receipts.view') && (
                <>
                  <Button
                    variant="secondary"
                    loading={busy === 'p'}
                    onClick={run('p', async () => printBlob(await apiBlob(`/payments/${id}/receipt.pdf`)))}
                  >
                    <Printer className="h-4 w-4" />
                    Print A4 Receipt
                  </Button>
                  <Button
                    variant="secondary"
                    loading={busy === 'compact'}
                    onClick={run('compact', async () => printBlob(await apiBlob(`/payments/${id}/receipt.pdf?format=compact`)))}
                  >
                    <FileText className="h-4 w-4" />
                    Print Thermal (80mm)
                  </Button>
                  <Button
                    variant="secondary"
                    loading={busy === 'd'}
                    onClick={run('d', async () => saveBlob(await apiBlob(`/payments/${id}/receipt.pdf`, { download: 1 }), `${p.receiptNo}.pdf`))}
                  >
                    <Download className="h-4 w-4" />
                    Download PDF
                  </Button>
                </>
              )}
              {can('payments.void') && posted && (
                <>
                  <Button variant="secondary" onClick={() => setCorrect(true)}>
                    <Pencil className="h-4 w-4" />
                    Correct
                  </Button>
                  <Button variant="danger" onClick={() => voidA.open()}>
                    <Ban className="h-4 w-4" />
                    Void
                  </Button>
                </>
              )}
            </div>
          )
        }
      />

      {p.status === 'VOIDED' && (
        <div role="status" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <b>This payment was voided</b> on {fmtDateTime(p.voidedAt)}. Reason: {p.voidReason}.
          {p.replacedByPaymentId && (
            <> It was replaced by <Link className="underline font-semibold" to={`/payments/${p.replacedByPaymentId}`}>the corrected payment</Link>.</>
          )}
        </div>
      )}

      {!isPayment && (
        <div role="status" className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-800 dark:bg-slate-900">
          This is an auditable reversal entry created when <Link className="text-brand-700 underline" to={`/payments/${p.reversesPaymentId}`}>a payment</Link> was voided.
        </div>
      )}

      {/* Advance Credit Surplus Banner */}
      {hasAdvance && (
        <div className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50/70 dark:border-indigo-900/50 dark:bg-indigo-950/30 p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <p className="text-sm font-semibold text-indigo-900 dark:text-indigo-200">
                Advance Payment Surplus Retained: <Money v={p.advanceCredit.amount} />
              </p>
              <p className="text-xs text-indigo-700 dark:text-indigo-300">
                This amount exceeded the rent due and was preserved as advance credit. Available Balance: <Money v={p.advanceCredit.balance} />
              </p>
            </div>
          </div>
          <Badge tone="indigo">{p.advanceCredit.status}</Badge>
        </div>
      )}

      <Card className="mb-6 p-5">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Total Amount Received">
            <Money v={p.amount} className="text-lg font-bold text-slate-900 dark:text-white" />
          </Detail>
          <Detail label="Payment Date">{fmtDate(p.paymentDate)}</Detail>
          <Detail label="Payment Method">{p.method.replace('_', ' ')}</Detail>
          <Detail label="Reference #">{p.referenceNo || '—'}</Detail>
          <Detail label="Tenant">
            <Link className="text-brand-700 dark:text-brand-400 hover:underline font-medium" to={`/tenants/${p.tenantId}`}>
              {p.tenantName}
            </Link>
          </Detail>
          <Detail label="Unit / Shop">
            {p.unitId ? (
              <Link className="text-brand-700 dark:text-brand-400 hover:underline font-medium" to={`/units/${p.unitId}`}>
                {p.unitCode}
              </Link>
            ) : (
              'Multiple Units / Unspecified'
            )}
          </Detail>
          <Detail label="Received By">
            <span className="font-semibold text-slate-900 dark:text-slate-100">{p.receivedByName || 'Hammad'}</span>
          </Detail>
          <Detail label="Recorded At">{fmtDateTime(p.createdAt)}</Detail>
          {p.notes && (
            <div className="sm:col-span-2">
              <Detail label="Notes">{p.notes}</Detail>
            </div>
          )}
        </dl>
      </Card>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'receipt', label: 'Rent Allocations', count: p.allocations.length },
          ...(isPayment ? [{ id: 'docs', label: 'Documents' }] : []),
          { id: 'audit', label: 'Audit Trail' },
        ]}
      />

      <Card>
        {tab === 'receipt' ? (
          p.allocations.length ? (
            <ResponsiveTable
              caption="Allocations"
              rows={p.allocations}
              rowKey={(a: any) => a.id}
              columns={[
                { key: 'm', header: 'Rent Month', primary: true, cell: (a: any) => fmtMonth(a.periodMonth) },
                { key: 'u', header: 'Unit', cell: (a: any) => a.unitCode },
                { key: 'a', header: 'Amount Applied', cell: (a: any) => <Money v={a.amount} className="font-semibold" /> },
              ]}
            />
          ) : (
            <EmptyState
              title="No rent obligations cleared"
              text="This payment was retained entirely as advance credit for future rent."
            />
          )
        ) : tab === 'docs' ? (
          <div className="p-4">
            <DocumentsPanel entityType="PAYMENT" entityId={id!} canUpload={can('payments.record')} />
          </div>
        ) : (
          <div className="p-4">
            <HistoryPanel type="payment" id={id!} />
          </div>
        )}
      </Card>

      {preview && (
        <FilePreview open path={`/payments/${id}/receipt.pdf`} name={`${p.receiptNo}.pdf`} onClose={() => setPreview(false)} />
      )}
      {correct && (
        <PaymentModal
          open
          onClose={() => setCorrect(false)}
          correct={{ paymentId: p.id, tenantId: p.tenantId, tenantName: p.tenantName }}
          onDone={refresh}
        />
      )}
      {voidA.dialog({
        title: 'Void payment',
        message: (
          <>
            This marks receipt <b>{p.receiptNo}</b> as voided, posts a reversal entry and restores the rent balance.
            Nothing is deleted.
          </>
        ),
        confirmLabel: 'Void payment',
      })}
    </>
  );
}
