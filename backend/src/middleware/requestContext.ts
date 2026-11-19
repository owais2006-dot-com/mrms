import crypto from 'node:crypto';
import type { RequestHandler } from 'express';

export const requestContext: RequestHandler = (req, res, next) => {
  const requestId = crypto.randomUUID();
  req.ctx = { requestId, ip: req.ip ?? 'unknown', userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) };
  res.setHeader('X-Request-Id', requestId);
  next();
};
