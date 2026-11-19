import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/errors.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { pagination, phoneSchema, uuidParam } from '../../lib/validators.js';
import { actorFromReq } from '../audit/audit.service.js';
import * as svc from './users.service.js';

const username = z.string().trim().min(3, 'Username must be at least 3 characters').max(40).regex(/^[a-z0-9._-]+$/i, 'Use letters, numbers, dot, dash or underscore only');
const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(200);
const fullName = z.string().trim().min(2, 'Full name is required').max(120);
const optionalPhone = z.union([phoneSchema, z.literal('').transform(() => null), z.null()]).optional();

const createBody = z.object({
  username, email, fullName, phone: optionalPhone, roleId: z.string().uuid('Select a role'),
  password: z.string().min(1, 'Password is required').max(128), mustChangePassword: z.boolean().default(true),
});
const updateBody = z.object({ email: email.optional(), fullName: fullName.optional(), phone: optionalPhone, roleId: z.string().uuid().optional(), isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const listQuery = pagination.extend({ q: z.string().trim().max(100).optional(), roleId: z.string().uuid().optional(), status: z.enum(['active', 'disabled', 'locked']).optional() });
const resetBody = z.object({ newPassword: z.string().min(1).max(128) });
const deleteBody = z.object({ reason: z.string().trim().min(5, 'Please give a reason (at least 5 characters)').max(500) });

export const usersRouter = Router();
usersRouter.use(authenticate, enforcePasswordChange, requirePermission('users.manage'));

usersRouter.get('/', validate({ query: listQuery }), async (req, res, next) => {
  try { res.json(await svc.listUsers(req.query as never)); } catch (e) { next(e); }
});
usersRouter.get('/:id', validate({ params: uuidParam }), async (req, res, next) => {
  try { res.json(await svc.getUserById(req.params.id as string)); } catch (e) { next(e); }
});
usersRouter.post('/', validate({ body: createBody }), async (req, res, next) => {
  return next(new AppError(400, 'SINGLE_USER_SYSTEM', 'MRMS is a strictly single-user system owned solely by Hammad. Creating secondary user accounts is disabled.'));
});
usersRouter.patch('/:id', validate({ params: uuidParam, body: updateBody }), async (req, res, next) => {
  try { res.json(await svc.updateUser(req.params.id as string, req.body, actorFromReq(req))); } catch (e) { next(e); }
});
usersRouter.post('/:id/reset-password', validate({ params: uuidParam, body: resetBody }), async (req, res, next) => {
  try { await svc.adminResetPassword(req.params.id as string, req.body.newPassword, actorFromReq(req)); res.json({ ok: true }); } catch (e) { next(e); }
});
usersRouter.post('/:id/unlock', validate({ params: uuidParam }), async (req, res, next) => {
  try { await svc.unlockUser(req.params.id as string, actorFromReq(req)); res.json({ ok: true }); } catch (e) { next(e); }
});
usersRouter.delete('/:id', validate({ params: uuidParam, body: deleteBody }), async (req, res, next) => {
  try { await svc.softDeleteUser(req.params.id as string, req.body.reason, actorFromReq(req)); res.status(204).end(); } catch (e) { next(e); }
});
