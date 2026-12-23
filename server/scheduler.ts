import cron, { type ScheduledTask } from 'node-cron';
import {
  addLog,
  failStaleRuns,
  getActiveRun,
  getLastFinishedRun,
  getSettings,
  listRuns,
  resetStuckApplications,
} from './db.js';
import { isRunActive, runAgent } from './pipeline.js';
import { isValidTimezone, localDate, validTime, zonedParts } from './util.js';

let task: ScheduledTask | null = null;
let nextRunAt: string | null = null;
let catchUpTimer: NodeJS.Timeout | null = null;
let currentScheduleKey = '';

export function getNextRunAt(): string | null {
  return nextRunAt;
}

function stopTask(): void {
  if (task) {
    try {
      task.stop();
    } catch {
      // ignore
    }
    task = null;
  }
  nextRunAt = null;
}

function scheduleKey(): string {
  const s = getSettings().automation;
  return `${s.scheduleEnabled}|${s.scheduleTime}|${s.timezone}`;
}

function onScheduledTick(): void {
  const s = getSettings();
  if (!s.onboardingComplete || !s.automation.scheduleEnabled) return;
  if (process.env.JOBLOOP_DEMO === '1') return;
  attemptScheduledRun(0);
}

function attemptScheduledRun(attempt: number): void {
  if (isRunActive()) {
    if (attempt < 4) {
      addLog(getActiveRun()?.id ?? null, 'warn', 'Scheduled run delayed 5 minutes because another run is still active.');
      setTimeout(() => attemptScheduledRun(attempt + 1), 5 * 60 * 1000);
    } else {
      addLog(null, 'error', 'Scheduled run skipped: the agent stayed busy for 20 minutes.');
    }
    return;
  }
  const s = getSettings();
  if (!s.onboardingComplete || !s.automation.scheduleEnabled) return;
  addLog(null, 'info', 'Scheduled daily run triggered.');
  runAgent('scheduled')
    .then((run) => {
      if (run.status === 'failed') addLog(run.id, 'error', `Scheduled run failed: ${run.error}`);
    })
    .catch((err) => addLog(null, 'error', `Scheduled run failed: ${err instanceof Error ? err.message : String(err)}`));
}

function alreadyRanTodayScheduled(): boolean {
  const s = getSettings();
  const tz = isValidTimezone(s.automation.timezone) ? s.automation.timezone : 'UTC';
  const today = zonedParts(new Date(), tz).date;
  return listRuns(30).some((r) => r.trigger === 'scheduled' && localDate(r.startedAt, tz) === today);
}

function scheduleCatchUp(): void {
  if (process.env.JOBLOOP_DEMO === '1') return;
  const s = getSettings();
  if (!s.onboardingComplete || !s.automation.scheduleEnabled) return;
  const tz = isValidTimezone(s.automation.timezone) ? s.automation.timezone : 'UTC';
  const time = validTime(s.automation.scheduleTime) ? s.automation.scheduleTime : '09:00';
  const now = zonedParts(new Date(), tz);
  if (now.time < time) return;
  if (alreadyRanTodayScheduled()) return;
  addLog(null, 'info', `Catch-up: today's ${time} run has not happened yet. Starting it now.`);
  catchUpTimer = setTimeout(() => {
    catchUpTimer = null;
    attemptScheduledRun(1);
  }, 4500);
}

/** Rebuild the cron task from saved settings. Cheap to call after settings change. */
export function rescheduleScheduler(): void {
  stopTask();
  const s = getSettings();
  currentScheduleKey = scheduleKey();
  if (!s.automation.scheduleEnabled) return;
  if (process.env.JOBLOOP_DEMO === '1') return;
  const tz = isValidTimezone(s.automation.timezone) ? s.automation.timezone : 'UTC';
  const time = validTime(s.automation.scheduleTime) ? s.automation.scheduleTime : '09:00';
  const [hour, minute] = time.split(':').map((n) => Number(n));
  const expression = `${minute} ${hour} * * *`;
  try {
    task = cron.schedule(expression, onScheduledTick, { timezone: tz, name: 'jobloop-daily' });
    const next = typeof task.getNextRun === 'function' ? task.getNextRun() : null;
    nextRunAt = next instanceof Date ? next.toISOString() : null;
    addLog(null, 'info', `Daily run scheduled for ${time} (${tz}).`);
  } catch (err) {
    task = null;
    nextRunAt = null;
    addLog(null, 'error', `Could not schedule the daily run: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function startScheduler(): void {
  const stale = failStaleRuns();
  if (stale) addLog(null, 'warn', `Marked ${stale} interrupted run${stale === 1 ? '' : 's'} as failed after restart.`);
  const stuck = resetStuckApplications();
  if (stuck) addLog(null, 'warn', `${stuck} application${stuck === 1 ? '' : 's'} were interrupted mid-submit and moved to Needs review. Check the job page before retrying.`);
  rescheduleScheduler();
  scheduleCatchUp();
}

export function stopSchedulerForTests(): void {
  stopTask();
  if (catchUpTimer) {
    clearTimeout(catchUpTimer);
    catchUpTimer = null;
  }
  currentScheduleKey = '';
}

export { getLastFinishedRun };
