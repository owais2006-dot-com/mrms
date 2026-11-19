import type { RequestHandler } from 'express';
import type { ZodTypeAny, z } from 'zod';

type Parts = { body?: ZodTypeAny; query?: ZodTypeAny; params?: ZodTypeAny };

/** Validates and REPLACES body/query/params with the parsed (trimmed, coerced, normalised) values. */
export const validate = (parts: Parts): RequestHandler => (req, _res, next) => {
  try {
    if (parts.params) req.params = parts.params.parse(req.params) as typeof req.params;
    if (parts.query) Object.defineProperty(req, 'query', { value: parts.query.parse(req.query), writable: true, configurable: true });
    if (parts.body) req.body = parts.body.parse(req.body ?? {});
    next();
  } catch (e) { next(e); }
};
export type Infer<T extends ZodTypeAny> = z.infer<T>;
