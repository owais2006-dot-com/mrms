import type { RequestHandler } from 'express';
import { pool } from '../db/pool.js';
import { unauthorized, forbidden, AppError } from '../lib/errors.js';
import { verifyAccessToken } from '../lib/tokens.js';
import { loadPermissions } from '../modules/roles/permissions.js';

/**
 * Validates the bearer token AND re-checks the user in the database on every request,
 * so disabling a user or changing a role takes effect immediately (no stale-token window).
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    let claims;
    try { claims = verifyAccessToken(header.slice(7)); } catch { throw unauthorized('Your session has expired. Please sign in again.'); }

    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password,
              r.id AS role_id, r.code AS role_code, r.name AS role_name
         FROM users u JOIN roles r ON r.id = u.role_id
        WHERE u.id = $1 AND u.record_status = 'ACTIVE'`, [claims.sub]);
    const u = rows[0];
    if (!u || !u.is_active) throw unauthorized('Your account is not active.');

    req.user = {
      id: u.id, username: u.username, fullName: u.full_name, email: u.email,
      roleId: u.role_id, roleCode: u.role_code, roleName: u.role_name,
      mustChangePassword: u.must_change_password,
      permissions: await loadPermissions(u.role_id, u.role_code),
    };
    next();
  } catch (e) { next(e); }
};

/** Blocks everything except the password-change flow until a temporary password has been replaced. */
export const enforcePasswordChange: RequestHandler = (req, _res, next) => {
  if (req.user?.mustChangePassword) {
    return next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'You must change your temporary password before continuing.'));
  }
  next();
};

/** Server-side authorization. The caller needs ALL listed permissions. */
export const requirePermission = (...codes: string[]): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  const missing = codes.filter((c) => !req.user!.permissions.has(c));
  if (missing.length) return next(forbidden());
  next();
};

/** The caller needs AT LEAST ONE of the listed permissions. */
export const requireAnyPermission = (...codes: string[]): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!codes.some((c) => req.user!.permissions.has(c))) return next(forbidden());
  next();
};
