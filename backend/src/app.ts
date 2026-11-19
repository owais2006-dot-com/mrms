import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { env, corsOrigins } from './config/env.js';
import { logger } from './lib/logger.js';
import { pool } from './db/pool.js';
import { AppError } from './lib/errors.js';
import { requestContext } from './middleware/requestContext.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { rolesRouter } from './modules/roles/roles.routes.js';
import { auditRouter, historyRouter } from './modules/audit/audit.routes.js';
import { settingsRouter } from './modules/settings/settings.js';
import { sectionsRouter } from './modules/sections/sections.js';
import { unitsRouter, unitTypesRouter } from './modules/units/units.js';
import { tenantsRouter } from './modules/tenants/tenants.js';
import { contractsRouter } from './modules/contracts/contracts.js';
import { rentRouter } from './modules/rent/rent.js';
import { paymentsRouter } from './modules/payments/payments.js';
import { depositsRouter } from './modules/payments/securityDeposits.js';
import { dashboardRouter } from './modules/dashboard/dashboard.js';
import { reportsRouter } from './modules/reports/reports.js';
import { documentsRouter } from './modules/documents/documents.js';
import { recycleRouter } from './modules/recycle/recycle.js';
import { notificationsRouter } from './modules/notifications/notifications.js';
import { importsRouter } from './modules/imports/imports.js';
import { searchRouter } from './modules/search/search.js';
import { demoRouter } from './modules/demo/demo.js';
import { backupsRouter } from './modules/backups/backups.routes.js';
import { maintenanceGuard } from './modules/backups/maintenance.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestContext);
  app.use(pinoHttp({ logger, genReqId: (req) => (req as express.Request).ctx?.requestId, autoLogging: { ignore: (r) => r.url === '/api/health' } }));
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: corsOrigins, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'] }));
  app.use(rateLimit({
    windowMs: 60_000, limit: env.NODE_ENV === 'test' ? 100_000 : env.RATE_LIMIT_API_MAX, standardHeaders: true, legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.')),
  }));
  app.use(maintenanceGuard);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ status: 'ok', database: 'up' }); }
    catch { res.status(503).json({ status: 'degraded', database: 'down' }); }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api', rolesRouter);
  app.use('/api/audit-logs', auditRouter);
  app.use('/api/history', historyRouter);
  app.use('/api', settingsRouter);
  app.use('/api/sections', sectionsRouter);
  app.use('/api/units', unitsRouter);
  app.use('/api/unit-types', unitTypesRouter);
  app.use('/api/tenants', tenantsRouter);
  app.use('/api/contracts', contractsRouter);
  app.use('/api/rent', rentRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/deposits', depositsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/recycle-bin', recycleRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/imports', importsRouter);
  app.use('/api/search', searchRouter);
  app.use('/api/admin/demo', demoRouter);
  app.use('/api/backups', backupsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
