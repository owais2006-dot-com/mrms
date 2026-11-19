import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { h } from '../../lib/http.js';
import { authenticate, enforcePasswordChange, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { actorFromReq, recordAudit } from '../audit/audit.service.js';
import type { Db } from '../../db/pool.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const num = (min: number, max: number) => z.coerce.number().min(min).max(max);
export const SCHEMAS: Record<string, z.ZodTypeAny> = {
  market: z.object({ name: z.string().trim().min(1).max(120), address: z.string().max(300).default(''), phone: z.string().max(40).default(''), email: z.string().max(120).default(''),
    logo: z.string().regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, 'Logo must be a PNG or JPEG').max(200_000, 'Logo must be under 150 KB').nullable().optional() }).strict(),
  currency: z.object({ code: z.string().trim().min(2).max(5).toUpperCase(), symbol: z.string().trim().min(1).max(6) }).strict(),
  rent: z.object({ due_day: num(1, 28).int(), grace_days: num(0, 60).int(), late_fee: num(0, 100000000), default_increase_percent: num(0, 100), increase_interval_months: num(1, 60).int() }).strict(),
  receipt: z.object({ prefix: z.string().trim().regex(/^[A-Z0-9]{1,8}$/, 'Prefix: 1-8 capital letters/numbers'), footer: z.string().max(300), show_signature_area: z.boolean() }).strict(),
  notifications: z.object({ contract_expiry_warning_days: num(1, 365).int(), upcoming_rent_days: num(0, 30).int(), overdue_alerts: z.boolean(), vacant_alerts: z.boolean(), backup_alerts: z.boolean() }).strict(),
  backup: z.object({ daily_retention_days: num(1, 3650).int(), weekly_retention_weeks: num(1, 520).int(), monthly_retention_months: num(1, 600).int(), daily_time: hhmm, weekly_day: num(0, 6).int(), weekly_time: hhmm, monthly_day: num(1, 28).int(), monthly_time: hhmm }).strict(),
  security: z.object({ max_failed_logins: num(3, 20).int(), lockout_minutes: num(1, 1440).int(), min_password_length: num(10, 64).int() }).strict(),
};

export async function getAllSettings(db: Db = pool): Promise<Record<string, any>> {
  const { rows } = await db.query('SELECT key, value FROM settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
export const getSetting = async <T = any>(key: string, db: Db = pool): Promise<T> => (await getAllSettings(db))[key] as T;

export const settingsRouter = Router();
settingsRouter.get('/settings/public', authenticate, h(async (_req, res) => {
  const s = await getAllSettings(); res.json({ market: s.market, currency: s.currency, receipt: { prefix: s.receipt.prefix }, notifications: { contract_expiry_warning_days: s.notifications.contract_expiry_warning_days } });
}));
settingsRouter.get('/settings', authenticate, enforcePasswordChange, requirePermission('settings.view'), h(async (_req, res) => { res.json(await getAllSettings()); }));
settingsRouter.put('/settings/:key', authenticate, enforcePasswordChange, requirePermission('settings.manage'),
  validate({ params: z.object({ key: z.string() }) }), h(async (req, res) => {
    const key = req.params.key as string; const schema = SCHEMAS[key]; if (!schema) throw notFound('Setting');
    // Managers may only change rent & notification settings; everything else needs Super Admin.
    if (!['rent', 'notifications'].includes(key) && req.user!.roleCode !== 'SUPER_ADMIN') throw badRequest('Only a Super Admin can change this setting.');
    const parsed = schema.parse(req.body) as any;
    const out = await withTransaction(async (c) => {
      const before = (await c.query('SELECT value FROM settings WHERE key=$1 FOR UPDATE', [key])).rows[0]?.value;
      await c.query('INSERT INTO settings (key, value, updated_by) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now(), updated_by=$3', [key, JSON.stringify(parsed), req.user!.id]);
      await recordAudit(c, actorFromReq(req), { action: 'SETTINGS_CHANGED', module: 'settings', entityType: 'setting', entityId: key, entityLabel: key, oldValue: key === 'market' ? { ...before, logo: before?.logo ? '[logo]' : null } : before, newValue: key === 'market' ? { ...parsed, logo: parsed.logo ? '[logo]' : null } : parsed });
      return parsed;
    });
    res.json(out);
  }));
