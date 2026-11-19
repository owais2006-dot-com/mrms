import pg from 'pg';
import { runner } from 'node-pg-migrate';
import path from 'node:path';

/** Rebuilds the TEST database from scratch using the real migrations (so migrations are tested too). */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://mrms:mrms_dev_pw@localhost:5432/mrms_test';
  if (!/test/i.test(new URL(url).pathname)) throw new Error('Refusing to reset a database whose name does not contain "test"');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await client.end();
  await runner({ databaseUrl: url, dir: path.resolve('migrations'), direction: 'up', migrationsTable: 'pgmigrations', log: () => {} });
}
