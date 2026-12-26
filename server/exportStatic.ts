import fs from 'node:fs';
import path from 'node:path';
import type { JobRecord, RunLog } from '../shared/types.js';
import {
  SCREENSHOT_DIR,
  db,
  getSettings,
  listAnswers,
  listApplications,
  listJobs,
  listResumes,
  listRunLogs,
  listRuns,
} from './db.js';
import { buildDashboard } from './dashboard.js';
import { isValidTimezone, validTime, zonedParts } from './util.js';

const MAX_JOBS = 3000;
const MAX_SCREENSHOT_BYTES = 12 * 1024 * 1024;

/** Offset (ms) of a time zone at a given instant. */
function tzOffsetMs(tz: string, date: Date): number {
  const p = zonedParts(date, tz);
  const [y, m, d] = p.date.split('-').map(Number);
  const [hh, mm] = p.time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - date.getTime();
}

/**
 * The next instant (ISO) at which the local clock in `tz` shows `time` (HH:MM).
 * Pass `weekdays` (0=Sun … 6=Sat) to limit the answer to those days.
 */
export function nextScheduledTime(time: string, tz: string, now = new Date(), weekdays: number[] = []): string | null {
  if (!validTime(time) || !isValidTimezone(tz)) return null;
  const [hh, mm] = time.split(':').map(Number);
  const today = zonedParts(now, tz).date;
  for (let dayOffset = 0; dayOffset <= 14; dayOffset++) {
    const [y, m, d] = today.split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d + dayOffset));
    const target = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hh, mm);
    let ts = target - tzOffsetMs(tz, new Date(target));
    ts = target - tzOffsetMs(tz, new Date(ts));
    if (ts <= now.getTime()) continue;
    if (weekdays.length && !weekdays.includes(zonedParts(new Date(ts), tz).weekday)) continue;
    return new Date(ts).toISOString();
  }
  return null;
}

export interface StaticExportResult {
  outDir: string;
  jobs: number;
  applications: number;
  runs: number;
  screenshots: number;
}

function writeJson(dir: string, name: string, value: unknown): void {
  fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
}

/**
 * Write the read-only snapshot that the static web UI loads instead of the API.
 * Files go to `<outDir>/data/`: dashboard, jobs, applications, runs, logs, resumes, answers, screenshots.
 */
export function exportStaticSnapshot(outDir: string): StaticExportResult {
  const dataOut = path.join(outDir, 'data');
  fs.mkdirSync(dataOut, { recursive: true });
  // Flush SQLite's write-ahead log so the copied database file is complete.
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

  const settings = getSettings();
  const tz = isValidTimezone(settings.automation.timezone) ? settings.automation.timezone : 'UTC';
  const time = validTime(settings.automation.scheduleTime) ? settings.automation.scheduleTime : '09:00';
  // The hosted workflow runs on Monday and Thursday (0 = Sunday, so 1 = Monday and 4 = Thursday).
  const dashboard = buildDashboard(nextScheduledTime(time, tz, new Date(), [1, 4]));
  const pausedFlag = process.env.JOBLOOP_PAUSED || '';
  dashboard.paused = pausedFlag === '1' || pausedFlag === 'true';
  if (dashboard.activeResume) dashboard.activeResume = { ...dashboard.activeResume, text: '' };
  writeJson(dataOut, 'dashboard.json', dashboard);

  const jobs: JobRecord[] = [];
  for (let offset = 0; offset < MAX_JOBS; offset += 500) {
    const page = listJobs({ status: 'all', sort: 'date', limit: 500, offset, includeExcluded: true });
    jobs.push(...page.jobs);
    if (page.jobs.length < 500) break;
  }
  writeJson(dataOut, 'jobs.json', { jobs, total: jobs.length });

  const applications = listApplications({ status: 'all', limit: 1000 });
  writeJson(dataOut, 'applications.json', { applications });

  const runs = listRuns(40);
  writeJson(dataOut, 'runs.json', { runs, active: false, currentRun: null });
  const byRun: Record<string, RunLog[]> = {};
  for (const run of runs) byRun[String(run.id)] = listRunLogs(run.id, 500);
  writeJson(dataOut, 'run-logs.json', { byRun });

  writeJson(dataOut, 'resumes.json', { resumes: listResumes().map((r) => ({ ...r, text: '' })) });
  writeJson(dataOut, 'answers.json', { answers: listAnswers() });

  const shotOut = path.join(dataOut, 'screenshots');
  let screenshotBytes = 0;
  let screenshots = 0;
  for (const app of applications) {
    const file = app.screenshotFile ? path.basename(app.screenshotFile) : '';
    if (!file) continue;
    const source = path.join(SCREENSHOT_DIR, file);
    if (!fs.existsSync(source)) continue;
    const size = fs.statSync(source).size;
    if (screenshotBytes + size > MAX_SCREENSHOT_BYTES) continue;
    fs.mkdirSync(shotOut, { recursive: true });
    fs.copyFileSync(source, path.join(shotOut, file));
    screenshotBytes += size;
    screenshots++;
  }

  // GitHub Pages otherwise runs Jekyll, which ignores files that start with a dot or underscore.
  fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
  return { outDir, jobs: jobs.length, applications: applications.length, runs: runs.length, screenshots };
}
