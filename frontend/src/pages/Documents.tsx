import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, Eye, FolderOpen } from 'lucide-react';
import { api, apiBlob, saveBlob, type Page } from '../api/client';
import { Badge, Button, EmptyState, PageHeader, type Column } from '../components/ui';
import { FilePreview, FilterSelect, ListCard, SearchBox } from '../components/blocks';
import { fmtBytes, fmtDate, titleCase } from '../lib/format';

const LINK: Record<string, string> = { TENANT: '/tenants/', UNIT: '/units/', CONTRACT: '/contracts/', PAYMENT: '/payments/' };
export default function Documents() {
  const [page, setPage] = useState(1); const [q, setQ] = useState(''); const [type, setType] = useState(''); const [dt, setDt] = useState(''); const [prev, setPrev] = useState<any>(null); const f = (fn: () => void) => { fn(); setPage(1); };
  const list = useQuery({ queryKey: ['documents', page, q, type, dt], queryFn: () => api<Page<any>>('/documents', { query: { page, pageSize: 20, q, entityType: type, docType: dt } }), placeholderData: (p) => p });
  const cols: Column<any>[] = [
    { key: 'f', header: 'File', primary: true, cell: (d) => <div><p className="font-medium">{d.filename}</p><p className="text-xs text-slate-500">{fmtBytes(Number(d.sizeBytes))}</p></div> }, { key: 't', header: 'Type', cell: (d) => <Badge tone="indigo">{titleCase(d.docType)}</Badge> },
    { key: 'o', header: 'Attached to', cell: (d) => <Link to={LINK[d.entityType] + d.entityId} className="text-brand-700 hover:underline">{titleCase(d.entityType)}: {d.entityLabel}</Link> }, { key: 'd', header: 'Uploaded', cell: (d) => `${fmtDate(d.createdAt)}${d.uploadedByName ? ' · ' + d.uploadedByName : ''}` },
    { key: 'actions', header: 'Actions', cell: (d) => <div className="flex gap-1"><Button variant="ghost" size="sm" onClick={() => setPrev(d)}><Eye className="h-4 w-4" />Preview</Button><Button variant="ghost" size="sm" onClick={async () => saveBlob(await apiBlob(`/documents/${d.id}/file`, { download: 1 }), d.filename)}><Download className="h-4 w-4" />Download</Button></div> }];
  return (
    <>
      <PageHeader title="Documents" subtitle="Every document attached to tenants, units, contracts and payments. Upload from the record itself." />
      <ListCard q={list} columns={cols} rowKey={(d) => d.id} page={page} setPage={setPage} caption="Documents"
        toolbar={<><div className="w-64"><SearchBox value={q} onChange={(v) => f(() => setQ(v))} placeholder="File name or description" label="Search documents" /></div>
          <FilterSelect label="Attached to" value={type} onChange={(v) => f(() => setType(v))}><option value="">All records</option><option value="TENANT">Tenants</option><option value="UNIT">Units</option><option value="CONTRACT">Contracts</option><option value="PAYMENT">Payments</option></FilterSelect>
          <FilterSelect label="Document type" value={dt} onChange={(v) => f(() => setDt(v))}><option value="">All types</option>{['CNIC', 'RENT_AGREEMENT', 'SECURITY_DEPOSIT_RECEIPT', 'BUSINESS', 'PHOTO', 'OTHER'].map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</FilterSelect></>}
        empty={<EmptyState icon={<FolderOpen className="h-8 w-8" />} title="No documents yet" text="Open a tenant, unit, contract or payment and use its Documents tab to upload files." />} />
      {prev && <FilePreview open path={`/documents/${prev.id}/file`} name={prev.filename} onClose={() => setPrev(null)} />}
    </>
  );
}
