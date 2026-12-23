import fs from 'node:fs';
import path from 'node:path';
import type {
  AnswerRule,
  ApplicationRecord,
  ApplicationStage,
  ApplicationStatus,
  HoldReason,
  JobRecord,
  RunRecord,
  RunStats,
  Settings,
} from '../shared/types.js';
import { EMPTY_RUN_STATS } from '../shared/types.js';
import { ATS_LABELS } from '../shared/format.js';
import { applyToJob } from './apply/browser.js';
import { effectiveAi, generateCoverLetter } from './ai.js';
import { fetchAllSources, type RawJob } from './connectors.js';
import {
  RESUME_DIR,
  SCREENSHOT_DIR,
  addLog,
  createApplication,
  createRun,
  db,
  finishRun,
  getActiveResume,
  getActiveRun,
  getApplicationByJob,
  getJob,
  getRun,
  getSettings,
  listAnswers,
  listApplications,
  listJobIdentities,
  listJobs,
  setJobStatus,
  updateApplication,
  updateRunStats,
  upsertJob,
  type JobInput,
  type ScoreInput,
} from './db.js';
import { applyAiScore, isSamePosting, scoreJob, type ScoreContext } from './matcher.js';
import { extractSkills } from './skills.js';
import { detectAts, localDate, nowIso, sleep, truncate } from './util.js';

export class PipelineBusyError extends Error {
  constructor() {
    super('A run is already in progress. Wait for it to finish.');
    this.name = 'PipelineBusyError';
  }
}

export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserError';
  }
}

let runActive = false;
let applicationWorker: Promise<void> | null = null;

export function isRunActive(): boolean {
  return runActive;
}

function supportedAts(ats: string): boolean {
  return ats === 'greenhouse' || ats === 'lever' || ats === 'ashby';
}

function rawToJobInput(raw: RawJob): JobInput {
  return {
    fingerprint: '',
    source: raw.source,
    externalId: raw.externalId,
    url: raw.url,
    applyUrl: raw.applyUrl,
    ats: raw.ats || detectAts(raw.applyUrl),
    title: truncate(raw.title, 240),
    company: truncate(raw.company || 'Unknown company', 160),
    location: truncate(raw.location, 160),
    workplace: truncate(raw.workplace, 60),
    employmentType: truncate(raw.employmentType, 80),
    salary: truncate(raw.salary, 140),
    description: (raw.description || '').slice(0, 24000),
    tags: raw.tags.slice(0, 20).map((t) => truncate(t, 60)),
    postedAt: raw.postedAt,
  };
}

function skeletonFromRaw(raw: RawJob, retentionDays: number): JobRecord {
  const input = rawToJobInput(raw);
  return {
    id: 0,
    ...input,
    discoveredAt: nowIso(),
    updatedAt: nowIso(),
    score: 0,
    scoreSource: 'local',
    matchedSkills: [],
    missingSkills: [],
    reasons: [],
    gaps: [],
    recommendation: 'skip',
    status: 'new',
    excludedReason: null,
    aiSummary: null,
    coverLetter: null,
    firstRunId: null,
    lastRunId: null,
    ...(retentionDays > 0 ? {} : {}),
  };
}

function currentRunAppStats(runId: number): { queued: number; applied: number; needsReview: number; failed: number } {
  const rows = db
    .prepare(`SELECT status, COUNT(*) AS n FROM applications WHERE run_id = ? GROUP BY status`)
    .all(runId) as unknown as { status: string; n: number }[];
  const out = { queued: 0, applied: 0, needsReview: 0, failed: 0 };
  for (const r of rows) {
    if (r.status === 'queued' || r.status === 'in_progress') out.queued += r.n;
    else if (r.status === 'submitted') out.applied += r.n;
    else if (r.status === 'needs_review' || r.status === 'manual_required') out.needsReview += r.n;
    else if (r.status === 'failed') out.failed += r.n;
  }
  return out;
}

export function countSubmittedToday(settings: Settings): number {
  const tz = settings.automation.timezone || 'UTC';
  const today = localDate(nowIso(), tz);
  const rows = db.prepare(`SELECT submitted_at FROM applications WHERE submitted_at IS NOT NULL`).all() as unknown as {
    submitted_at: string;
  }[];
  return rows.filter((r) => localDate(r.submitted_at, tz) === today).length;
}

/* --------------------------------- run agent -------------------------------- */

export async function runAgent(trigger: RunRecord['trigger'] = 'manual'): Promise<RunRecord> {
  if (runActive) throw new PipelineBusyError();
  runActive = true;
  const run = createRun(trigger, trigger === 'scheduled' ? 'Scheduled daily run' : 'Manual run');
  const stats: RunStats = { ...EMPTY_RUN_STATS, sources: [] };
  const rid = run.id;
  try {
    const settings = getSettings();
    const resume = getActiveResume();
    if (!settings.onboardingComplete) throw new UserError('Finish setup before running the agent.');
    if (!resume) throw new UserError('Upload a resume before running the agent.');
    if (!settings.preferences.titles.length) throw new UserError('Add at least one target role before running the agent.');
    if (!fs.existsSync(path.join(RESUME_DIR, resume.filename))) throw new UserError('The active resume file is missing. Upload it again.');
    const tz = settings.automation.timezone || 'UTC';
    addLog(rid, 'info', `Run started in ${tz}. Targets: ${settings.preferences.titles.join(', ')}.`);

    const results = await fetchAllSources(settings);
    for (const r of results) {
      stats.sources.push({ name: r.name, fetched: r.jobs.length, fresh: 0, error: r.error, ms: r.ms });
      if (r.error) addLog(rid, 'warn', `${r.name}: ${truncate(r.error, 180)}`);
      else addLog(rid, 'info', `${r.name}: ${r.jobs.length} open roles (${(r.ms / 1000).toFixed(1)}s).`);
      stats.fetched += r.jobs.length;
    }
    updateRunStats(rid, stats);

    const ctx: ScoreContext = {
      resumeText: resume.text,
      resumeSkills: resume.skills.length ? resume.skills : extractSkills(resume.text),
      profile: settings.profile,
      preferences: settings.preferences,
    };

    // Compute local scores first so AI (when configured) is spent on the best candidates.
    const dedup = new Map<string, { raw: RawJob; job: JobRecord; local: ReturnType<typeof scoreJob> }>();
    let skipped = 0;
    let duplicates = 0;
    for (const raw of results.flatMap((r) => r.jobs)) {
      if (!raw.title || !raw.externalId) {
        skipped++;
        continue;
      }
      const fingerprint = `${raw.source}:${raw.externalId}`;
      const job = { ...skeletonFromRaw(raw, settings.preferences.maxAgeDays), fingerprint };
      const local = scoreJob(job, ctx);
      if (local.recommendation === 'skip' || local.excludedReason) {
        skipped++;
        continue;
      }
      const prev = dedup.get(fingerprint);
      if (prev) {
        if (local.score > prev.local.score) dedup.set(fingerprint, { raw, job, local });
        continue;
      }
      // The same role often appears on LinkedIn, Instahyre and Shine. Keep one copy, the best scoring one.
      const twinKey = Array.from(dedup.entries()).find(([, entry]) =>
        isSamePosting(
          { company: raw.company, title: raw.title, location: raw.location },
          { company: entry.raw.company, title: entry.raw.title, location: entry.raw.location },
        ),
      )?.[0];
      if (twinKey) {
        duplicates++;
        if (local.score > dedup.get(twinKey)!.local.score) {
          dedup.delete(twinKey);
          dedup.set(fingerprint, { raw, job, local });
        }
        continue;
      }
      dedup.set(fingerprint, { raw, job, local });
    }
    stats.skipped += skipped;
    addLog(
      rid,
      'info',
      `${stats.fetched} roles fetched. ${dedup.size} pass title, location and exclusion filters; ${duplicates} duplicate posting${duplicates === 1 ? '' : 's'} across sites merged. Scoring resumes now.`,
    );

    const candidates = Array.from(dedup.values()).sort((a, b) => b.local.score - a.local.score);
    const ai = effectiveAi(settings);
    const aiCap = ai.enabled && settings.automation.aiTailor ? Math.min(15, candidates.length) : 0;
    let aiCalls = 0;
    let aiFailures = 0;
    const stored: JobRecord[] = [];
    const known = listJobIdentities();

    for (const c of candidates) {
      let finalScore: ScoreInput = c.local;
      if (
        aiCap > 0 &&
        aiCalls < aiCap &&
        aiFailures < 2 &&
        c.local.score >= settings.preferences.minScore - 10
      ) {
        aiCalls++;
        const blended = await applyAiScore(c.job, c.local, settings, resume.text);
        if (blended.scoreSource === 'hybrid') {
          finalScore = blended;
        } else {
          aiFailures++;
          if (aiFailures === 1) {
            addLog(rid, 'warn', 'AI second opinion did not respond; using local match scores for this run.');
          }
        }
      }
      if (finalScore.recommendation === 'skip' || finalScore.excludedReason) {
        stats.skipped++;
        continue;
      }
      const input = rawToJobInput(c.raw);
      const twin = known.find(
        (k) =>
          k.fingerprint !== c.job.fingerprint &&
          isSamePosting({ company: input.company, title: input.title, location: input.location }, k),
      );
      if (twin) {
        duplicates++;
        continue;
      }
      const { job: record, fresh } = upsertJob({ ...input, fingerprint: c.job.fingerprint }, finalScore, rid);
      if (fresh) {
        known.push({ id: record.id, fingerprint: c.job.fingerprint, company: input.company, title: input.title, location: input.location, status: record.status });
        stats.newJobs++;
        const sourceStat = stats.sources.find((s) => input.source === s.name.toLowerCase() || s.name.toLowerCase().startsWith(input.source));
        // per-source fresh counts are best-effort; stats.sources[i].name may include a board token.
        if (sourceStat) sourceStat.fresh++;
      }
      stats.scored++;
      stored.push(record);
    }
    updateRunStats(rid, stats);

    const shortlisted = stored.filter(
      (j) => j.score >= settings.preferences.minScore && j.recommendation !== 'skip' && !j.excludedReason,
    );
    stats.shortlisted = shortlisted.length;
    addLog(
      rid,
      'info',
      `Scoring done: ${stored.length} relevant roles kept, ${shortlisted.length} meet your ${settings.preferences.minScore}+ bar, ${stats.skipped} filtered out, ${duplicates} duplicate${duplicates === 1 ? '' : 's'} already seen on another site.`,
    );

    // Decide what needs an application record this run.
    const settingsNow = getSettings();
    const autoRequested = settingsNow.automation.applyMode === 'auto';
    const autoAllowed = autoRequested && settingsNow.profile.consentToTerms;
    if (autoRequested && !settingsNow.profile.consentToTerms) {
      addLog(rid, 'warn', 'Auto-submit needs the consent checkbox in Profile. Preparing applications for your review instead.');
    }
    const minScore = settingsNow.preferences.minScore;
    const allNew = listJobs({ status: 'new', minScore, sort: 'score', limit: 120 }).jobs.filter(
      (j) => !j.excludedReason && j.recommendation !== 'skip' && supportedAts(j.ats) && !getApplicationByJob(j.id),
    );
    const submittedToday = countSubmittedToday(settingsNow);
    const remainingToday = autoAllowed
      ? Math.max(0, Math.min(settingsNow.preferences.dailyLimit - submittedToday, settingsNow.preferences.maxPerRun))
      : settingsNow.preferences.maxPerRun;
    const selected = allNew.slice(0, Math.max(0, remainingToday));

    if (autoAllowed && submittedToday >= settingsNow.preferences.dailyLimit) {
      addLog(rid, 'info', `Daily limit reached (${settingsNow.preferences.dailyLimit}). No new applications queued today.`);
    }
    const manualOnly = allNew.filter((j) => !supportedAts(j.ats)).length;

    for (const job of selected) {
      const letter = await generateCoverLetter(settingsNow, job, resume.text);
      if (autoAllowed) {
        setJobStatus(job.id, 'queued', { coverLetter: letter.text });
        const app = createApplication({
          jobId: job.id,
          status: 'queued',
          stage: 'pending',
          mode: 'auto',
          resumeId: resume.id,
          coverLetter: letter.text,
          runId: rid,
        });
        stats.queued++;
        addLog(rid, 'info', `Queued: ${job.title} at ${job.company} (${job.score}% match, ${ATS_LABELS[job.ats] ?? job.ats}).`);
        void app;
      } else {
        const app = createApplication({
          jobId: job.id,
          status: 'needs_review',
          stage: 'pending',
          holdReason: 'approval',
          mode: 'auto',
          resumeId: resume.id,
          coverLetter: letter.text,
          runId: rid,
        });
        setJobStatus(job.id, 'needs_review', { coverLetter: letter.text });
        stats.needsReview++;
        addLog(rid, 'info', `Ready for review: ${job.title} at ${job.company} (${job.score}% match).`);
        void app;
      }
    }
    if (!selected.length) {
      addLog(rid, 'info', 'No new applications were queued in this run.');
    }
    if (manualOnly > 0) {
      addLog(rid, 'info', `${manualOnly} relevant role${manualOnly === 1 ? '' : 's'} need you to apply on the job site. Open them from Matches and mark them applied after you submit.`);
    }

    // Process queued applications (new ones and anything left from earlier runs/approvals).
    if (selected.some(() => autoAllowed) || listApplications({ status: 'queued', limit: 1 }).length) {
      await processQueuedApplications(rid, true);
    }

    const runApps = currentRunAppStats(rid);
    stats.applied = runApps.applied;
    stats.needsReview = runApps.needsReview;
    stats.failed = runApps.failed;
    stats.queued = runApps.queued;

    const sourceErrors = stats.sources.filter((s) => s.error);
    const allSourcesFailed = stats.sources.length > 0 && sourceErrors.length === stats.sources.length;
    let status: RunRecord['status'] = 'completed';
    let summary = `Found ${stored.length} relevant roles; ${stats.applied} application${stats.applied === 1 ? '' : 's'} sent; ${stats.needsReview} need your review.`;
    let error = '';
    if (allSourcesFailed) {
      status = 'failed';
      error = 'Every job source failed. Check your internet connection or source settings and try again.';
      summary = 'No job source could be reached.';
    } else if (sourceErrors.length || stats.failed > 0) {
      status = 'partial';
      error = [sourceErrors.length ? `${sourceErrors.length} source(s) failed: ${sourceErrors.map((s) => s.name).join(', ')}` : '', stats.failed ? `${stats.failed} application(s) failed` : '']
        .filter(Boolean)
        .join('. ');
    }
    finishRun(rid, status, stats, summary, error);
    addLog(rid, status === 'completed' ? 'success' : status === 'partial' ? 'warn' : 'error', `Run finished: ${summary}`);
    return getRun(rid)!;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    addLog(rid, 'error', `Run failed: ${message}`);
    finishRun(rid, 'failed', stats, `Run failed: ${message}`, message);
    return getRun(rid)!;
  } finally {
    runActive = false;
  }
}

/* --------------------------- application processing ------------------------ */

function findResumePath(filename: string): string {
  return path.join(RESUME_DIR, filename);
}

function transientError(message: string): boolean {
  return /timeout|timed out|econn|net::|socket|target closed|browser has been closed|navigation|err_connection|eai_again/i.test(message);
}

async function runApplicationWorker(runId: number | null, respectDailyLimit: boolean): Promise<void> {
  let capWarned = false;
  for (let guard = 0; guard < 120; guard++) {
    const queued = listApplications({ status: 'queued', limit: 100 }).sort(
      (a, b) => (b.job?.score ?? 0) - (a.job?.score ?? 0),
    );
    if (!queued.length) break;
    let didProgress = false;
    let hitCap = false;
    for (const app of queued) {
      const job = app.job;
      if (!job) continue;
      const settings = getSettings();
      const resume = getActiveResume();
      const activeRunId = runId ?? getActiveRun()?.id ?? null;
      const tz = settings.automation.timezone || 'UTC';

      if (app.mode === 'auto' && respectDailyLimit) {
        const submittedToday = countSubmittedToday(settings);
        if (submittedToday >= settings.preferences.dailyLimit) {
          hitCap = true;
          if (!capWarned) {
            capWarned = true;
            addLog(activeRunId, 'info', `Daily limit of ${settings.preferences.dailyLimit} applications reached. Remaining items stay queued for the next run.`);
          }
          continue;
        }
      }

      if (!supportedAts(job.ats)) {
        const now = nowIso();
        updateApplication(app.id, {
          status: 'manual_required',
          holdReason: null,
          failureReason: 'This employer uses a company application page. Open the job and apply there.',
          updatedAt: now,
          lastAttemptAt: null,
          runId: activeRunId,
        } as never);
        setJobStatus(job.id, 'manual_required');
        addLog(activeRunId, 'warn', `${job.title} at ${job.company} uses a company site; moved to manual apply.`);
        didProgress = true;
        continue;
      }

      if (!resume) {
        updateApplication(app.id, {
          status: 'failed',
          failureReason: 'No active resume is available. Upload a resume and retry.',
          runId: activeRunId,
        } as never);
        setJobStatus(job.id, 'failed');
        addLog(activeRunId, 'error', `Cannot apply to ${job.title}: no active resume.`);
        didProgress = true;
        continue;
      }

      didProgress = true;
      const attemptNumber = app.attempts + 1;
      updateApplication(app.id, {
        status: 'in_progress',
        holdReason: null,
        lastAttemptAt: nowIso(),
        attempts: attemptNumber,
        failureReason: '',
        pendingQuestions: [],
        runId: activeRunId,
      } as never);
      setJobStatus(job.id, 'applying');
      addLog(activeRunId, 'info', `Applying: ${job.title} at ${job.company} via ${ATS_LABELS[job.ats] ?? job.ats}…`);

      let coverLetter = app.coverLetter;
      if (!coverLetter.trim()) {
        const generated = await generateCoverLetter(settings, job, resume.text);
        coverLetter = generated.text;
        updateApplication(app.id, { coverLetter } as never);
      }

      const screenshotFile = `app-${app.id}-${Date.now()}.png`;
      const screenshotPath = path.join(SCREENSHOT_DIR, screenshotFile);
      const outcome = await applyToJob({
        job,
        profile: settings.profile,
        resumePath: findResumePath(resume.filename),
        resumeText: resume.text,
        coverLetter,
        answerRules: listAnswers(),
        settings,
        headless: settings.automation.headless,
        screenshotPath,
        log: (m) => addLog(activeRunId, 'info', `${job.company}: ${truncate(m, 180)}`),
      });
      const shot = fs.existsSync(screenshotPath) ? screenshotFile : '';

      if (outcome.status === 'submitted') {
        const submittedAt = nowIso();
        updateApplication(app.id, {
          status: 'submitted',
          stage: 'applied',
          holdReason: null,
          submittedAt,
          confirmation: outcome.confirmation || 'Application submitted',
          confirmationUrl: outcome.confirmationUrl || job.applyUrl,
          failureReason: '',
          pendingQuestions: [],
          answersUsed: outcome.answersUsed ?? [],
          screenshotFile: shot,
          coverLetter,
          resumeId: resume.id,
          runId: activeRunId,
        } as never);
        setJobStatus(job.id, 'applied', { coverLetter });
        addLog(activeRunId, 'success', `Applied: ${job.title} at ${job.company}. Confirmation: ${truncate(outcome.confirmation || 'received', 110)}`);
      } else if (outcome.status === 'needs_review') {
        const hold: HoldReason = outcome.holdReason ?? 'unknown_questions';
        updateApplication(app.id, {
          status: 'needs_review',
          holdReason: hold,
          pendingQuestions: outcome.pendingQuestions ?? [],
          answersUsed: outcome.answersUsed ?? [],
          failureReason: outcome.error ?? '',
          screenshotFile: shot,
          coverLetter,
          resumeId: resume.id,
          runId: activeRunId,
        } as never);
        setJobStatus(job.id, 'needs_review', { coverLetter });
        if (hold === 'captcha') {
          addLog(activeRunId, 'warn', `Paused: ${job.company} showed a security check. Open the job page to finish this one by hand.`);
        } else if (hold === 'unknown_questions') {
          addLog(activeRunId, 'warn', `Needs your answers: ${job.company} asks ${outcome.pendingQuestions?.length ?? 0} question${(outcome.pendingQuestions?.length ?? 0) === 1 ? '' : 's'} JobLoop could not answer confidently.`);
        } else {
          addLog(activeRunId, 'warn', `Needs review: ${job.title} at ${job.company} — ${truncate(outcome.error ?? 'form did not submit', 150)}`);
        }
      } else {
        const msg = outcome.error || 'Application failed before submission.';
        if (transientError(msg) && attemptNumber < 2) {
          updateApplication(app.id, {
            status: 'queued',
            holdReason: null,
            failureReason: msg,
            answersUsed: outcome.answersUsed ?? [],
            screenshotFile: shot,
            coverLetter,
            runId: activeRunId,
          } as never);
          setJobStatus(job.id, 'queued', { coverLetter });
          addLog(activeRunId, 'warn', `Temporary error for ${job.company}. Retrying once…`);
          await sleep(2500);
        } else {
          updateApplication(app.id, {
            status: 'failed',
            holdReason: null,
            failureReason: msg,
            answersUsed: outcome.answersUsed ?? [],
            screenshotFile: shot,
            coverLetter,
            runId: activeRunId,
          } as never);
          setJobStatus(job.id, 'failed', { coverLetter });
          addLog(activeRunId, 'error', `Failed: ${job.title} at ${job.company} — ${truncate(msg, 160)}`);
        }
      }
      if (outcome.status !== 'failed' || !transientError(outcome.error || '')) {
        // Be polite between real browser submissions.
        await sleep(2200 + Math.floor(Math.random() * 1300));
      }
    }
    if (!didProgress) break;
    if (hitCap) {
      // Auto-mode items are capped. Approved items (if any) were processed above; loop once more to catch newly approved ones.
      const stillRunnable = listApplications({ status: 'queued', limit: 100 }).some((a) => a.mode === 'approved');
      if (!stillRunnable) break;
    }
  }
}

/**
 * Serialize browser work. If another worker is active, wait for it, then check for newly queued items.
 */
export async function processQueuedApplications(runId: number | null, respectDailyLimit: boolean): Promise<void> {
  while (applicationWorker) {
    await applicationWorker.catch(() => {});
  }
  if (!listApplications({ status: 'queued', limit: 1 }).length) return;
  const worker = runApplicationWorker(runId, respectDailyLimit);
  applicationWorker = worker;
  try {
    await worker;
  } finally {
    if (applicationWorker === worker) applicationWorker = null;
  }
}

export function kickApplicationWorker(runId: number | null = null): void {
  void processQueuedApplications(runId ?? getActiveRun()?.id ?? null, true).catch((err) => {
    console.error('Application worker error:', err);
    addLog(getActiveRun()?.id ?? null, 'error', `Application worker failed: ${err instanceof Error ? err.message : String(err)}`);
  });
}

/* ------------------------- manual actions used by API ----------------------- */

export async function queueJobForApproval(jobId: number): Promise<ApplicationRecord> {
  const job = getJob(jobId);
  if (!job) throw new UserError('Job not found.');
  if (!supportedAts(job.ats)) {
    throw new UserError('This employer uses its own application page. Open the job and mark it applied after you submit.');
  }
  const existing = getApplicationByJob(jobId);
  if (existing) {
    if (existing.status === 'submitted') throw new UserError('You have already applied to this job.');
    if (existing.status === 'queued' || existing.status === 'in_progress') return existing;
    if (existing.status === 'needs_review' && existing.holdReason === 'unknown_questions') {
      throw new UserError('Answer the pending questions first, then retry.');
    }
    if (existing.status === 'failed' || (existing.status === 'needs_review' && existing.holdReason !== 'unknown_questions')) {
      // One-click retry / approval. The worker will create a fresh cover letter if needed.
      updateApplication(existing.id, {
        status: 'queued',
        holdReason: null,
        mode: 'approved',
        failureReason: '',
        pendingQuestions: [],
      } as never);
      setJobStatus(jobId, 'queued');
      kickApplicationWorker(existing.runId ?? null);
      return getApplicationByJob(jobId)!;
    }
    throw new UserError('This job already has an application in the ledger.');
  }
  const resume = getActiveResume();
  const settings = getSettings();
  if (!resume) throw new UserError('Upload a resume first.');
  if (!settings.onboardingComplete) throw new UserError('Finish onboarding first.');
  const letter = await generateCoverLetter(settings, job, resume.text);
  createApplication({
    jobId,
    status: 'queued',
    stage: 'pending',
    mode: 'approved',
    resumeId: resume.id,
    coverLetter: letter.text,
    runId: getActiveRun()?.id ?? null,
  });
  setJobStatus(jobId, 'queued', { coverLetter: letter.text });
  addLog(getActiveRun()?.id ?? null, 'info', `Queued by you: ${job.title} at ${job.company}.`);
  kickApplicationWorker(getActiveRun()?.id ?? null);
  return getApplicationByJob(jobId)!;
}

export function approvePendingApplication(appId: number): ApplicationRecord {
  const app = listApplications({ limit: 1000 }).find((a) => a.id === appId);
  if (!app) throw new UserError('Application not found.');
  const job = getJob(app.jobId);
  if (!job) throw new UserError('Job not found.');
  if (!supportedAts(job.ats)) throw new UserError('This job needs a manual application on the company site.');
  if (app.status === 'submitted') throw new UserError('This application is already submitted.');
  if (app.status === 'needs_review' && app.holdReason === 'unknown_questions') {
    throw new UserError('Answer the pending questions and retry instead.');
  }
  if (app.status === 'in_progress' || app.status === 'queued') return app;
  updateApplication(appId, {
    status: 'queued',
    holdReason: null,
    mode: 'approved',
    failureReason: '',
    pendingQuestions: [],
    runId: getActiveRun()?.id ?? app.runId,
  } as never);
  setJobStatus(job.id, 'queued');
  addLog(getActiveRun()?.id ?? null, 'info', `Approved by you: ${job.title} at ${job.company}.`);
  kickApplicationWorker(getActiveRun()?.id ?? null);
  return listApplications({ limit: 1000 }).find((a) => a.id === appId)!;
}

export async function saveAnswersAndRetry(appId: number, answers: { question: string; answer: string }[]): Promise<ApplicationRecord> {
  const app = listApplications({ limit: 1000 }).find((a) => a.id === appId);
  if (!app) throw new UserError('Application not found.');
  if (app.status === 'submitted') throw new UserError('This application is already submitted.');
  const job = getJob(app.jobId);
  if (!job) throw new UserError('Job not found.');
  const cleaned = answers.map((a) => ({ question: a.question.trim(), answer: a.answer.trim() })).filter((a) => a.question && a.answer);
  if (!cleaned.length || cleaned.length < app.pendingQuestions.length) {
    throw new UserError('Add an answer for every pending question before retrying.');
  }
  const { addAnswer } = await import('./db.js');
  for (const a of cleaned) addAnswer(a.question, a.answer);
  updateApplication(appId, {
    status: 'queued',
    holdReason: null,
    mode: 'approved',
    pendingQuestions: [],
    failureReason: '',
    runId: getActiveRun()?.id ?? app.runId,
  } as never);
  setJobStatus(job.id, 'queued');
  addLog(getActiveRun()?.id ?? null, 'info', `Answers saved. Retrying ${job.title} at ${job.company}.`);
  kickApplicationWorker(getActiveRun()?.id ?? null);
  return listApplications({ limit: 1000 }).find((a) => a.id === appId)!;
}

export function retryApplication(appId: number): ApplicationRecord {
  return approvePendingApplication(appId);
}

export function markJobAppliedManually(jobId: number, stage: ApplicationStage = 'applied'): ApplicationRecord {
  const job = getJob(jobId);
  if (!job) throw new UserError('Job not found.');
  const existing = getApplicationByJob(jobId);
  const now = nowIso();
  const settings = getSettings();
  if (existing) {
    if (existing.status !== 'submitted') {
      updateApplication(existing.id, {
        status: 'submitted',
        stage,
        holdReason: null,
        submittedAt: existing.submittedAt ?? now,
        confirmation: existing.confirmation || 'Marked as applied by you',
        confirmationUrl: existing.confirmationUrl || job.applyUrl,
        failureReason: '',
        pendingQuestions: [],
        mode: 'approved',
      } as never);
      setJobStatus(jobId, 'applied');
    } else if (stage && stage !== existing.stage) {
      updateApplication(existing.id, { stage } as never);
    }
    addLog(getActiveRun()?.id ?? null, 'success', `Marked as applied by you: ${job.title} at ${job.company}.`);
    return getApplicationByJob(jobId)!;
  }
  const resume = getActiveResume();
  createApplication({
    jobId,
    status: 'submitted',
    stage,
    holdReason: null,
    mode: 'approved',
    resumeId: resume?.id ?? null,
    coverLetter: job.coverLetter ?? '',
    runId: getActiveRun()?.id ?? null,
  });
  updateApplication(getApplicationByJob(jobId)!.id, {
    submittedAt: now,
    confirmation: 'Marked as applied by you',
    confirmationUrl: job.applyUrl,
  } as never);
  setJobStatus(jobId, 'applied');
  addLog(getActiveRun()?.id ?? null, 'success', `Added to ledger as applied: ${job.title} at ${job.company}.`);
  return getApplicationByJob(jobId)!;
}

export function updateApplicationStage(appId: number, stage: ApplicationStage): ApplicationRecord {
  const app = listApplications({ limit: 1000 }).find((a) => a.id === appId);
  if (!app) throw new UserError('Application not found.');
  updateApplication(appId, { stage } as never);
  return getApplicationByJob(app.jobId)!;
}

export function skipJob(jobId: number): JobRecord {
  const job = getJob(jobId);
  if (!job) throw new UserError('Job not found.');
  if (job.status === 'applied') throw new UserError('This job is already in your ledger as applied.');
  setJobStatus(jobId, 'skipped');
  return getJob(jobId)!;
}

export function restoreJob(jobId: number): JobRecord {
  const job = getJob(jobId);
  if (!job) throw new UserError('Job not found.');
  if (job.status === 'skipped') {
    const app = getApplicationByJob(jobId);
    setJobStatus(jobId, app ? 'needs_review' : 'new');
  }
  return getJob(jobId)!;
}

export function reopenJob(jobId: number): JobRecord {
  return restoreJob(jobId);
}
