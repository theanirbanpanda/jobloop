import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Settings } from '../shared/types.js';
import { DEFAULT_SETTINGS, EMPTY_RUN_STATS } from '../shared/types.js';

// Use a throwaway data folder so the real ledger is never touched.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobloop-test-'));
process.env.JOBLOOP_DATA_DIR = tmp;
process.env.JOBLOOP_DEMO = '1';
const dbm = await import('../server/db.js');

after(() => {
  try {
    dbm.db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('settings round-trip and keep masked secrets', () => {
  const initial = dbm.getSettings();
  assert.equal(initial.onboardingComplete, false);
  assert.equal(initial.automation.applyMode, 'review');

  const withKeys: Settings = {
    ...initial,
    profile: { ...initial.profile, firstName: 'Test', email: 'test@example.com' },
    ai: { ...initial.ai, enabled: true, apiKey: 'sk-secret-123' },
    sources: {
      ...initial.sources,
      adzuna: { ...initial.sources.adzuna, appKey: 'adzuna-secret' },
      remotive: true,
      remoteok: true,
    },
  };
  dbm.saveSettings(withKeys);
  let saved = dbm.getSettings();
  assert.equal(saved.ai.apiKey, 'sk-secret-123');
  assert.equal(saved.sources.adzuna.appKey, 'adzuna-secret');
  assert.equal(saved.profile.firstName, 'Test');
  assert.equal(saved.sources.remotive, true);
  assert.equal(saved.sources.remoteok, true);
  assert.equal(saved.sources.jobicy, false);

  // Sending the masked value back must keep the stored keys.
  dbm.saveSettings({
    ...saved,
    ai: { ...saved.ai, apiKey: dbm.MASK, model: 'gpt-4o' },
    sources: { ...saved.sources, adzuna: { ...saved.sources.adzuna, appKey: dbm.MASK, country: 'gb' } },
  });
  saved = dbm.getSettings();
  assert.equal(saved.ai.apiKey, 'sk-secret-123');
  assert.equal(saved.ai.model, 'gpt-4o');
  assert.equal(saved.sources.adzuna.appKey, 'adzuna-secret');
  assert.equal(saved.sources.adzuna.country, 'gb');

  // A new key replaces the old one.
  dbm.saveSettings({ ...saved, ai: { ...saved.ai, apiKey: 'sk-new' }, onboardingComplete: true });
  saved = dbm.getSettings();
  assert.equal(saved.ai.apiKey, 'sk-new');
  assert.equal(saved.onboardingComplete, true);
});

test('jobs upsert, dedupe and status filters', () => {
  const run = dbm.createRun('manual', 'test run');
  assert.equal(run.status, 'running');
  const score = {
    score: 88,
    scoreSource: 'local' as const,
    matchedSkills: ['React'],
    missingSkills: [],
    reasons: ['good fit'],
    gaps: [],
    recommendation: 'strong' as const,
    excludedReason: null,
  };
  const base = {
    fingerprint: 'greenhouse:1',
    source: 'greenhouse',
    externalId: '1',
    url: 'https://job-boards.greenhouse.io/acme/jobs/1',
    applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/1',
    ats: 'greenhouse',
    title: 'Senior Frontend Engineer',
    company: 'Acme',
    location: 'Remote',
    workplace: 'remote',
    employmentType: 'Full-time',
    salary: '',
    description: 'React role',
    tags: ['React'],
    postedAt: new Date().toISOString(),
  };
  const first = dbm.upsertJob(base, score, run.id);
  assert.equal(first.fresh, true);
  assert.equal(first.job.score, 88);
  assert.equal(first.job.status, 'new');

  const again = dbm.upsertJob({ ...base, title: 'Senior Frontend Engineer (Updated)' }, score, run.id);
  assert.equal(again.fresh, false);
  assert.equal(again.job.id, first.job.id);
  assert.equal(again.job.title, 'Senior Frontend Engineer (Updated)');

  const second = dbm.upsertJob(
    { ...base, fingerprint: 'ashby:2', source: 'ashby', externalId: '2', ats: 'ashby', title: 'Product Engineer', company: 'Linear' },
    { ...score, score: 70, recommendation: 'good' },
    run.id,
  );
  const excluded = dbm.upsertJob(
    { ...base, fingerprint: 'lever:3', source: 'lever', externalId: '3', ats: 'lever', title: 'Warehouse Manager', company: 'BoxCo' },
    { ...score, score: 0, recommendation: 'skip', excludedReason: 'Title does not match.' },
    run.id,
  );
  assert.equal(excluded.job.status, 'skipped');

  assert.equal(dbm.listJobs({ status: 'all', limit: 50 }).total, 3);
  const visible = dbm.listJobs({ status: 'all', limit: 50 }).jobs.filter((j) => j.status !== 'skipped');
  assert.equal(visible.length, 2);

  assert.equal(dbm.listJobs({ status: 'new', minScore: 80 }).total, 1);
  assert.equal(dbm.listJobs({ status: 'new', search: 'linear' }).total, 1);
  assert.equal(dbm.listJobs({ recommendation: 'good' }).total, 1);
  assert.equal(dbm.listJobs({ ats: 'manual' }).total, 0);
  assert.equal(dbm.listJobs({ ats: 'ashby' }).total, 1);

  const top = dbm.listJobs({ status: 'new', sort: 'score' }).jobs[0];
  assert.equal(top.company, 'Acme');

  dbm.finishRun(run.id, 'completed', { ...EMPTY_RUN_STATS, fetched: 3 }, 'Done');
  assert.equal(dbm.getRun(run.id)?.status, 'completed');
  assert.equal(dbm.getLastFinishedRun()?.id, run.id);

  // Applications
  const app = dbm.createApplication({
    jobId: second.job.id,
    status: 'needs_review',
    holdReason: 'unknown_questions',
    mode: 'approved',
    coverLetter: 'Hello',
    runId: run.id,
  });
  dbm.updateApplication(app.id, { pendingQuestions: ['Why us?'], answersUsed: [{ question: 'Why us?', answer: 'Because.' }] });
  const loaded = dbm.getApplicationByJob(second.job.id);
  assert.equal(loaded?.status, 'needs_review');
  assert.deepEqual(loaded?.pendingQuestions, ['Why us?']);
  assert.equal(loaded?.job?.company, 'Linear');
  assert.equal(dbm.listApplications({ status: 'needs_review' }).length, 1);
  assert.equal(dbm.listApplications({ stage: 'pending' }).length, 1);
  assert.equal(dbm.listApplications({ search: 'acme' }).length, 0);

  dbm.updateApplication(app.id, {
    status: 'submitted',
    stage: 'applied',
    submittedAt: new Date().toISOString(),
    pendingQuestions: [],
  });
  assert.equal(dbm.listApplications({ stage: 'applied' }).length, 1);
  assert.equal(dbm.getApplication(app.id)?.pendingQuestions.length, 0);
});

test('answer bank add, update, dedupe and delete', () => {
  const a = dbm.addAnswer('Notice period?', '2 weeks');
  assert.equal(a.answer, '2 weeks');
  const again = dbm.addAnswer('notice period?', '1 month');
  assert.equal(again.id, a.id);
  assert.equal(again.answer, '1 month');
  const updated = dbm.updateAnswer(a.id, 'Notice period?', 'Immediately');
  assert.equal(updated?.answer, 'Immediately');
  assert.equal(dbm.listAnswers().length, 1);
  dbm.deleteAnswer(a.id);
  assert.equal(dbm.listAnswers().length, 0);
});

test('runs, logs and stale/application recovery on restart', () => {
  const logs = dbm.listRunLogs(null, 50);
  assert.ok(logs.length >= 0);
  const run = dbm.createRun('scheduled', 'starting');
  dbm.addLog(run.id, 'info', 'hello');
  dbm.addLog(run.id, 'warn', 'careful');
  const forRun = dbm.listRunLogs(run.id);
  assert.equal(forRun.length, 2);
  assert.equal(forRun[0].message, 'hello');
  assert.equal(forRun[0].runId, run.id);
  assert.equal(forRun[1].level, 'warn');

  // Simulate a crash mid-run and mid-submit.
  const stale = dbm.failStaleRuns();
  assert.ok(stale >= 1);
  assert.equal(dbm.getRun(run.id)?.status, 'failed');
  assert.match(dbm.getRun(run.id)?.error ?? '', /stopped/i);

  const job = dbm.listJobs({ status: 'new' }).jobs[0];
  const app = dbm.createApplication({ jobId: job.id, status: 'in_progress' });
  dbm.setJobStatus(job.id, 'applying');
  const stuck = dbm.resetStuckApplications();
  assert.equal(stuck, 1);
  const after = dbm.getApplication(app.id);
  assert.equal(after?.status, 'needs_review');
  assert.equal(after?.holdReason, 'interrupted');
  assert.equal(dbm.getJob(job.id)?.status, 'needs_review');
});

test('defaults stay in one place', () => {
  assert.equal(DEFAULT_SETTINGS.automation.applyMode, 'review');
  assert.equal(DEFAULT_SETTINGS.profile.consentToTerms, false);
  assert.equal(DEFAULT_SETTINGS.preferences.minScore, 62);
});
