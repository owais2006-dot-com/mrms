/* Removes ONLY demo rows (is_demo = true). Real data is never touched. Usage: npm run purge-demo -- --yes */
import { pool } from '../db/pool.js';
import { demoCounts, purgeDemo } from '../modules/demo/demo.js';

const c = await demoCounts();
console.log('Demo data present:', JSON.stringify(c));
if (!process.argv.includes('--yes')) { console.log('Nothing deleted. Re-run with --yes to remove the demo data above.'); await pool.end(); process.exit(0); }
try { console.log('Removed:', JSON.stringify(await purgeDemo({ username: 'system-cli' }))); }
catch (e) { console.error('Purge failed and was rolled back (real records may reference demo records):', (e as Error).message); process.exitCode = 1; }
finally { await pool.end(); }
