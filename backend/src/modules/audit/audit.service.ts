import type { Request } from 'express';
import { pool, type Db } from '../../db/pool.js';

export interface AuditActor { userId?: string | null; username?: string | null; ip?: string; userAgent?: string; requestId?: string }
export interface AuditEntry {
  action: string; module: string;
  entityType?: string; entityId?: string; entityLabel?: string;
  oldValue?: unknown; newValue?: unknown; reason?: string;
}

const SECRET_KEYS = new Set(['password', 'password_hash', 'passwordHash', 'currentPassword', 'newPassword', 'token', 'token_hash']);
/** Remove secrets before anything is written to the (permanent) audit log. */
export function scrub<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(scrub) as unknown as T;
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([k]) => !SECRET_KEYS.has(k)).map(([k, v]) => [k, scrub(v)])) as T;
  }
  return value;
}

export const actorFromReq = (req: Request): AuditActor => ({
  userId: req.user?.id ?? null, username: req.user?.username ?? null,
  ip: req.ctx?.ip, userAgent: req.ctx?.userAgent, requestId: req.ctx?.requestId,
});

/**
 * Pass the transaction client of the business operation so that the change and its audit entry
 * commit (or roll back) together.
 */
export async function recordAudit(db: Db, actor: AuditActor, e: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (user_id, username, action, module, entity_type, entity_id, entity_label,
                             old_value, new_value, reason, ip, user_agent, request_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [actor.userId ?? null, actor.username ?? null, e.action, e.module, e.entityType ?? null, e.entityId ?? null,
     e.entityLabel ?? null,
     e.oldValue === undefined ? null : JSON.stringify(scrub(e.oldValue)),
     e.newValue === undefined ? null : JSON.stringify(scrub(e.newValue)),
     e.reason ?? null, actor.ip ?? null, actor.userAgent ?? null, actor.requestId ?? null]);
}

export interface AuditQuery {
  page: number; pageSize: number; module?: string; action?: string; userId?: string;
  entityType?: string; entityId?: string; from?: string; to?: string; q?: string;
}

export async function listAudit(f: AuditQuery) {
  const where: string[] = []; const args: unknown[] = [];
  const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
  if (f.module) where.push(`module = ${arg(f.module)}`);
  if (f.action) where.push(`action = ${arg(f.action)}`);
  if (f.userId) where.push(`user_id = ${arg(f.userId)}`);
  if (f.entityType) where.push(`entity_type = ${arg(f.entityType)}`);
  if (f.entityId) where.push(`entity_id = ${arg(f.entityId)}`);
  if (f.from) where.push(`occurred_at >= ${arg(f.from)}::date`);
  if (f.to) where.push(`occurred_at < (${arg(f.to)}::date + 1)`);
  if (f.q) {
    const p = arg(`%${f.q.replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(username ILIKE ${p} OR action ILIKE ${p} OR entity_label ILIKE ${p} OR reason ILIKE ${p})`);
  }
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = await pool.query(`SELECT count(*)::int AS n FROM audit_logs ${clause}`, args);
  const rows = await pool.query(
    `SELECT id, occurred_at AS "occurredAt", user_id AS "userId", username, action, module,
            entity_type AS "entityType", entity_id AS "entityId", entity_label AS "entityLabel",
            old_value AS "oldValue", new_value AS "newValue", reason, ip, user_agent AS "userAgent"
       FROM audit_logs ${clause} ORDER BY id DESC LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`, args);
  return { data: rows.rows, page: f.page, pageSize: f.pageSize, total: total.rows[0].n as number };
}

/** Re-computes the hash chain inside PostgreSQL. null = intact, otherwise the id of the first broken entry. */
export async function verifyAuditChain(): Promise<{ intact: boolean; firstBrokenId: string | null; entries: number }> {
  const [v, c] = await Promise.all([pool.query('SELECT verify_audit_chain() AS id'), pool.query('SELECT count(*)::int AS n FROM audit_logs')]);
  const id = v.rows[0].id as string | null;
  return { intact: id === null, firstBrokenId: id, entries: c.rows[0].n };
}
