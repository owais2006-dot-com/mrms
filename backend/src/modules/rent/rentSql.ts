/** SQL fragment: effective rent status, computing OVERDUE from due date + grace so it can never be stale. rr = rent_records alias, c = contracts alias (LEFT JOINed). */
export const effStatus = (todayP: string, graceP: string, rr = 'rr', c = 'c') =>
  `CASE WHEN ${rr}.status IN ('PENDING','PARTIAL') AND ${todayP}::date > ${rr}.due_date + coalesce(${c}.grace_days, ${graceP}::int) THEN 'OVERDUE' ELSE ${rr}.status::text END`;
export const daysOverdue = (todayP: string, graceP: string, rr = 'rr', c = 'c') =>
  `GREATEST(0, (${todayP}::date - (${rr}.due_date + coalesce(${c}.grace_days, ${graceP}::int))))`;

export function statusFor(amountDue: bigint, lateFee: bigint, paid: bigint): 'PAID' | 'PARTIAL' | 'PENDING' {
  const total = amountDue + lateFee;
  if (paid >= total && total > 0n) return 'PAID';
  if (total === 0n) return 'PAID';
  return paid > 0n ? 'PARTIAL' : 'PENDING';
}
