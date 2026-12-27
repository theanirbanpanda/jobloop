import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  EMPTY_RUN_STATS,
  type AnswerRule,
  type ApplicationRecord,
  type ApplicationStage,
  type ApplicationStatus,
  type HoldReason,
  type JobRecord,
  type JobStatus,
  type Recommendation,
  type ResumeRecord,
  type RunLog,
  type RunRecord,
  type RunStats,
  type Settings,
} from '../shared/types.js';
import { nowIso, sha1 } from './util.js';

export const DATA_DIR = path.resolve(process.env.JOBLOOP_DATA_DIR || path.join(process.cwd(), 'data'));
export const RESUME_DIR = path.join(DATA_DIR, 'resumes');
export const SCREENSHOT_DIR = path.join(DATA_DIR, 'screenshots');
export const DB_PATH = path.join(DATA_DIR, 'jobloop.db');

fs.mkdirSync(RESUME_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS resumes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    text TEXT NOT NULL,
    skills TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fingerprint TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    url TEXT NOT NULL,
    apply_url TEXT NOT NULL,
    ats TEXT NOT NULL DEFAULT 'external',
    title TEXT NOT NULL,
    company TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    workplace TEXT NOT NULL DEFAULT '',
    employment_type TEXT NOT NULL DEFAULT '',
    salary TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    posted_at TEXT NOT NULL DEFAULT '',
    discovered_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    score_source TEXT NOT NULL DEFAULT 'local',
    matched_skills TEXT NOT NULL DEFAULT '[]',
    missing_skills TEXT NOT NULL DEFAULT '[]',
    reasons TEXT NOT NULL DEFAULT '[]',
    gaps TEXT NOT NULL DEFAULT '[]',
    recommendation TEXT NOT NULL DEFAULT 'skip',
    status TEXT NOT NULL DEFAULT 'new',
    excluded_reason TEXT,
    ai_summary TEXT,
    cover_letter TEXT,
    first_run_id INTEGER,
    last_run_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
  CREATE INDEX IF NOT EXISTS idx_jobs_score ON jobs(score DESC);
  CREATE INDEX IF NOT EXISTS idx_jobs_discovered ON jobs(discovered_at DESC);

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'needs_review',
    stage TEXT NOT NULL DEFAULT 'pending',
    hold_reason TEXT,
    mode TEXT NOT NULL DEFAULT 'auto',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    submitted_at TEXT,
    last_attempt_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    resume_id INTEGER,
    cover_letter TEXT NOT NULL DEFAULT '',
    confirmation TEXT NOT NULL DEFAULT '',
    confirmation_url TEXT NOT NULL DEFAULT '',
    failure_reason TEXT NOT NULL DEFAULT '',
    pending_questions TEXT NOT NULL DEFAULT '[]',
    answers_used TEXT NOT NULL DEFAULT '[]',
    screenshot_file TEXT NOT NULL DEFAULT '',
    run_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
  CREATE INDEX IF NOT EXISTS idx_applications_submitted ON applications(submitted_at DESC);

  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'running',
    started_at TEXT NOT NULL,
    finished_at TEXT,
    stats TEXT NOT NULL DEFAULT '{}',
    error TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS run_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER,
    ts TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'info',
    message TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_logs_run ON run_logs(run_id, id);

  CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function mergeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const d = DEFAULT_SETTINGS;
  const r = raw ?? {};
  return {
    profile: { ...d.profile, ...(r.profile ?? {}) },
    preferences: {
      ...d.preferences,
      ...(r.preferences ?? {}),
      titles: Array.isArray(r.preferences?.titles) ? r.preferences.titles : d.preferences.titles,
      locations: Array.isArray(r.preferences?.locations) ? r.preferences.locations : d.preferences.locations,
      employmentTypes: Array.isArray(r.preferences?.employmentTypes)
        ? r.preferences.employmentTypes
        : d.preferences.employmentTypes,
      excludeCompanies: Array.isArray(r.preferences?.excludeCompanies)
        ? r.preferences.excludeCompanies
        : d.preferences.excludeCompanies,
      excludeKeywords: Array.isArray(r.preferences?.excludeKeywords)
        ? r.preferences.excludeKeywords
        : d.preferences.excludeKeywords,
    },
    automation: { ...d.automation, ...(r.automation ?? {}) },
    sources: {
      ...d.sources,
      ...(r.sources ?? {}),
      // India boards keep their defaults. The global remote feeds can be turned on in saved settings.
      linkedin: d.sources.linkedin,
      instahyre: d.sources.instahyre,
      internshala: d.sources.internshala,
      shine: d.sources.shine,
      naukri: d.sources.naukri,
      indeed: d.sources.indeed,
      foundit: d.sources.foundit,
      cutshort: d.sources.cutshort,
      apna: d.sources.apna,
      workable: d.sources.workable,
      websearch: d.sources.websearch,
      remotive: typeof r.sources?.remotive === 'boolean' ? r.sources.remotive : d.sources.remotive,
      arbeitnow: typeof r.sources?.arbeitnow === 'boolean' ? r.sources.arbeitnow : d.sources.arbeitnow,
      remoteok: typeof r.sources?.remoteok === 'boolean' ? r.sources.remoteok : d.sources.remoteok,
      jobicy: typeof r.sources?.jobicy === 'boolean' ? r.sources.jobicy : d.sources.jobicy,
      adzuna: { ...d.sources.adzuna, ...(r.sources?.adzuna ?? {}) },
      greenhouse: Array.isArray(r.sources?.greenhouse) ? r.sources.greenhouse : d.sources.greenhouse,
      lever: Array.isArray(r.sources?.lever) ? r.sources.lever : d.sources.lever,
      ashby: Array.isArray(r.sources?.ashby) ? r.sources.ashby : d.sources.ashby,
      smartrecruiters: Array.isArray(r.sources?.smartrecruiters) ? r.sources.smartrecruiters : d.sources.smartrecruiters,
      workday: Array.isArray(r.sources?.workday) ? r.sources.workday : d.sources.workday,
      careers: Array.isArray(r.sources?.careers) ? r.sources.careers : d.sources.careers,
    },
    ai: { ...d.ai, ...(r.ai ?? {}) },
    onboardingComplete: Boolean(r.onboardingComplete),
  };
}

export function getSettings(): Settings {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'app'`).get() as { value?: string } | undefined;
  const saved = parseJson<Partial<Settings>>(row?.value, {});
  return mergeSettings(saved);
}

export function saveSettings(settings: Settings): Settings {
  const current = getSettings();
  const merged = mergeSettings({
    ...current,
    ...settings,
    profile: { ...current.profile, ...settings.profile },
    preferences: { ...current.preferences, ...settings.preferences },
    automation: { ...current.automation, ...settings.automation },
    sources: {
      ...current.sources,
      ...settings.sources,
      adzuna: {
        ...current.sources.adzuna,
        ...settings.sources?.adzuna,
        // Keep the stored Adzuna key when the UI sends a masked/blank value.
        appKey:
          settings.sources?.adzuna?.appKey === undefined || settings.sources?.adzuna?.appKey === MASK
            ? current.sources.adzuna.appKey
            : settings.sources.adzuna.appKey,
      },
    },
    // Keep the stored AI key when the UI sends a masked/blank value.
    ai: {
      ...current.ai,
      ...settings.ai,
      apiKey: settings.ai?.apiKey === undefined || settings.ai?.apiKey === MASK ? current.ai.apiKey : settings.ai.apiKey,
    },
  });
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(JSON.stringify(merged));
  return merged;
}

export const MASK = '••••••••';

/* ---------------------------------- resumes --------------------------------- */

interface ResumeRow {
  id: number;
  filename: string;
  original_name: string;
  mime: string;
  size: number;
  text: string;
  skills: string;
  active: number;
  created_at: string;
}

function mapResume(row: ResumeRow): ResumeRecord {
  return {
    id: row.id,
    filename: row.filename,
    originalName: row.original_name,
    mime: row.mime,
    size: row.size,
    text: row.text,
    skills: parseJson<string[]>(row.skills, []),
    createdAt: row.created_at,
    active: Boolean(row.active),
  };
}

export function addResume(input: {
  filename: string;
  originalName: string;
  mime: string;
  size: number;
  text: string;
  skills: string[];
}): ResumeRecord {
  const createdAt = nowIso();
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE resumes SET active = 0').run();
    const result = db
      .prepare(
        `INSERT INTO resumes (filename, original_name, mime, size, text, skills, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(input.filename, input.originalName, input.mime, input.size, input.text, JSON.stringify(input.skills), createdAt);
    db.exec('COMMIT');
    return getResume(Number(result.lastInsertRowid))!;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getResume(id: number): ResumeRecord | null {
  const row = db.prepare('SELECT * FROM resumes WHERE id = ?').get(id) as ResumeRow | undefined;
  return row ? mapResume(row) : null;
}

export function getActiveResume(): ResumeRecord | null {
  const row = db.prepare('SELECT * FROM resumes WHERE active = 1 ORDER BY id DESC LIMIT 1').get() as
    | ResumeRow
    | undefined;
  return row ? mapResume(row) : null;
}

export function listResumes(): ResumeRecord[] {
  const rows = db.prepare('SELECT * FROM resumes ORDER BY id DESC').all() as unknown as ResumeRow[];
  return rows.map(mapResume);
}

export function activateResume(id: number): ResumeRecord | null {
  const resume = getResume(id);
  if (!resume) return null;
  db.prepare('UPDATE resumes SET active = 0').run();
  db.prepare('UPDATE resumes SET active = 1 WHERE id = ?').run(id);
  return getResume(id);
}

/* ----------------------------------- jobs ---------------------------------- */

interface JobRow {
  id: number;
  fingerprint: string;
  source: string;
  external_id: string;
  url: string;
  apply_url: string;
  ats: string;
  title: string;
  company: string;
  location: string;
  workplace: string;
  employment_type: string;
  salary: string;
  description: string;
  tags: string;
  posted_at: string;
  discovered_at: string;
  updated_at: string;
  score: number;
  score_source: string;
  matched_skills: string;
  missing_skills: string;
  reasons: string;
  gaps: string;
  recommendation: string;
  status: string;
  excluded_reason: string | null;
  ai_summary: string | null;
  cover_letter: string | null;
  first_run_id: number | null;
  last_run_id: number | null;
}

export function mapJob(row: JobRow): JobRecord {
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    source: row.source,
    externalId: row.external_id,
    url: row.url,
    applyUrl: row.apply_url,
    ats: row.ats,
    title: row.title,
    company: row.company,
    location: row.location,
    workplace: row.workplace,
    employmentType: row.employment_type,
    salary: row.salary,
    description: row.description,
    tags: parseJson<string[]>(row.tags, []),
    postedAt: row.posted_at,
    discoveredAt: row.discovered_at,
    updatedAt: row.updated_at,
    score: row.score,
    scoreSource: row.score_source as JobRecord['scoreSource'],
    matchedSkills: parseJson<string[]>(row.matched_skills, []),
    missingSkills: parseJson<string[]>(row.missing_skills, []),
    reasons: parseJson<string[]>(row.reasons, []),
    gaps: parseJson<string[]>(row.gaps, []),
    recommendation: row.recommendation as Recommendation,
    status: row.status as JobStatus,
    excludedReason: row.excluded_reason,
    aiSummary: row.ai_summary,
    coverLetter: row.cover_letter,
    firstRunId: row.first_run_id,
    lastRunId: row.last_run_id,
  };
}

export interface JobInput {
  fingerprint: string;
  source: string;
  externalId: string;
  url: string;
  applyUrl: string;
  ats: string;
  title: string;
  company: string;
  location: string;
  workplace: string;
  employmentType: string;
  salary: string;
  description: string;
  tags: string[];
  postedAt: string;
}

export interface ScoreInput {
  score: number;
  scoreSource: 'local' | 'ai' | 'hybrid';
  matchedSkills: string[];
  missingSkills: string[];
  reasons: string[];
  gaps: string[];
  recommendation: Recommendation;
  excludedReason: string | null;
  aiSummary?: string | null;
}

export function jobExists(fingerprint: string): boolean {
  return Boolean(db.prepare('SELECT 1 AS x FROM jobs WHERE fingerprint = ?').get(fingerprint));
}

export function getJob(id: number): JobRecord | null {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
  return row ? mapJob(row) : null;
}

export interface JobIdentity {
  id: number;
  fingerprint: string;
  company: string;
  title: string;
  location: string;
  status: string;
}

/** Light list used to find the same posting on another job site. */
export function listJobIdentities(): JobIdentity[] {
  const rows = db
    .prepare('SELECT id, fingerprint, company, title, location, status FROM jobs')
    .all() as unknown as JobIdentity[];
  return rows;
}

export function getJobByFingerprint(fingerprint: string): JobRecord | null {
  const row = db.prepare('SELECT * FROM jobs WHERE fingerprint = ?').get(fingerprint) as JobRow | undefined;
  return row ? mapJob(row) : null;
}

export function upsertJob(job: JobInput, score: ScoreInput, runId: number | null): { job: JobRecord; fresh: boolean } {
  const existing = getJobByFingerprint(job.fingerprint);
  const now = nowIso();
  if (existing) {
    db.prepare(
      `UPDATE jobs SET
         url = ?, apply_url = ?, ats = ?, title = ?, company = ?, location = ?, workplace = ?,
         employment_type = ?, salary = ?, description = ?, tags = ?, posted_at = ?,
         updated_at = ?, score = ?, score_source = ?, matched_skills = ?, missing_skills = ?,
         reasons = ?, gaps = ?, recommendation = ?, excluded_reason = ?, ai_summary = ?, last_run_id = ?
       WHERE id = ?`,
    ).run(
      job.url,
      job.applyUrl,
      job.ats,
      job.title,
      job.company,
      job.location,
      job.workplace,
      job.employmentType,
      job.salary,
      job.description,
      JSON.stringify(job.tags),
      job.postedAt,
      now,
      score.score,
      score.scoreSource,
      JSON.stringify(score.matchedSkills),
      JSON.stringify(score.missingSkills),
      JSON.stringify(score.reasons),
      JSON.stringify(score.gaps),
      score.recommendation,
      score.excludedReason,
      score.aiSummary ?? existing.aiSummary ?? null,
      runId,
      existing.id,
    );
    // Keep terminal / in-flight states intact. An excluded job is hidden unless the user skipped it.
    return { job: getJob(existing.id)!, fresh: false };
  }
  const result = db
    .prepare(
      `INSERT INTO jobs (
         fingerprint, source, external_id, url, apply_url, ats, title, company, location, workplace,
         employment_type, salary, description, tags, posted_at, discovered_at, updated_at,
         score, score_source, matched_skills, missing_skills, reasons, gaps, recommendation,
         status, excluded_reason, ai_summary, first_run_id, last_run_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      job.fingerprint,
      job.source,
      job.externalId,
      job.url,
      job.applyUrl,
      job.ats,
      job.title,
      job.company,
      job.location,
      job.workplace,
      job.employmentType,
      job.salary,
      job.description,
      JSON.stringify(job.tags),
      job.postedAt,
      now,
      now,
      score.score,
      score.scoreSource,
      JSON.stringify(score.matchedSkills),
      JSON.stringify(score.missingSkills),
      JSON.stringify(score.reasons),
      JSON.stringify(score.gaps),
      score.recommendation,
      score.excludedReason ? 'skipped' : 'new',
      score.excludedReason,
      score.aiSummary ?? null,
      runId,
      runId,
    );
  return { job: getJob(Number(result.lastInsertRowid))!, fresh: true };
}

export function updateJobScore(id: number, score: ScoreInput, status?: JobStatus): void {
  const sets = [
    'score = ?',
    'score_source = ?',
    'matched_skills = ?',
    'missing_skills = ?',
    'reasons = ?',
    'gaps = ?',
    'recommendation = ?',
    'excluded_reason = ?',
    'updated_at = ?',
  ];
  const params: SQLInputValue[] = [
    score.score,
    score.scoreSource,
    JSON.stringify(score.matchedSkills),
    JSON.stringify(score.missingSkills),
    JSON.stringify(score.reasons),
    JSON.stringify(score.gaps),
    score.recommendation,
    score.excludedReason,
    nowIso(),
  ];
  if (status) {
    sets.push('status = ?');
    params.push(status);
  }
  params.push(id);
  db.prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`).run(...params);
}

export function setJobStatus(id: number, status: JobStatus, extra: Partial<{ coverLetter: string | null }> = {}): void {
  if (extra.coverLetter !== undefined) {
    db.prepare('UPDATE jobs SET status = ?, cover_letter = ?, updated_at = ? WHERE id = ?').run(
      status,
      extra.coverLetter,
      nowIso(),
      id,
    );
  } else {
    db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
  }
}

export interface JobQuery {
  status?: string;
  search?: string;
  minScore?: number;
  maxScore?: number;
  sort?: 'score' | 'date' | 'company';
  limit?: number;
  offset?: number;
  recommendation?: string;
  ats?: string;
  source?: string;
  includeExcluded?: boolean;
  shortlistedOnly?: boolean;
}

export function listJobs(q: JobQuery = {}): { jobs: JobRecord[]; total: number } {
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  if (q.status && q.status !== 'all') {
    const statuses = q.status.split(',').map((s) => s.trim()).filter(Boolean);
    where.push(`status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  } else if (!q.includeExcluded && q.status !== 'all') {
    where.push(`status != 'skipped'`);
  }
  if (q.shortlistedOnly) {
    where.push(`status = 'new'`);
  }
  if (typeof q.minScore === 'number') {
    where.push('score >= ?');
    params.push(q.minScore);
  }
  if (typeof q.maxScore === 'number') {
    where.push('score <= ?');
    params.push(q.maxScore);
  }
  if (q.recommendation) {
    where.push('recommendation = ?');
    params.push(q.recommendation);
  }
  if (q.ats) {
    if (q.ats === 'manual') where.push(`ats = 'external'`);
    else {
      where.push('ats = ?');
      params.push(q.ats);
    }
  }
  if (q.source) {
    where.push('source = ?');
    params.push(q.source);
  }
  if (q.search?.trim()) {
    const term = `%${q.search.trim().toLowerCase()}%`;
    where.push('(LOWER(title) LIKE ? OR LOWER(company) LIKE ? OR LOWER(location) LIKE ?)');
    params.push(term, term, term);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order =
    q.sort === 'date'
      ? `COALESCE(NULLIF(posted_at, ''), discovered_at) DESC`
      : q.sort === 'company'
        ? 'LOWER(company) ASC, score DESC'
        : 'score DESC, COALESCE(NULLIF(posted_at, \'\'), discovered_at) DESC';
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM jobs ${whereSql}`).get(...params) as { n: number }).n;
  const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
  const offset = Math.max(q.offset ?? 0, 0);
  const rows = db
    .prepare(`SELECT * FROM jobs ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as unknown as JobRow[];
  return { jobs: rows.map(mapJob), total };
}

/* ------------------------------- applications ------------------------------ */

interface ApplicationRow {
  id: number;
  job_id: number;
  status: string;
  stage: string;
  hold_reason: string | null;
  mode: string;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  last_attempt_at: string | null;
  attempts: number;
  resume_id: number | null;
  cover_letter: string;
  confirmation: string;
  confirmation_url: string;
  failure_reason: string;
  pending_questions: string;
  answers_used: string;
  screenshot_file: string;
  run_id: number | null;
  job_row?: JobRow;
}

function mapApplication(row: ApplicationRow): ApplicationRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    status: row.status as ApplicationStatus,
    stage: row.stage as ApplicationStage,
    holdReason: row.hold_reason as HoldReason,
    mode: row.mode as ApplicationRecord['mode'],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
    lastAttemptAt: row.last_attempt_at,
    attempts: row.attempts,
    resumeId: row.resume_id,
    coverLetter: row.cover_letter,
    confirmation: row.confirmation,
    confirmationUrl: row.confirmation_url,
    failureReason: row.failure_reason,
    pendingQuestions: parseJson<string[]>(row.pending_questions, []),
    answersUsed: parseJson<{ question: string; answer: string }[]>(row.answers_used, []),
    screenshotFile: row.screenshot_file,
    runId: row.run_id,
    job: row.job_row ? mapJob(row.job_row) : undefined,
  };
}

export interface ApplicationQuery {
  status?: string;
  stage?: string;
  search?: string;
  limit?: number;
  withJob?: boolean;
}

const APP_SELECT = `
  SELECT a.*, j.id AS j_id, j.fingerprint AS j_fingerprint, j.source AS j_source, j.external_id AS j_external_id,
         j.url AS j_url, j.apply_url AS j_apply_url, j.ats AS j_ats, j.title AS j_title, j.company AS j_company,
         j.location AS j_location, j.workplace AS j_workplace, j.employment_type AS j_employment_type,
         j.salary AS j_salary, j.description AS j_description, j.tags AS j_tags, j.posted_at AS j_posted_at,
         j.discovered_at AS j_discovered_at, j.updated_at AS j_updated_at, j.score AS j_score,
         j.score_source AS j_score_source, j.matched_skills AS j_matched_skills, j.missing_skills AS j_missing_skills,
         j.reasons AS j_reasons, j.gaps AS j_gaps, j.recommendation AS j_recommendation, j.status AS j_status,
         j.excluded_reason AS j_excluded_reason, j.ai_summary AS j_ai_summary, j.cover_letter AS j_cover_letter,
         j.first_run_id AS j_first_run_id, j.last_run_id AS j_last_run_id
  FROM applications a JOIN jobs j ON j.id = a.job_id
`;

type JoinedRow = ApplicationRow & Record<string, unknown>;

function attachJob(row: ApplicationRow): ApplicationRecord {
  if (!('j_id' in row)) return mapApplication(row);
  const r = row as JoinedRow;
  const jobRow: JobRow = {
    id: r.j_id as number,
    fingerprint: r.j_fingerprint as string,
    source: r.j_source as string,
    external_id: r.j_external_id as string,
    url: r.j_url as string,
    apply_url: r.j_apply_url as string,
    ats: r.j_ats as string,
    title: r.j_title as string,
    company: r.j_company as string,
    location: r.j_location as string,
    workplace: r.j_workplace as string,
    employment_type: r.j_employment_type as string,
    salary: r.j_salary as string,
    description: r.j_description as string,
    tags: r.j_tags as string,
    posted_at: r.j_posted_at as string,
    discovered_at: r.j_discovered_at as string,
    updated_at: r.j_updated_at as string,
    score: r.j_score as number,
    score_source: r.j_score_source as string,
    matched_skills: r.j_matched_skills as string,
    missing_skills: r.j_missing_skills as string,
    reasons: r.j_reasons as string,
    gaps: r.j_gaps as string,
    recommendation: r.j_recommendation as string,
    status: r.j_status as string,
    excluded_reason: r.j_excluded_reason as string | null,
    ai_summary: r.j_ai_summary as string | null,
    cover_letter: r.j_cover_letter as string | null,
    first_run_id: r.j_first_run_id as number | null,
    last_run_id: r.j_last_run_id as number | null,
  };
  return { ...mapApplication(row), job: mapJob(jobRow) };
}

export function createApplication(input: {
  jobId: number;
  status: ApplicationStatus;
  stage?: ApplicationStage;
  holdReason?: HoldReason;
  mode?: 'auto' | 'approved';
  resumeId?: number | null;
  coverLetter?: string;
  runId?: number | null;
  failureReason?: string;
}): ApplicationRecord {
  const now = nowIso();
  const result = db
    .prepare(
      `INSERT INTO applications (job_id, status, stage, hold_reason, mode, created_at, updated_at, resume_id, cover_letter, failure_reason, run_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.jobId,
      input.status,
      input.stage ?? 'pending',
      input.holdReason ?? null,
      input.mode ?? 'auto',
      now,
      now,
      input.resumeId ?? null,
      input.coverLetter ?? '',
      input.failureReason ?? '',
      input.runId ?? null,
    );
  return getApplication(Number(result.lastInsertRowid))!;
}

export function getApplication(id: number): ApplicationRecord | null {
  const row = db.prepare(`${APP_SELECT} WHERE a.id = ?`).get(id) as ApplicationRow | undefined;
  return row ? attachJob(row) : null;
}

export function getApplicationByJob(jobId: number): ApplicationRecord | null {
  const row = db.prepare(`${APP_SELECT} WHERE a.job_id = ?`).get(jobId) as ApplicationRow | undefined;
  return row ? attachJob(row) : null;
}

export function listApplications(q: ApplicationQuery = {}): ApplicationRecord[] {
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  if (q.status && q.status !== 'all') {
    const items = q.status.split(',').map((s) => s.trim()).filter(Boolean);
    where.push(`a.status IN (${items.map(() => '?').join(',')})`);
    params.push(...items);
  }
  if (q.stage && q.stage !== 'all') {
    where.push('a.stage = ?');
    params.push(q.stage);
  }
  if (q.search?.trim()) {
    const term = `%${q.search.trim().toLowerCase()}%`;
    where.push('(LOWER(j.title) LIKE ? OR LOWER(j.company) LIKE ? OR LOWER(j.location) LIKE ?)');
    params.push(term, term, term);
  }
  const limit = Math.min(Math.max(q.limit ?? 300, 1), 1000);
  const rows = db
    .prepare(
      `${APP_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY COALESCE(a.submitted_at, a.created_at) DESC, a.id DESC LIMIT ?`,
    )
    .all(...params, limit) as unknown as ApplicationRow[];
  return rows.map(attachJob);
}

export function updateApplication(
  id: number,
  patch: Partial<{
    status: ApplicationStatus;
    stage: ApplicationStage;
    holdReason: HoldReason;
    mode: 'auto' | 'approved';
    submittedAt: string | null;
    lastAttemptAt: string | null;
    attempts: number;
    resumeId: number | null;
    coverLetter: string;
    confirmation: string;
    confirmationUrl: string;
    failureReason: string;
    pendingQuestions: string[];
    answersUsed: { question: string; answer: string }[];
    screenshotFile: string;
    runId: number | null;
  }>,
): ApplicationRecord | null {
  const columns: Record<string, string> = {
    status: 'status',
    stage: 'stage',
    holdReason: 'hold_reason',
    mode: 'mode',
    submittedAt: 'submitted_at',
    lastAttemptAt: 'last_attempt_at',
    attempts: 'attempts',
    resumeId: 'resume_id',
    coverLetter: 'cover_letter',
    confirmation: 'confirmation',
    confirmationUrl: 'confirmation_url',
    failureReason: 'failure_reason',
    pendingQuestions: 'pending_questions',
    answersUsed: 'answers_used',
    screenshotFile: 'screenshot_file',
    runId: 'run_id',
  };
  const sets: string[] = [];
  const params: SQLInputValue[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const col = columns[key];
    if (!col) continue;
    sets.push(`${col} = ?`);
    if (key === 'pendingQuestions' || key === 'answersUsed') {
      params.push(JSON.stringify(value ?? []));
    } else if (value === undefined) {
      params.push(null);
    } else {
      params.push(value as SQLInputValue);
    }
  }
  if (!sets.length) return getApplication(id);
  sets.push('updated_at = ?');
  params.push(nowIso(), id);
  db.prepare(`UPDATE applications SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getApplication(id);
}

export function deleteApplicationForJob(jobId: number): void {
  db.prepare('DELETE FROM applications WHERE job_id = ?').run(jobId);
}

/* ----------------------------------- runs ---------------------------------- */

interface RunRow {
  id: number;
  trigger: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  stats: string;
  error: string;
  summary: string;
}

function mapRun(row: RunRow): RunRecord {
  return {
    id: row.id,
    trigger: row.trigger as RunRecord['trigger'],
    status: row.status as RunRecord['status'],
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    stats: { ...EMPTY_RUN_STATS, ...parseJson<Partial<RunStats>>(row.stats, {}) },
    error: row.error,
    summary: row.summary,
  };
}

export function createRun(trigger: RunRecord['trigger'], summary = ''): RunRecord {
  const result = db
    .prepare(`INSERT INTO runs (trigger, status, started_at, stats, summary) VALUES (?, 'running', ?, ?, ?)`)
    .run(trigger, nowIso(), JSON.stringify(EMPTY_RUN_STATS), summary);
  return getRun(Number(result.lastInsertRowid))!;
}

export function getRun(id: number): RunRecord | null {
  const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as RunRow | undefined;
  return row ? mapRun(row) : null;
}

export function listRuns(limit = 50): RunRecord[] {
  const rows = db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT ?').all(limit) as unknown as RunRow[];
  return rows.map(mapRun);
}

export function getActiveRun(): RunRecord | null {
  const row = db.prepare(`SELECT * FROM runs WHERE status = 'running' ORDER BY id DESC LIMIT 1`).get() as
    | RunRow
    | undefined;
  return row ? mapRun(row) : null;
}

export function getLastFinishedRun(): RunRecord | null {
  const row = db
    .prepare(`SELECT * FROM runs WHERE status IN ('completed','partial','failed') ORDER BY id DESC LIMIT 1`)
    .get() as RunRow | undefined;
  return row ? mapRun(row) : null;
}

export function updateRunStats(id: number, stats: RunStats, summary = ''): void {
  if (summary) {
    db.prepare('UPDATE runs SET stats = ?, summary = ? WHERE id = ?').run(JSON.stringify(stats), summary, id);
  } else {
    db.prepare('UPDATE runs SET stats = ? WHERE id = ?').run(JSON.stringify(stats), id);
  }
}

export function finishRun(
  id: number,
  status: 'completed' | 'partial' | 'failed',
  stats: RunStats,
  summary: string,
  error = '',
): void {
  db.prepare('UPDATE runs SET status = ?, finished_at = ?, stats = ?, summary = ?, error = ? WHERE id = ?').run(
    status,
    nowIso(),
    JSON.stringify(stats),
    summary,
    error,
    id,
  );
}

export function failStaleRuns(): number {
  const stale = db.prepare(`SELECT id FROM runs WHERE status = 'running'`).all() as unknown as { id: number }[];
  for (const r of stale) {
    const logRow = db
      .prepare(`SELECT message FROM run_logs WHERE run_id = ? ORDER BY id DESC LIMIT 1`)
      .get(r.id) as { message?: string } | undefined;
    db.prepare(
      `UPDATE runs SET status = 'failed', finished_at = ?, error = ?, summary = ? WHERE id = ?`,
    ).run(nowIso(), 'The app stopped while this run was in progress.', logRow?.message ?? 'Interrupted by restart.', r.id);
  }
  return stale.length;
}

export function addLog(runId: number | null, level: RunLog['level'], message: string): void {
  db.prepare('INSERT INTO run_logs (run_id, ts, level, message) VALUES (?, ?, ?, ?)').run(
    runId,
    nowIso(),
    level,
    message,
  );
  const prefix = level === 'error' ? 'ERR ' : level === 'warn' ? 'WARN' : 'INFO';
  console.log(`[${prefix}]${runId ? ` [run ${runId}]` : ''} ${message}`);
}

export function listRunLogs(runId?: number | null, limit = 200): RunLog[] {
  const mapLog = (r: { id: number; run_id: number | null; ts: string; level: string; message: string }): RunLog => ({
    id: r.id,
    runId: r.run_id,
    ts: r.ts,
    level: r.level as RunLog['level'],
    message: r.message,
  });
  if (runId) {
    const rows = db
      .prepare('SELECT id, run_id, ts, level, message FROM run_logs WHERE run_id = ? ORDER BY id DESC LIMIT ?')
      .all(runId, limit) as unknown as { id: number; run_id: number | null; ts: string; level: string; message: string }[];
    return rows.reverse().map(mapLog);
  }
  const rows = db
    .prepare('SELECT id, run_id, ts, level, message FROM run_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as unknown as { id: number; run_id: number | null; ts: string; level: string; message: string }[];
  return rows.reverse().map(mapLog);
}

/* --------------------------------- answers --------------------------------- */

export function listAnswers(): AnswerRule[] {
  const rows = db.prepare('SELECT id, question, answer, updated_at FROM answers ORDER BY id ASC').all() as unknown as {
    id: number;
    question: string;
    answer: string;
    updated_at: string;
  }[];
  return rows.map((r) => ({ id: r.id, question: r.question, answer: r.answer, updatedAt: r.updated_at }));
}

export function addAnswer(question: string, answer: string): AnswerRule {
  const now = nowIso();
  const existing = db
    .prepare('SELECT id FROM answers WHERE LOWER(question) = LOWER(?) LIMIT 1')
    .get(question.trim()) as { id: number } | undefined;
  if (existing) {
    db.prepare('UPDATE answers SET answer = ?, updated_at = ? WHERE id = ?').run(answer.trim(), now, existing.id);
    return listAnswers().find((a) => a.id === existing.id)!;
  }
  const res = db
    .prepare('INSERT INTO answers (question, answer, updated_at) VALUES (?, ?, ?)')
    .run(question.trim(), answer.trim(), now);
  return listAnswers().find((a) => a.id === Number(res.lastInsertRowid))!;
}

export function updateAnswer(id: number, question: string, answer: string): AnswerRule | null {
  db.prepare('UPDATE answers SET question = ?, answer = ?, updated_at = ? WHERE id = ?').run(
    question.trim(),
    answer.trim(),
    nowIso(),
    id,
  );
  return listAnswers().find((a) => a.id === id) ?? null;
}

export function deleteAnswer(id: number): void {
  db.prepare('DELETE FROM answers WHERE id = ?').run(id);
}

export function newFingerprint(source: string, externalId: string): string {
  return sha1(`${source}:${externalId}`);
}

export function resetStuckApplications(): number {
  const stuck = db.prepare(`SELECT id, job_id FROM applications WHERE status = 'in_progress'`).all() as unknown as {
    id: number;
    job_id: number;
  }[];
  for (const app of stuck) {
    db.prepare(
      `UPDATE applications SET status = 'needs_review', hold_reason = 'interrupted', stage = 'pending',
         failure_reason = ?, updated_at = ? WHERE id = ?`,
    ).run('The app stopped while this application was in progress. Check the job page before retrying.', nowIso(), app.id);
    db.prepare(`UPDATE jobs SET status = 'needs_review', updated_at = ? WHERE id = ?`).run(nowIso(), app.job_id);
  }
  return stuck.length;
}
