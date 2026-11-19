import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

// Return NUMERIC and BIGINT as strings: money must never pass through JS floats.
pg.types.setTypeParser(1700, (v) => v);
pg.types.setTypeParser(20, (v) => v);
// DATE columns stay as 'YYYY-MM-DD' strings (no timezone shifting).
pg.types.setTypeParser(1082, (v) => v);

const isRemoteDb =
  env.DB_SSL === 'true' ||
  (env.DB_SSL === 'auto' &&
    (env.DATABASE_URL.includes('supabase.co') ||
      env.DATABASE_URL.includes('pooler.supabase.com') ||
      env.DATABASE_URL.includes('sslmode=require') ||
      env.DATABASE_URL.includes('render.com') ||
      env.DATABASE_URL.includes('neon.tech') ||
      env.DATABASE_URL.includes('railway.app') ||
      env.NODE_ENV === 'production'));

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  idleTimeoutMillis: 30_000,
  ...(isRemoteDb ? { ssl: { rejectUnauthorized: false } } : {}),
});
pool.on('error', (err) => logger.error({ err }, 'Unexpected PostgreSQL pool error'));

export type Db = Pick<pg.Pool | pg.PoolClient, 'query'>;

/** Runs fn inside a transaction. Commit on success, rollback on any error. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* connection already broken */ }
    throw err;
  } finally {
    client.release();
  }
}
