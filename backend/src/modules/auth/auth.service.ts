import crypto from 'node:crypto';
import type pg from 'pg';
import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../db/pool.js';
import { AppError, badRequest, locked, unauthorized } from '../../lib/errors.js';
import { assertPasswordPolicy, burnPasswordCheck, hashPassword, verifyPassword } from '../../lib/password.js';
import { hashToken, newRefreshToken, signAccessToken } from '../../lib/tokens.js';
import { recordAudit, type AuditActor } from '../audit/audit.service.js';

export interface SessionResult { accessToken: string; refreshToken: string; refreshExpiresAt: Date; user: { id: string; username: string; fullName: string; roleCode: string; mustChangePassword: boolean } }

async function securitySettings(db: pg.Pool | pg.PoolClient) {
  const { rows } = await db.query(`SELECT value FROM settings WHERE key = 'security'`);
  const v = rows[0]?.value ?? {};
  return { maxFailed: Number(v.max_failed_logins ?? 5), lockoutMinutes: Number(v.lockout_minutes ?? 15) };
}

async function issueSession(client: pg.PoolClient, u: { id: string; username: string; full_name: string; role_code: string; must_change_password: boolean },
  actor: AuditActor, familyId: string = crypto.randomUUID()): Promise<SessionResult & { tokenId: string }> {
  const refreshToken = newRefreshToken();
  const expires = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  const ins = await client.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [u.id, familyId, hashToken(refreshToken), expires, actor.ip ?? null, actor.userAgent ?? null]);
  return {
    tokenId: ins.rows[0].id, accessToken: signAccessToken({ sub: u.id, role: u.role_code }), refreshToken, refreshExpiresAt: expires,
    user: { id: u.id, username: u.username, fullName: u.full_name, roleCode: u.role_code, mustChangePassword: u.must_change_password },
  };
}

export async function login(identifier: string, password: string, actor: AuditActor): Promise<SessionResult> {
  const genericFail = () => new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
  const { rows } = await pool.query(
    `SELECT u.*, r.code AS role_code FROM users u JOIN roles r ON r.id = u.role_id
      WHERE (u.username = $1 OR u.email = $1) AND u.record_status <> 'DELETED'`, [identifier]);
  const user = rows[0];

  if (!user) {
    await burnPasswordCheck(password); // equalise timing
    await recordAudit(pool, { ...actor, username: identifier }, { action: 'LOGIN_FAILED', module: 'auth', reason: 'unknown user' });
    throw genericFail();
  }

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    const mins = Math.max(1, Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60_000));
    await recordAudit(pool, { ...actor, userId: user.id, username: user.username }, { action: 'LOGIN_BLOCKED_LOCKED', module: 'auth', entityType: 'user', entityId: user.id });
    throw locked(`This account is temporarily locked after too many failed attempts. Try again in ${mins} minute(s).`);
  }

  const ok = await verifyPassword(user.password_hash, password);
  if (!ok) {
    const sec = await securitySettings(pool);
    const failed = user.failed_login_count + 1;
    const lock = failed >= sec.maxFailed;
    await withTransaction(async (c) => {
      await c.query(
        `UPDATE users SET failed_login_count = $2, locked_until = CASE WHEN $3 THEN now() + ($4 || ' minutes')::interval ELSE locked_until END WHERE id = $1`,
        [user.id, lock ? 0 : failed, lock, String(sec.lockoutMinutes)]);
      await recordAudit(c, { ...actor, userId: user.id, username: user.username },
        { action: lock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED', module: 'auth', entityType: 'user', entityId: user.id, reason: 'wrong password' });
    });
    throw genericFail();
  }

  if (!user.is_active || user.record_status !== 'ACTIVE') {
    await recordAudit(pool, { ...actor, userId: user.id, username: user.username }, { action: 'LOGIN_BLOCKED_DISABLED', module: 'auth', entityType: 'user', entityId: user.id });
    throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled. Contact your administrator.');
  }

  return withTransaction(async (c) => {
    await c.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now(), last_login_ip = $2 WHERE id = $1`, [user.id, actor.ip ?? null]);
    const session = await issueSession(c, user, actor);
    await recordAudit(c, { ...actor, userId: user.id, username: user.username }, { action: 'LOGIN', module: 'auth', entityType: 'user', entityId: user.id, entityLabel: user.username });
    return session;
  });
}

/** Rotates the refresh token. Re-use of an already-rotated token revokes the whole token family (stolen-token defence). */
export async function refresh(presented: string, actor: AuditActor): Promise<SessionResult> {
  const hash = hashToken(presented);
  const result = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `SELECT t.*, u.username, u.full_name, u.is_active, u.record_status, u.must_change_password, r.code AS role_code
         FROM refresh_tokens t JOIN users u ON u.id = t.user_id JOIN roles r ON r.id = u.role_id
        WHERE t.token_hash = $1 FOR UPDATE OF t`, [hash]);
    const t = rows[0];
    if (!t) throw unauthorized('Your session is not valid. Please sign in again.');

    if (t.revoked_at) {
      await c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [t.family_id]);
      await recordAudit(c, { ...actor, userId: t.user_id, username: t.username }, { action: 'REFRESH_TOKEN_REUSE_DETECTED', module: 'auth', entityType: 'user', entityId: t.user_id });
      return 'REUSE' as const; // commit the revocation first, reject afterwards
    }
    if (new Date(t.expires_at) < new Date() || !t.is_active || t.record_status !== 'ACTIVE') throw unauthorized('Your session has expired. Please sign in again.');

    const next = await issueSession(c, { id: t.user_id, username: t.username, full_name: t.full_name, role_code: t.role_code, must_change_password: t.must_change_password }, actor, t.family_id);
    await c.query(`UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1`, [t.id, next.tokenId]);
    return next;
  });
  if (result === 'REUSE') throw unauthorized('Your session is not valid. Please sign in again.');
  return result;
}

export async function logout(presented: string | undefined, actor: AuditActor): Promise<void> {
  if (!presented) return;
  await withTransaction(async (c) => {
    const { rows } = await c.query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING user_id, family_id`, [hashToken(presented)]);
    if (rows[0]) {
      await c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [rows[0].family_id]);
      const u = await c.query('SELECT username FROM users WHERE id = $1', [rows[0].user_id]);
      await recordAudit(c, { ...actor, userId: rows[0].user_id, username: u.rows[0]?.username }, { action: 'LOGOUT', module: 'auth', entityType: 'user', entityId: rows[0].user_id });
    }
  });
}

export async function changeOwnPassword(userId: string, current: string, next: string, actor: AuditActor): Promise<void> {
  const { rows } = await pool.query('SELECT id, username, email, password_hash FROM users WHERE id = $1', [userId]);
  const u = rows[0];
  if (!u || !(await verifyPassword(u.password_hash, current))) throw badRequest('Your current password is incorrect.', { field: 'currentPassword' });
  if (current === next) throw badRequest('The new password must be different from the current one.', { field: 'newPassword' });
  assertPasswordPolicy(next, { username: u.username, email: u.email });
  const hash = await hashPassword(next);
  await withTransaction(async (c) => {
    await c.query(`UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now(), updated_by = $1 WHERE id = $1`, [userId, hash]);
    await c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]); // sign out everywhere
    await recordAudit(c, actor, { action: 'PASSWORD_CHANGED', module: 'auth', entityType: 'user', entityId: userId, entityLabel: u.username });
  });
}

export interface ActiveSession {
  id: string;
  ip: string | null;
  userAgent: string | null;
  issuedAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export async function listActiveSessions(userId: string, currentTokenPresented?: string): Promise<ActiveSession[]> {
  const currentHash = currentTokenPresented ? hashToken(currentTokenPresented) : null;
  const { rows } = await pool.query(
    `SELECT id, ip, user_agent AS "userAgent", issued_at AS "issuedAt", expires_at AS "expiresAt",
            (token_hash = $2) AS "isCurrent"
       FROM refresh_tokens
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
      ORDER BY issued_at DESC`,
    [userId, currentHash]
  );
  return rows;
}

export async function revokeSessionById(tokenId: string, userId: string, actor: AuditActor): Promise<void> {
  await withTransaction(async (c) => {
    const { rows } = await c.query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id, family_id`,
      [tokenId, userId]
    );
    if (rows[0]) {
      await c.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [rows[0].family_id]);
      await recordAudit(c, actor, { action: 'SESSION_REVOKED', module: 'auth', entityType: 'session', entityId: tokenId, reason: 'Owner revoked session' });
    }
  });
}

export async function revokeOtherSessions(userId: string, currentTokenPresented: string, actor: AuditActor): Promise<number> {
  const currentHash = hashToken(currentTokenPresented);
  return withTransaction(async (c) => {
    const { rowCount } = await c.query(
      `UPDATE refresh_tokens SET revoked_at = now()
        WHERE user_id = $1 AND token_hash <> $2 AND revoked_at IS NULL`,
      [userId, currentHash]
    );
    await recordAudit(c, actor, { action: 'ALL_OTHER_SESSIONS_REVOKED', module: 'auth', entityType: 'user', entityId: userId, reason: 'Owner revoked all other device sessions' });
    return rowCount ?? 0;
  });
}
