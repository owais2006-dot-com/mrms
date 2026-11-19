import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { translateDbError } from '../lib/dbErrors.js';
import { logger } from '../lib/logger.js';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested resource does not exist.' } });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = req.ctx?.requestId;
  let app: AppError | null = null;

  if (err instanceof AppError) app = err;
  else if (err instanceof ZodError) {
    const fields = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    app = new AppError(400, 'VALIDATION_ERROR', fields[0] ? `${fields[0].field ? fields[0].field + ': ' : ''}${fields[0].message}` : 'Invalid input', fields);
  } else if (err?.type === 'entity.parse.failed') app = new AppError(400, 'BAD_JSON', 'The request body is not valid JSON.');
  else if (err?.type === 'entity.too.large') app = new AppError(413, 'TOO_LARGE', 'The request is too large.');
  else app = translateDbError(err);

  if (!app) {
    // Unknown failure: log full detail server-side, return nothing technical to the client.
    logger.error({ err, requestId, path: req.path }, 'Unhandled error');
    return res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.', requestId } });
  }
  if (app.status >= 500) logger.error({ err, requestId }, 'Service error');
  res.status(app.status).json({ error: { code: app.code, message: app.message, details: app.details, requestId } });
};
