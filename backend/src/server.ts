import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { pool } from './db/pool.js';
import { startScheduler } from './modules/jobs/scheduler.js';
import { ensureSupabaseBucket } from './lib/storage.js';

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info(`MRMS API listening on :${env.PORT} (${env.NODE_ENV})`);
  void startScheduler();
  void ensureSupabaseBucket().catch(() => {});
});

async function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => { await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'Unhandled promise rejection'));
