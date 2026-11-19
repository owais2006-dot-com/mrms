import type pg from 'pg';
import { conflict } from '../../lib/errors.js';
import { addDays } from '../../lib/dates.js';
import { toPaisa } from '../../lib/money.js';
import type { Db } from '../../db/pool.js';

/** Rent in force for a unit on a date (null if none). */
export async function rentOn(db: Db, unitId: string, date: string): Promise<string | null> {
  const { rows } = await db.query(
    `SELECT monthly_rent FROM rent_history WHERE unit_id=$1 AND effective_from <= $2 AND (effective_to IS NULL OR effective_to >= $2) ORDER BY effective_from DESC LIMIT 1`, [unitId, date]);
  return rows[0]?.monthly_rent ?? null;
}

/**
 * Appends a rent_history entry effective from `from`. The previous entry is CLOSED (effective_to), never edited or deleted.
 * Returns the new row id, or null when the rent is unchanged.
 */
export async function setRent(c: pg.PoolClient, unitId: string, contractId: string | null, amount: string, from: string, reason: string, userId: string | null) {
  const { rows } = await c.query(`SELECT id, monthly_rent, effective_from, effective_to FROM rent_history WHERE unit_id=$1 ORDER BY effective_from DESC LIMIT 1 FOR UPDATE`, [unitId]);
  const cur = rows[0];
  if (cur) {
    if (!cur.effective_to && toPaisa(cur.monthly_rent) === toPaisa(amount)) return null;
    if (cur.effective_from >= from) throw conflict(`A rent entry already starts on or after ${from}. Choose a later effective date.`);
    if (!cur.effective_to || cur.effective_to >= from) await c.query('UPDATE rent_history SET effective_to=$2 WHERE id=$1', [cur.id, addDays(from, -1)]);
  }
  const ins = await c.query(`INSERT INTO rent_history (unit_id, contract_id, monthly_rent, effective_from, reason, created_by, is_demo) VALUES ($1,$2,$3,$4,$5,$6,(SELECT is_demo FROM units WHERE id=$1)) RETURNING id`, [unitId, contractId, amount, from, reason, userId]);
  return ins.rows[0].id as string;
}
