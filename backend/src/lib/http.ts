import type { Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { isIsoDate } from './dates.js';
import { moneySchemaRegex } from './money.js';

/** Express 4 does not catch async errors; this forwards them to the error handler. */
export const h = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next) => { fn(req, res).catch(next); };

export const dateStr = z.string().refine(isIsoDate, 'Use a valid date (YYYY-MM-DD)');
export const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
export const money = z.union([z.string(), z.number()]).transform((v) => String(v)).refine((v) => moneySchemaRegex.test(v), 'Enter a valid non-negative amount (max 2 decimals)');
export const reason = z.string().trim().min(5, 'Please give a reason (at least 5 characters)').max(500);
export const optText = (max = 300) => z.string().trim().max(max).optional().nullable().transform((v) => (v === '' ? null : v ?? null));
export const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

/** Tiny WHERE builder with numbered placeholders. */
export class Where {
  parts: string[] = []; args: unknown[] = [];
  arg(v: unknown) { this.args.push(v); return `$${this.args.length}`; }
  add(sql: (p: string) => string, v: unknown) { this.parts.push(sql(this.arg(v))); return this; }
  raw(sql: string) { this.parts.push(sql); return this; }
  get clause() { return this.parts.length ? 'WHERE ' + this.parts.join(' AND ') : ''; }
}
export const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;
