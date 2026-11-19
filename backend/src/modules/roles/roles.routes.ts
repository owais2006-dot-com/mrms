import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/errors.js';
import { authenticate, enforcePasswordChange, requireAnyPermission, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { uuidParam } from '../../lib/validators.js';
import { actorFromReq } from '../audit/audit.service.js';
import * as svc from './roles.service.js';

const permList = z.array(z.string().min(1).max(60)).max(200);
const createBody = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{2,39}$/, 'Code: 3-40 characters, letters/numbers/underscore'),
  name: z.string().trim().min(2).max(60), description: z.string().trim().max(300).optional(), permissions: permList.default([]),
});
const setBody = z.object({ permissions: permList });

export const rolesRouter = Router();
// Guards are attached per-route (not router.use) because this router is mounted at /api and must not intercept unknown paths.
const guard = [authenticate, enforcePasswordChange];
rolesRouter.get('/roles', ...guard, requireAnyPermission('users.manage', 'roles.manage'), async (_req, res, next) => { try { res.json(await svc.listRoles()); } catch (e) { next(e); } });
rolesRouter.get('/permissions', ...guard, requirePermission('roles.manage'), async (_req, res, next) => { try { res.json(await svc.listPermissions()); } catch (e) { next(e); } });
rolesRouter.post('/roles', ...guard, requirePermission('roles.manage'), validate({ body: createBody }), async (_req, _res, next) => {
  return next(new AppError(400, 'SINGLE_USER_SYSTEM', 'MRMS is a single-owner system. Creating custom roles is disabled.'));
});
rolesRouter.put('/roles/:id/permissions', ...guard, requirePermission('roles.manage'), validate({ params: uuidParam, body: setBody }), async (_req, _res, next) => {
  return next(new AppError(400, 'SINGLE_USER_SYSTEM', 'MRMS is a single-owner system. Modifying role permissions is disabled.'));
});
