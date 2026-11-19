import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env, isProd } from '../../config/env.js';
import { AppError, unauthorized } from '../../lib/errors.js';
import { authenticate } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { actorFromReq } from '../audit/audit.service.js';
import * as auth from './auth.service.js';

const COOKIE = 'mrms_rt';
const resolveSameSite = (): 'strict' | 'lax' | 'none' => {
  if (env.COOKIE_SAMESITE === 'strict' || env.COOKIE_SAMESITE === 'lax' || env.COOKIE_SAMESITE === 'none') {
    return env.COOKIE_SAMESITE;
  }
  // In production if CORS_ORIGIN is cross-origin, browsers require SameSite=None + Secure=true to transmit cookies.
  const isCrossOriginProd = isProd && env.CORS_ORIGIN.startsWith('http') && !env.CORS_ORIGIN.includes('localhost');
  return isCrossOriginProd ? 'none' : 'strict';
};

const sameSiteSetting = resolveSameSite();
const cookieOpts = (expires?: Date) => ({
  httpOnly: true,
  secure: sameSiteSetting === 'none' ? true : isProd,
  sameSite: sameSiteSetting,
  path: '/api/auth',
  ...(expires ? { expires } : {}),
});

/** CSRF defence for the cookie-authenticated endpoints: browsers cannot add this header cross-site without a CORS preflight. */
const requireCsrfHeader = (req: import('express').Request, _res: Response, next: import('express').NextFunction) =>
  req.headers['x-requested-with'] === 'mrms' ? next() : next(new AppError(403, 'CSRF', 'Missing required request header.'));

const loginLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: env.RATE_LIMIT_LOGIN_MAX, standardHeaders: true, legacyHeaders: false,
  handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many sign-in attempts. Please wait a few minutes and try again.')),
});

const loginBody = z.object({ username: z.string().trim().min(1, 'Username is required').max(200), password: z.string().min(1, 'Password is required').max(200) });
const changePwBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });

function sendSession(res: Response, s: auth.SessionResult) {
  res.cookie(COOKIE, s.refreshToken, cookieOpts(s.refreshExpiresAt));
  res.json({ accessToken: s.accessToken, user: s.user });
}

export const authRouter = Router();

authRouter.post('/login', loginLimiter, validate({ body: loginBody }), async (req, res, next) => {
  try { sendSession(res, await auth.login(req.body.username, req.body.password, actorFromReq(req))); } catch (e) { next(e); }
});

authRouter.post('/refresh', requireCsrfHeader, async (req, res, next) => {
  try {
    const presented = req.cookies?.[COOKIE];
    if (!presented) throw unauthorized('Please sign in.');
    sendSession(res, await auth.refresh(presented, actorFromReq(req)));
  } catch (e) {
    if (e instanceof AppError && e.status === 401) res.clearCookie(COOKIE, cookieOpts());
    next(e);
  }
});

authRouter.post('/logout', requireCsrfHeader, async (req, res, next) => {
  try {
    await auth.logout(req.cookies?.[COOKIE], actorFromReq(req));
    res.clearCookie(COOKIE, cookieOpts());
    res.status(204).end();
  } catch (e) { next(e); }
});

authRouter.get('/me', authenticate, (req, res) => {
  const u = req.user!;
  res.json({ id: u.id, username: u.username, fullName: u.fullName, email: u.email,
    role: { id: u.roleId, code: u.roleCode, name: u.roleName }, mustChangePassword: u.mustChangePassword, permissions: [...u.permissions].sort() });
});

authRouter.post('/change-password', authenticate, validate({ body: changePwBody }), async (req, res, next) => {
  try {
    await auth.changeOwnPassword(req.user!.id, req.body.currentPassword, req.body.newPassword, actorFromReq(req));
    res.clearCookie(COOKIE, cookieOpts());
    res.json({ ok: true, message: 'Password changed. Please sign in again.' });
  } catch (e) { next(e); }
});

authRouter.get('/sessions', authenticate, async (req, res, next) => {
  try {
    const presented = req.cookies?.[COOKIE];
    const sessions = await auth.listActiveSessions(req.user!.id, presented);
    res.json({ data: sessions });
  } catch (e) { next(e); }
});

authRouter.post('/sessions/:id/revoke', authenticate, async (req, res, next) => {
  try {
    await auth.revokeSessionById(req.params.id as string, req.user!.id, actorFromReq(req));
    res.json({ ok: true, message: 'Session revoked.' });
  } catch (e) { next(e); }
});

authRouter.post('/sessions/revoke-others', authenticate, requireCsrfHeader, async (req, res, next) => {
  try {
    const presented = req.cookies?.[COOKIE];
    if (!presented) throw unauthorized('Session token missing.');
    const count = await auth.revokeOtherSessions(req.user!.id, presented, actorFromReq(req));
    res.json({ status: 'ok', ok: true, count, message: `${count} other session(s) revoked.` });
  } catch (e) { next(e); }
});
