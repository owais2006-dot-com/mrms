import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { AppError, badRequest, forbidden, notFound } from '../../lib/errors.js';
import { h, like, optText, reason, Where } from '../../lib/http.js';
import { readFile, saveFile, sniff } from '../../lib/storage.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';

const guard = [authenticate, enforcePasswordChange];
export const documentsRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

// Uploading to a record requires the right to manage that kind of record.
const ENTITY: Record<string, { table: string; label: string; perm: string; view: string }> = {
  TENANT: { table: 'tenants', label: 'full_name', perm: 'tenants.manage', view: 'tenants.view' },
  UNIT: { table: 'units', label: 'unit_code', perm: 'units.manage', view: 'units.view' },
  CONTRACT: { table: 'contracts', label: 'contract_no', perm: 'contracts.manage', view: 'contracts.view' },
  PAYMENT: { table: 'payments', label: 'receipt_no', perm: 'payments.record', view: 'payments.view' },
};
const DOC_TYPES = ['CNIC', 'CNIC_FRONT', 'CNIC_BACK', 'RENT_AGREEMENT', 'SECURITY_DEPOSIT_RECEIPT', 'BUSINESS', 'PHOTO', 'PAYMENT_EVIDENCE', 'OTHER'];

const SELECT = `SELECT d.id, d.entity_type AS "entityType", d.entity_id AS "entityId", d.doc_type AS "docType", d.original_filename AS "filename", d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes",
  d.description, d.created_at AS "createdAt", u.full_name AS "uploadedByName", d.record_status AS "recordStatus" FROM documents d LEFT JOIN users u ON u.id=d.uploaded_by`;

const listQ = pagination.extend({ entityType: z.enum(['TENANT', 'UNIT', 'CONTRACT', 'PAYMENT']).optional(), entityId: z.string().uuid().optional(), docType: z.string().max(40).optional(), q: z.string().trim().max(100).optional() });
documentsRouter.get('/', ...guard, requirePermission('documents.view'), validate({ query: listQ }), h(async (req, res) => {
  const f = req.query as any; const w = new Where(); w.raw("d.record_status='ACTIVE'");
  if (f.entityType) w.add((p) => `d.entity_type=${p}`, f.entityType); if (f.entityId) w.add((p) => `d.entity_id=${p}`, f.entityId); if (f.docType) w.add((p) => `d.doc_type=${p}`, f.docType);
  if (f.q) { const p = w.arg(like(f.q)); w.raw(`(d.original_filename ILIKE ${p} OR d.description ILIKE ${p})`); }
  const total = await pool.query(`SELECT count(*)::int n FROM documents d ${w.clause}`, w.args);
  const rows = await pool.query(`${SELECT} ${w.clause} ORDER BY d.created_at DESC LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, w.args);
  // add a human label for the owning record
  for (const r of rows.rows) { const e = ENTITY[r.entityType]!; r.entityLabel = (await pool.query(`SELECT ${e.label} AS l FROM ${e.table} WHERE id=$1`, [r.entityId])).rows[0]?.l ?? '—'; }
  res.json({ data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n });
}));

documentsRouter.post('/', ...guard, requirePermission('documents.upload'), upload.single('file'), h(async (req, res) => {
  const b = z.object({ entityType: z.enum(['TENANT', 'UNIT', 'CONTRACT', 'PAYMENT']), entityId: z.string().uuid(), docType: z.string().refine((v) => DOC_TYPES.includes(v), 'Unknown document type'), description: optText(300) }).parse(req.body);
  const file = req.file; if (!file) throw badRequest('Choose a file to upload.');
  if (file.size === 0) throw badRequest('The file is empty.');
  const kind = sniff(file.buffer); if (!kind) throw badRequest('Only PDF, JPG, PNG or WebP files are accepted.');
  const ent = ENTITY[b.entityType]!; if (!req.user!.permissions.has(ent.perm)) throw forbidden();
  const owner = (await pool.query(`SELECT ${ent.label} AS l FROM ${ent.table} WHERE id=$1`, [b.entityId])).rows[0]; if (!owner) throw notFound('Record');
  const id = crypto.randomUUID(); const d = new Date(); const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${id}.${kind.ext}`;
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const clean = file.originalname.replace(/[\x00-\x1f\\/]/g, '_').replace(/\.\.+/g, '.').slice(0, 150) || `document.${kind.ext}`;
  await saveFile(key, file.buffer, kind.mime);
  try {
    await withTransaction(async (c) => {
      await c.query(`INSERT INTO documents (id, entity_type, entity_id, doc_type, original_filename, mime_type, size_bytes, sha256, storage_key, description, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, b.entityType, b.entityId, b.docType, clean, kind.mime, file.size, sha, key, b.description, req.user!.id]);
      await recordAudit(c, actorFromReq(req), { action: 'DOCUMENT_UPLOADED', module: 'documents', entityType: 'document', entityId: id, entityLabel: `${clean} → ${owner.l}`, newValue: { entityType: b.entityType, entityId: b.entityId, docType: b.docType, filename: clean, size: file.size, sha256: sha } });
    });
  } catch (e) { const { removeFile } = await import('../../lib/storage.js'); await removeFile(key); throw e; }
  res.status(201).json((await pool.query(`${SELECT} WHERE d.id=$1`, [id])).rows[0]);
}));

documentsRouter.get('/:id/file', ...guard, requirePermission('documents.view'), validate({ params: uuidParam }), h(async (req, res) => {
  const d = (await pool.query(`SELECT * FROM documents WHERE id=$1 AND record_status='ACTIVE'`, [req.params.id])).rows[0]; if (!d) throw notFound('Document');
  const ent = ENTITY[d.entity_type]!; if (!req.user!.permissions.has(ent.view)) throw forbidden();
  let buf: Buffer; try { buf = await readFile(d.storage_key); } catch { throw new AppError(410, 'FILE_MISSING', 'The stored file could not be found. Restore it from a backup.'); }
  if (crypto.createHash('sha256').update(buf).digest('hex') !== d.sha256) throw new AppError(500, 'FILE_CORRUPT', 'The stored file failed its integrity check.');
  const safeName = d.original_filename.replace(/[^\w.\- ]/g, '_');
  res.set({ 'Content-Type': d.mime_type, 'Content-Length': String(buf.length), 'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${safeName}"`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store' });
  res.send(buf);
}));

documentsRouter.delete('/:id', ...guard, requirePermission('documents.delete'), validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  await withTransaction(async (c) => {
    const d = (await c.query(`SELECT * FROM documents WHERE id=$1 AND record_status='ACTIVE' FOR UPDATE`, [req.params.id])).rows[0]; if (!d) throw notFound('Document');
    await c.query(`UPDATE documents SET record_status='DELETED', deleted_at=now(), deleted_by=$2, deletion_reason=$3 WHERE id=$1`, [d.id, req.user!.id, req.body.reason]);
    await recordAudit(c, actorFromReq(req), { action: 'DOCUMENT_DELETED', module: 'documents', entityType: 'document', entityId: d.id, entityLabel: d.original_filename, oldValue: { filename: d.original_filename, docType: d.doc_type, sha256: d.sha256 }, reason: req.body.reason });
  }); // the file itself stays in storage: the document is recoverable from the Recycle Bin
  res.status(204).end();
}));
