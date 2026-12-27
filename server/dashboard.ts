import type { DashboardData, PublicSettings, Settings } from '../shared/types.js';
import {
  MASK,
  db,
  getActiveResume,
  getActiveRun,
  getLastFinishedRun,
  getSettings,
  listApplications,
  listJobs,
  listRunLogs,
} from './db.js';
import { countSubmittedToday } from './pipeline.js';
import { startOfWeekIso } from './util.js';

export function publicSettings(settings: Settings): PublicSettings {
  const aiKeyConfigured = Boolean(settings.ai.apiKey || process.env.LLM_API_KEY);
  return {
    ...settings,
    // Automatic submission is removed. Report review mode even for old saved settings.
    automation: { ...settings.automation, applyMode: 'review' },
    ai: { ...settings.ai, apiKey: aiKeyConfigured ? MASK : '' },
    sources: {
      ...settings.sources,
      adzuna: {
        ...settings.sources.adzuna,
        appKey: settings.sources.adzuna.appKey ? MASK : '',
      },
    },
    aiKeyConfigured,
  };
}

function count(sql: string, ...params: (string | number | null)[]): number {
  const row = db.prepare(sql).get(...params) as { n: number } | undefined;
  return row?.n ?? 0;
}

/** Build the Overview payload. `nextRunAt` is passed in so the hosted snapshot can supply its own schedule. */
export function buildDashboard(nextRunAt: string | null = null): DashboardData {
  const settings = getSettings();
  const applied = count(`SELECT COUNT(*) AS n FROM applications WHERE status = 'submitted'`);
  const interviews = count(`SELECT COUNT(*) AS n FROM applications WHERE stage IN ('interview','offer')`);
  const offers = count(`SELECT COUNT(*) AS n FROM applications WHERE stage = 'offer'`);
  const responses = count(`SELECT COUNT(*) AS n FROM applications WHERE stage IN ('screening','interview','offer')`);
  const appliedToday = countSubmittedToday(settings);
  const recent = listApplications({ limit: 6 });
  const shortlisted = count(
    `SELECT COUNT(*) AS n FROM jobs WHERE status = 'new' AND score >= ? AND recommendation != 'skip' AND excluded_reason IS NULL`,
    settings.preferences.minScore,
  );
  const discovered = count(`SELECT COUNT(*) AS n FROM jobs WHERE status != 'skipped' AND excluded_reason IS NULL`);
  const weekStart = startOfWeekIso();
  const appliedThisWeek = count(
    `SELECT COUNT(*) AS n FROM applications WHERE status = 'submitted' AND submitted_at >= ?`,
    weekStart,
  );
  const queueCount = count(`SELECT COUNT(*) AS n FROM applications WHERE status IN ('queued','in_progress')`);

  return {
    settings: publicSettings(settings),
    stats: {
      discovered,
      shortlisted,
      applied,
      interviews,
      offers,
      needsReview: count(`SELECT COUNT(*) AS n FROM applications WHERE status IN ('needs_review','manual_required')`),
      failed: count(`SELECT COUNT(*) AS n FROM applications WHERE status = 'failed'`),
      appliedThisWeek,
      appliedToday,
      responseRate: applied > 0 ? Math.round((responses / applied) * 100) : 0,
      remainingToday: Math.max(0, settings.preferences.dailyLimit - appliedToday),
    },
    currentRun: getActiveRun(),
    lastRun: getLastFinishedRun(),
    nextRunAt,
    activeResume: getActiveResume(),
    topMatches: listJobs({
      status: 'new',
      minScore: settings.preferences.minScore,
      sort: 'score',
      limit: Math.max(1, Math.min(50, settings.preferences.topMatches || 6)),
    }).jobs,
    recentApplications: recent,
    recentLogs: listRunLogs(null, 40),
    queueCount,
  };
}
