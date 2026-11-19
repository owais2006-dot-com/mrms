import { z } from 'zod';

/** Pakistani CNIC: 12345-1234567-1. Accepts 13 digits without dashes and normalises. */
export const CNIC_RE = /^[0-9]{5}-[0-9]{7}-[0-9]$/;
export function normalizeCnic(input: string): string {
  const d = input.replace(/[\s-]/g, '');
  return /^[0-9]{13}$/.test(d) ? `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}` : input.trim();
}
export const cnicSchema = z.string().trim().transform(normalizeCnic).refine((v) => CNIC_RE.test(v), 'CNIC must look like 12345-1234567-1');

/** Pakistani phone: 03XXXXXXXXX, +923XXXXXXXXX, 0092..., or landline 0XX-XXXXXXX. Normalised to digits (+ prefix kept). */
export function normalizePhone(input: string): string {
  const s = input.replace(/[\s\-()]/g, '');
  if (s.startsWith('+92')) return '0' + s.slice(3);
  if (s.startsWith('0092')) return '0' + s.slice(4);
  return s;
}
export const phoneSchema = z.string().trim().transform(normalizePhone)
  .refine((v) => /^0[1-9][0-9]{8,10}$/.test(v), 'Enter a valid phone number, e.g. 03001234567');

export const uuidParam = z.object({ id: z.string().uuid('Invalid id') });

export const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
