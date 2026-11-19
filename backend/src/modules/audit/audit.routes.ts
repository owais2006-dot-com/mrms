import { Router } from 'express';
import { z } from 'zod';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination } from '../../lib/validators.js';
import { AppError } from '../../lib/errors.js';
import { listAudit, verifyAuditChain } from './audit.service.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const q = pagination.extend({
  module: z.string().max(40).optional(), action: z.string().max(60).optional(), userId: z.string().uuid().optional(),
  entityType: z.string().max(40).optional(), entityId: z.string().max(80).optional(),
  from: isoDate.optional(), to: isoDate.optional(), q: z.string().trim().max(100).optional(),
});

export const auditRouter = Router();
auditRouter.use(authenticate, enforcePasswordChange, requirePermission('audit.view'));
// Read-only by design: there is no create/update/delete endpoint for audit logs.
auditRouter.get('/', validate({ query: q }), async (req, res, next) => { try { res.json(await listAudit(req.query as never)); } catch (e) { next(e); } });
auditRouter.get('/verify', async (_req, res, next) => { try { res.json(await verifyAuditChain()); } catch (e) { next(e); } });

// Per-record history for detail pages. Gated by the view permission of the record's own module (not audit.view).
const HISTORY_PERM: Record<string, string> = { tenant: 'tenants.view', unit: 'units.view', contract: 'contracts.view', payment: 'payments.view', section: 'sections.view', user: 'users.manage' };
export const historyRouter = Router();
historyRouter.get('/:entityType/:id', authenticate, enforcePasswordChange, validate({ params: z.object({ entityType: z.string().max(30), id: z.string().max(80) }) }), async (req, res, next) => {
  try {
    const perm = HISTORY_PERM[req.params.entityType as string];
    if (!perm || !req.user!.permissions.has(perm)) return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'));
    const out = await listAudit({ page: 1, pageSize: 100, entityType: req.params.entityType as string, entityId: req.params.id as string });
    res.json(out.data.map((e: any) => ({ id: e.id, occurredAt: e.occurredAt, username: e.username, action: e.action, reason: e.reason, oldValue: e.oldValue, newValue: e.newValue })));
  } catch (e) { next(e); }
});
