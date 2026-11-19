import cron from 'node-cron';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { APP_TZ, today } from '../../lib/dates.js';
import { getSetting } from '../settings/settings.js';
import { applyScheduledIncreases, generateRent, syncOverdue } from '../rent/rent.js';
import { refreshNotifications } from '../notifications/notifications.js';
import { applyRetention, markInterruptedBackups, runBackup } from '../backups/backups.service.js';

const safe = (name: string, fn: () => Promise<unknown>) => async () => { try { const r = await fn(); logger.info({ job: name, result: r }, 'Job finished'); } catch (err) { logger.error({ err, job: name }, 'Job failed'); } };
const hm = (t: string) => { const [h, m] = t.split(':'); return { h: Number(h), m: Number(m) }; };

/** Idempotent catch-up so a server that was down at 00:30 on the 1st still generates the month's rent when it comes back. */
export const catchUp = async () => {
  await generateRent(today().slice(0, 7));
  await syncOverdue(); await applyScheduledIncreases(); await refreshNotifications(); await markInterruptedBackups();
};

export async function startScheduler() {
  if (env.SCHEDULER === 'off') { logger.warn('Scheduler is OFF (SCHEDULER=off): no automatic rent generation, alerts or backups will run.'); return; }
  const opt = { timezone: APP_TZ };
  cron.schedule('30 0 1 * *', safe('rent-generation', () => generateRent(today().slice(0, 7))), opt);
  cron.schedule('0 1 * * *', safe('overdue-sync', () => syncOverdue()), opt);
  cron.schedule('15 1 * * *', safe('rent-increases', () => applyScheduledIncreases()), opt);
  cron.schedule('0 6 * * *', safe('notifications', () => refreshNotifications()), opt);
  cron.schedule('0 5 * * *', safe('backup-retention', () => applyRetention()), opt);
  const b = await getSetting('backup'); const d = hm(b.daily_time), w = hm(b.weekly_time), m = hm(b.monthly_time);
  cron.schedule(`${d.m} ${d.h} * * *`, safe('backup-daily', () => runBackup('DAILY', 'SCHEDULE', null)), opt);
  cron.schedule(`${w.m} ${w.h} * * ${b.weekly_day}`, safe('backup-weekly', () => runBackup('WEEKLY', 'SCHEDULE', null)), opt);
  cron.schedule(`${m.m} ${m.h} ${b.monthly_day} * *`, safe('backup-monthly', () => runBackup('MONTHLY', 'SCHEDULE', null)), opt);
  void safe('startup-catch-up', catchUp)();
  logger.info(`Scheduler started (${APP_TZ}): backups daily ${b.daily_time}, weekly day ${b.weekly_day} ${b.weekly_time}, monthly day ${b.monthly_day} ${b.monthly_time}`);
}
