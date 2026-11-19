import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { h, like } from '../../lib/http.js';
import { authenticate, enforcePasswordChange } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';

export const searchRouter = Router();
searchRouter.get('/', authenticate, enforcePasswordChange, validate({ query: z.object({ q: z.string().trim().min(2, 'Type at least 2 characters').max(80) }) }), h(async (req, res) => {
  const q = (req.query as { q: string }).q; const p = like(q); const digits = like(q.replace(/[\s-]/g, '')); const has = (x: string) => req.user!.permissions.has(x);
  const out: Record<string, unknown[]> = {};
  if (has('tenants.view')) out.tenants = (await pool.query(`SELECT id, full_name AS title, concat_ws(' · ', business_name, phone) AS subtitle FROM tenants WHERE record_status='ACTIVE' AND (full_name ILIKE $1 OR business_name ILIKE $1 OR cnic ILIKE $1 OR replace(cnic,'-','') ILIKE $2 OR phone ILIKE $2 OR alt_phone ILIKE $2) ORDER BY full_name LIMIT 5`, [p, digits])).rows;
  if (has('units.view')) out.units = (await pool.query(`SELECT u.id, u.unit_code AS title, concat_ws(' · ', s.name, u.status::text) AS subtitle FROM units u JOIN sections s ON s.id=u.section_id WHERE u.record_status='ACTIVE' AND (u.unit_code ILIKE $1 OR s.name ILIKE $1) ORDER BY u.unit_code LIMIT 5`, [p])).rows;
  if (has('sections.view')) out.sections = (await pool.query(`SELECT id, code || ' — ' || name AS title, '' AS subtitle FROM sections WHERE record_status='ACTIVE' AND (code ILIKE $1 OR name ILIKE $1) ORDER BY code LIMIT 5`, [p])).rows;
  if (has('contracts.view')) out.contracts = (await pool.query(`SELECT c.id, c.contract_no AS title, concat_ws(' · ', t.full_name, u.unit_code) AS subtitle FROM contracts c JOIN tenants t ON t.id=c.tenant_id JOIN units u ON u.id=c.unit_id WHERE c.record_status<>'DELETED' AND (c.contract_no ILIKE $1 OR t.full_name ILIKE $1) ORDER BY c.contract_no DESC LIMIT 5`, [p])).rows;
  if (has('payments.view')) out.payments = (await pool.query(`SELECT p.id, p.receipt_no AS title, concat_ws(' · ', t.full_name, p.amount::text) AS subtitle FROM payments p JOIN tenants t ON t.id=p.tenant_id WHERE p.kind='PAYMENT' AND (p.receipt_no ILIKE $1 OR p.reference_no ILIKE $1) ORDER BY p.created_at DESC LIMIT 5`, [p])).rows;
  res.json(out);
}));
