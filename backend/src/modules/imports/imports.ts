import { Router } from 'express';
import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';
import multer from 'multer';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { h, reason } from '../../lib/http.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, uuidParam } from '../../lib/validators.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';
import { tenantBody } from '../tenants/tenants.js';
import { money } from '../../lib/http.js';

const guard = [authenticate, enforcePasswordChange, requirePermission('data.import')];
export const importsRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const MAX_ROWS = 5000;

const TENANT_COLS = ['full_name', 'father_husband_name', 'cnic', 'phone', 'alt_phone', 'email', 'address', 'business_name', 'business_type', 'emergency_contact_name', 'emergency_contact_phone', 'notes'];
const UNIT_COLS = ['section_code', 'unit_type_code', 'unit_number', 'unit_code', 'floor_location', 'area_sqft', 'default_rent'];
const COLS: Record<string, string[]> = { TENANTS: TENANT_COLS, UNITS: UNIT_COLS };
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

async function readRows(file: Express.Multer.File): Promise<Record<string, string>[]> {
  const name = file.originalname.toLowerCase(); let raw: string[][];
  if (name.endsWith('.csv') || name.endsWith('.txt')) raw = parseCsv(file.buffer.toString('utf8').replace(/^\ufeff/, ''), { skip_empty_lines: true, relax_column_count: true, trim: true });
  else if (name.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(file.buffer as any); const ws = wb.worksheets[0]; if (!ws) throw badRequest('The workbook has no sheets.');
    raw = []; ws.eachRow((row) => raw.push((row.values as any[]).slice(1).map((v) => (v === null || v === undefined ? '' : typeof v === 'object' && 'text' in v ? String(v.text) : String(v)).trim())));
  } else throw badRequest('Upload a .csv or .xlsx file.');
  if (raw.length < 2) throw badRequest('The file has no data rows.');
  if (raw.length - 1 > MAX_ROWS) throw badRequest(`Too many rows (maximum ${MAX_ROWS} per import).`);
  const headers = raw[0]!.map((x) => x.toLowerCase().replace(/[\s-]+/g, '_'));
  return raw.slice(1).map((r) => Object.fromEntries(headers.map((hd, i) => [hd, (r[i] ?? '').trim()])));
}

importsRouter.get('/template/:entity', ...guard, (req, res, next) => {
  const e = String(req.params.entity).toUpperCase(); if (!COLS[e]) return next(notFound('Template'));
  const sample = e === 'TENANTS' ? 'Muhammad Ahmed,Abdul Rahman,42101-1234567-1,03001234567,,ahmed@example.com,"Main Bazaar",General Store,Retail,Ali,03007654321,' : 'A,SHOP,S01,,Ground,120,50000';
  res.type('text/csv').setHeader('Content-Disposition', `attachment; filename="${e.toLowerCase()}-template.csv"`).send(COLS[e]!.join(',') + '\r\n' + sample + '\r\n');
});

importsRouter.post('/jobs/:entity', ...guard, upload.single('file'), h(async (req, res) => {
  const entity = String(req.params.entity).toUpperCase() as 'TENANTS' | 'UNITS'; if (!COLS[entity]) throw badRequest('Only tenants and units can be imported.');
  if (!req.file) throw badRequest('Choose a file.');
  const rows = await readRows(req.file); const headers = Object.keys(rows[0]!); const missing = (entity === 'TENANTS' ? ['full_name', 'phone'] : ['section_code', 'unit_type_code', 'unit_number']).filter((c) => !headers.includes(c));
  if (missing.length) throw badRequest(`Missing required column(s): ${missing.join(', ')}. Download the template for the exact layout.`);
  const sections = new Map((await pool.query(`SELECT code, id FROM sections WHERE record_status='ACTIVE'`)).rows.map((r) => [r.code.toUpperCase(), r.id]));
  const types = new Map((await pool.query(`SELECT code, id, code_prefix FROM unit_types WHERE is_active`)).rows.map((r) => [r.code.toUpperCase(), r]));
  const existingCnic = new Set((await pool.query(`SELECT cnic FROM tenants WHERE cnic IS NOT NULL AND record_status<>'DELETED'`)).rows.map((r) => r.cnic));
  const existingTenantKey = new Set((await pool.query(`SELECT lower(full_name)||'|'||phone AS k FROM tenants WHERE record_status<>'DELETED'`)).rows.map((r) => r.k));
  const existingUnits = new Set((await pool.query(`SELECT upper(unit_code) AS c FROM units WHERE record_status<>'DELETED'`)).rows.map((r) => r.c));
  const seen = new Set<string>(); const out: { n: number; raw: any; status: 'VALID' | 'ERROR' | 'DUPLICATE'; errors: string[] | null; data?: any }[] = [];
  rows.forEach((raw, i) => {
    const errors: string[] = []; let data: any; let status: 'VALID' | 'ERROR' | 'DUPLICATE' = 'VALID';
    if (entity === 'TENANTS') {
      const p = tenantBody.safeParse(Object.fromEntries(Object.entries(raw).filter(([k]) => TENANT_COLS.includes(k)).map(([k, v]) => [camel(k), v])));
      if (!p.success) p.error.issues.forEach((x) => errors.push(`${x.path.join('.')}: ${x.message}`)); else {
        data = p.data; const key = data.cnic ? 'c:' + data.cnic : 'n:' + data.fullName.toLowerCase() + '|' + data.phone;
        if ((data.cnic && existingCnic.has(data.cnic)) || existingTenantKey.has(data.fullName.toLowerCase() + '|' + data.phone)) { status = 'DUPLICATE'; errors.push('Already exists in the system'); }
        else if (seen.has(key)) { status = 'DUPLICATE'; errors.push('Repeated earlier in this file'); } else seen.add(key);
      }
    } else {
      const sec = sections.get((raw.section_code ?? '').toUpperCase()); const typ = types.get((raw.unit_type_code ?? '').toUpperCase());
      if (!sec) errors.push(`Unknown section "${raw.section_code}"`); if (!typ) errors.push(`Unknown unit type "${raw.unit_type_code}"`);
      if (!/^[A-Za-z0-9._-]{1,20}$/.test(raw.unit_number ?? '')) errors.push('Invalid unit number');
      const area = raw.area_sqft ? Number(raw.area_sqft) : null; if (area !== null && !(area >= 0)) errors.push('Area must be a positive number');
      const rent = money.safeParse(raw.default_rent || '0'); if (!rent.success) errors.push('Invalid default_rent');
      if (!errors.length) {
        const num = raw.unit_number!.toUpperCase().startsWith(typ.code_prefix.toUpperCase()) ? raw.unit_number! : typ.code_prefix + raw.unit_number!;
        const code = raw.unit_code || `${raw.section_code!.toUpperCase()}-${num}`;
        data = { sectionId: sec, unitTypeId: typ.id, unitNumber: num, unitCode: code, floorLocation: raw.floor_location || null, areaSqft: area, defaultRent: (rent as any).data };
        if (existingUnits.has(code.toUpperCase())) { status = 'DUPLICATE'; errors.push('Unit code already exists'); } else if (seen.has(code.toUpperCase())) { status = 'DUPLICATE'; errors.push('Repeated earlier in this file'); } else seen.add(code.toUpperCase());
      }
    }
    if (errors.length && status === 'VALID') status = 'ERROR';
    out.push({ n: i + 2, raw, status, errors: errors.length ? errors : null, data });
  });
  const counts = { total: out.length, valid: out.filter((r) => r.status === 'VALID').length, error: out.filter((r) => r.status === 'ERROR').length, duplicate: out.filter((r) => r.status === 'DUPLICATE').length };
  const jobId = await withTransaction(async (c) => {
    const j = await c.query(`INSERT INTO import_jobs (entity, filename, status, total_rows, valid_rows, error_rows, duplicate_rows, created_by) VALUES ($1,$2,'VALIDATED',$3,$4,$5,$6,$7) RETURNING id`, [entity, req.file!.originalname.slice(0, 200), counts.total, counts.valid, counts.error, counts.duplicate, req.user!.id]);
    for (const r of out) await c.query(`INSERT INTO import_rows (job_id, row_number, raw, status, errors) VALUES ($1,$2,$3,$4,$5)`, [j.rows[0].id, r.n, JSON.stringify({ ...r.raw, __data: r.data ?? null }), r.status, r.errors ? JSON.stringify(r.errors) : null]);
    await recordAudit(c, actorFromReq(req), { action: 'IMPORT_UPLOADED', module: 'import', entityType: 'import_job', entityId: j.rows[0].id, entityLabel: `${entity} · ${req.file!.originalname}`, newValue: counts });
    return j.rows[0].id as string;
  });
  res.status(201).json({ id: jobId, entity, ...counts, message: 'Nothing has been imported yet. Review the preview, then confirm.' });
}));

const JOB = `SELECT j.id, j.entity, j.filename, j.status, j.total_rows AS total, j.valid_rows AS valid, j.error_rows AS errors, j.duplicate_rows AS duplicates, j.created_at AS "createdAt", j.committed_at AS "committedAt", u.full_name AS "createdByName" FROM import_jobs j LEFT JOIN users u ON u.id=j.created_by`;
importsRouter.get('/jobs', ...guard, h(async (_req, res) => { res.json((await pool.query(`${JOB} ORDER BY j.created_at DESC LIMIT 30`)).rows); }));
importsRouter.get('/jobs/:id', ...guard, validate({ params: uuidParam, query: pagination.extend({ status: z.enum(['VALID', 'ERROR', 'DUPLICATE']).optional(), pageSize: z.coerce.number().int().min(1).max(200).default(50) }) }), h(async (req, res) => {
  const f = req.query as any; const job = (await pool.query(`${JOB} WHERE j.id=$1`, [req.params.id])).rows[0]; if (!job) throw notFound('Import');
  const args: unknown[] = [req.params.id]; if (f.status) args.push(f.status);
  const total = await pool.query(`SELECT count(*)::int n FROM import_rows WHERE job_id=$1 ${f.status ? 'AND status=$2' : ''}`, args);
  const rows = await pool.query(`SELECT row_number AS "row", status, errors, raw - '__data' AS raw FROM import_rows WHERE job_id=$1 ${f.status ? 'AND status=$2' : ''} ORDER BY row_number LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, args);
  res.json({ job, data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n });
}));

importsRouter.post('/jobs/:id/commit', ...guard, validate({ params: uuidParam }), h(async (req, res) => {
  const result = await withTransaction(async (c) => {
    const job = (await c.query('SELECT * FROM import_jobs WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0]; if (!job) throw notFound('Import');
    if (job.status !== 'VALIDATED') throw conflict(`This import is already ${job.status.toLowerCase().replace('_', ' ')}.`);
    const rows = (await c.query(`SELECT id, raw FROM import_rows WHERE job_id=$1 AND status='VALID' ORDER BY row_number`, [job.id])).rows; let created = 0;
    for (const r of rows) {
      const d = r.raw.__data; let id: string;
      if (job.entity === 'TENANTS') id = (await c.query(`INSERT INTO tenants (full_name, father_husband_name, cnic, phone, alt_phone, email, address, business_name, business_type, emergency_contact_name, emergency_contact_phone, notes, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
        [d.fullName, d.fatherHusbandName, d.cnic ?? null, d.phone, d.altPhone ?? null, d.email ?? null, d.address, d.businessName, d.businessType, d.emergencyContactName, d.emergencyContactPhone ?? null, d.notes, req.user!.id])).rows[0].id;
      else id = (await c.query(`INSERT INTO units (section_id, unit_type_id, unit_number, unit_code, floor_location, area_sqft, default_rent, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
        [d.sectionId, d.unitTypeId, d.unitNumber, d.unitCode, d.floorLocation, d.areaSqft, d.defaultRent, req.user!.id])).rows[0].id;
      await c.query('UPDATE import_rows SET created_entity_id=$2 WHERE id=$1', [r.id, id]); created++;
    }
    await c.query(`UPDATE import_jobs SET status='COMMITTED', committed_at=now() WHERE id=$1`, [job.id]);
    await recordAudit(c, actorFromReq(req), { action: 'IMPORT_COMMITTED', module: 'import', entityType: 'import_job', entityId: job.id, entityLabel: `${job.entity} · ${job.filename}`, newValue: { created, skippedErrors: job.error_rows, skippedDuplicates: job.duplicate_rows } });
    return { created, skippedErrors: job.error_rows, skippedDuplicates: job.duplicate_rows };
  });
  res.json(result);
}));

/** Undo a committed import: the created records go to the Recycle Bin (soft delete). Blocked if any of them is already in use. */
importsRouter.post('/jobs/:id/rollback', ...guard, validate({ params: uuidParam, body: z.object({ reason }) }), h(async (req, res) => {
  await withTransaction(async (c) => {
    const job = (await c.query('SELECT * FROM import_jobs WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0]; if (!job) throw notFound('Import');
    if (job.status !== 'COMMITTED') throw conflict('Only a committed import can be rolled back.');
    const ids = (await c.query('SELECT created_entity_id AS id FROM import_rows WHERE job_id=$1 AND created_entity_id IS NOT NULL', [job.id])).rows.map((r) => r.id);
    const table = job.entity === 'TENANTS' ? 'tenants' : 'units';
    const used = await c.query(job.entity === 'TENANTS' ? `SELECT count(*)::int n FROM contracts WHERE tenant_id = ANY($1)` : `SELECT count(*)::int n FROM contracts WHERE unit_id = ANY($1)`, [ids]);
    if (used.rows[0].n) throw conflict('Some imported records already have contracts. Terminate and remove those first.');
    await c.query(`UPDATE ${table} SET record_status='DELETED', deleted_at=now(), deleted_by=$2, deletion_reason=$3 WHERE id = ANY($1) AND record_status<>'DELETED'`, [ids, req.user!.id, `Import rolled back: ${req.body.reason}`]);
    await c.query(`UPDATE import_jobs SET status='ROLLED_BACK' WHERE id=$1`, [job.id]);
    await recordAudit(c, actorFromReq(req), { action: 'IMPORT_ROLLED_BACK', module: 'import', entityType: 'import_job', entityId: job.id, entityLabel: `${job.entity} · ${job.filename}`, newValue: { recordsMovedToRecycleBin: ids.length }, reason: req.body.reason });
  });
  res.json({ ok: true });
}));
