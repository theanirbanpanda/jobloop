import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  DATA_DIR,
  MASK,
  RESUME_DIR,
  SCREENSHOT_DIR,
  activateResume,
  addAnswer,
  addResume,
  db,
  deleteAnswer,
  getActiveResume,
  getActiveRun,
  getApplication,
  getJob,
  getLastFinishedRun,
  getResume,
  getRun,
  getSettings,
  listAnswers,
  listApplications,
  listJobs,
  listResumes,
  listRunLogs,
  listRuns,
  saveSettings,
  updateAnswer,
} from './db.js';
import { testAiConnection } from './ai.js';
import { buildDashboard, publicSettings } from './dashboard.js';
import {
  PipelineBusyError,
  UserError,
  approvePendingApplication,
  countSubmittedToday,
  isRunActive,
  markJobAppliedManually,
  queueJobForApproval,
  restoreJob,
  retryApplication,
  runAgent,
  saveAnswersAndRetry,
  skipJob,
  updateApplicationStage,
  updateApplicationStage as setStage,
} from './pipeline.js';
import { extractResumeText, inferContact, inferYearsExperience } from './resume.js';
import { cleanString, normalizeIncoming, validateSettings } from './settings.js';
import { getNextRunAt, rescheduleScheduler, startScheduler } from './scheduler.js';
import { extractSkills } from './skills.js';
import { escapeCsv, startOfWeekIso } from './util.js';
import type {
  ApplicationRecord,
  ApplicationStage,
  DashboardData,
  PublicSettings,
  ResumeRecord,
  RunRecord,
  Settings,
} from '../shared/types.js';
import {
  ATS_LABELS,
  APPLICATION_STATUS_LABELS,
  RECOMMENDATION_LABELS,
  SOURCE_LABELS,
  STAGE_LABELS,
} from '../shared/format.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB_DIST = path.join(ROOT, 'dist', 'web');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

/* --------------------------------- helpers --------------------------------- */

function runSummaryPayload(run: RunRecord) {
  return { run, logs: listRunLogs(run.id, 300) };
}

/* ----------------------------------- app ----------------------------------- */

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
});

const api = express.Router();

api.get('/health', (_req, res) => {
  res.json({ ok: true, name: 'jobloop', dataDir: DATA_DIR, time: new Date().toISOString() });
});

api.get('/dashboard', (_req, res) => {
  res.json(buildDashboard(getNextRunAt()));
});

/* --------------------------------- settings -------------------------------- */

api.get('/settings', (_req, res) => {
  res.json(publicSettings(getSettings()));
});

api.put('/settings', (req, res) => {
  const current = getSettings();
  const next = normalizeIncoming(req.body, current);
  const problem = validateSettings(next);
  if (problem) throw new UserError(problem);
  const saved = saveSettings(next);
  rescheduleScheduler();
  res.json(publicSettings(saved));
});

/* --------------------------------- resumes --------------------------------- */

api.get('/resumes', (_req, res) => {
  res.json({ resumes: listResumes() });
});

api.post('/resume', upload.single('file'), async (req, res) => {
  const file = req.file;
  if (!file) throw new UserError('Choose a resume file to upload.');
  const originalName = path.basename(file.originalname || 'resume');
  const ext = path.extname(originalName).toLowerCase();
  if (!['.pdf', '.docx', '.txt', '.md'].includes(ext)) {
    throw new UserError('Unsupported file type. Upload a PDF, DOCX or TXT resume.');
  }
  let text: string;
  try {
    text = await extractResumeText(file.buffer, originalName, file.mimetype || '');
  } catch (err) {
    throw new UserError(err instanceof Error ? err.message : 'Could not read this resume.');
  }
  const skills = extractSkills(text);
  const filename = `resume-${Date.now()}${ext}`;
  fs.mkdirSync(RESUME_DIR, { recursive: true });
  fs.writeFileSync(path.join(RESUME_DIR, filename), file.buffer);
  const resume = addResume({
    filename,
    originalName,
    mime: file.mimetype || 'application/octet-stream',
    size: file.size,
    text,
    skills,
  });
  if (!resume) throw new Error('Could not save resume.');

  const contact = inferContact(text);
  const settings = getSettings();
  let changed = false;
  if (!settings.profile.email && contact.email) {
    settings.profile.email = contact.email;
    changed = true;
  }
  if (!settings.profile.phone && contact.phone) {
    settings.profile.phone = contact.phone;
    changed = true;
  }
  // Fill total experience from the resume text when the user has not entered it yet.
  if (!settings.profile.yearsExperience.trim()) {
    const inferred = inferYearsExperience(text);
    if (inferred) {
      settings.profile.yearsExperience = inferred;
      changed = true;
    }
  }
  const saved = changed ? saveSettings(settings) : settings;
  res.json({ resume: publicSettingsResume(resume), settings: publicSettings(saved), resumes: listResumes() });
});

function publicSettingsResume(resume: ResumeRecord): ResumeRecord {
  return resume;
}

api.post('/resumes/:id/activate', (req, res) => {
  const id = Number(req.params.id);
  const resume = Number.isFinite(id) ? activateResume(id) : null;
  if (!resume) throw new UserError('Resume not found.');
  res.json({ resume, resumes: listResumes() });
});

api.delete('/resumes/:id', (req, res) => {
  const id = Number(req.params.id);
  const resume = Number.isFinite(id) ? getResume(id) : null;
  if (!resume) throw new UserError('Resume not found.');
  if (resume.active) throw new UserError('You cannot delete the active resume. Upload another one first.');
  db.prepare('DELETE FROM resumes WHERE id = ?').run(id);
  try {
    fs.rmSync(path.join(RESUME_DIR, resume.filename), { force: true });
  } catch {
    // file already gone
  }
  res.json({ ok: true, resumes: listResumes() });
});

/* ----------------------------------- jobs ---------------------------------- */

api.get('/jobs', (req, res) => {
  const q = req.query;
  const n = (v: unknown) => {
    if (typeof v !== 'string' || v.trim() === '') return undefined;
    const num = Number(v);
    return Number.isFinite(num) ? num : undefined;
  };
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const result = listJobs({
    status: str(q.status) ?? 'all',
    search: str(q.search),
    minScore: n(q.minScore),
    maxScore: n(q.maxScore),
    sort: (str(q.sort) as 'score' | 'date' | 'company' | undefined) ?? 'score',
    limit: n(q.limit) ?? 100,
    offset: n(q.offset) ?? 0,
    recommendation: str(q.recommendation),
    ats: str(q.ats),
  });
  res.json(result);
});

api.get('/jobs/:id', (req, res) => {
  const id = Number(req.params.id);
  const job = Number.isFinite(id) ? getJob(id) : null;
  if (!job) throw new UserError('Job not found.');
  const application = listApplications({ limit: 1000 }).find((a) => a.jobId === job.id) ?? null;
  res.json({ job, application });
});

api.post('/jobs/:id/apply', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Job not found.');
  const application = await queueJobForApproval(id);
  res.status(202).json({ application, job: getJob(id) });
});

api.post('/jobs/:id/skip', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Job not found.');
  res.json({ job: skipJob(id) });
});

api.post('/jobs/:id/restore', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Job not found.');
  res.json({ job: restoreJob(id) });
});

api.post('/jobs/:id/mark-applied', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Job not found.');
  const stage = (req.body?.stage as ApplicationStage | undefined) ?? 'applied';
  const allowed: ApplicationStage[] = ['pending', 'applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn'];
  if (!allowed.includes(stage)) throw new UserError('Unknown stage.');
  res.json({ application: markJobAppliedManually(id, stage), job: getJob(id) });
});

api.get('/jobs/:id/screenshot', (req, res) => {
  const id = Number(req.params.id);
  const appRow = listApplications({ limit: 1000 }).find((a) => a.jobId === id);
  const file = appRow?.screenshotFile || '';
  if (!appRow || !file) throw new UserError('No screenshot for this job.');
  const full = path.join(SCREENSHOT_DIR, path.basename(file));
  if (!fs.existsSync(full)) throw new UserError('Screenshot file is missing.');
  // dotfiles: 'allow' is needed because the data folder can sit inside a dot-directory such as ~/.config.
  res.sendFile(path.basename(file), { root: SCREENSHOT_DIR, dotfiles: 'allow' });
});

/* ------------------------------- applications ------------------------------ */

api.get('/applications', (req, res) => {
  const q = req.query;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  res.json({
    applications: listApplications({
      status: str(q.status),
      stage: str(q.stage),
      search: str(q.search),
      limit: Number(str(q.limit)) || 500,
    }),
  });
});

api.get('/applications/:id', (req, res) => {
  const id = Number(req.params.id);
  const application = Number.isFinite(id) ? getApplication(id) : null;
  if (!application) throw new UserError('Application not found.');
  res.json({ application });
});

api.post('/applications/:id/approve', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Application not found.');
  res.status(202).json({ application: approvePendingApplication(id) });
});

api.post('/applications/:id/retry', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Application not found.');
  res.status(202).json({ application: retryApplication(id) });
});

api.post('/applications/:id/answers', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Application not found.');
  const body = req.body as { answers?: { question?: unknown; answer?: unknown }[] } | undefined;
  const answers = Array.isArray(body?.answers)
    ? body!.answers.map((a) => ({ question: String(a?.question ?? ''), answer: String(a?.answer ?? '') }))
    : [];
  const application = await saveAnswersAndRetry(id, answers);
  res.status(202).json({ application });
});

api.patch('/applications/:id/stage', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Application not found.');
  const allowed: ApplicationStage[] = ['pending', 'applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn'];
  const stage = req.body?.stage as ApplicationStage;
  if (!allowed.includes(stage)) throw new UserError('Unknown stage.');
  res.json({ application: setStage(id, stage) });
});

api.get('/applications/:id/screenshot', (req, res) => {
  const id = Number(req.params.id);
  const application = Number.isFinite(id) ? getApplication(id) : null;
  if (!application) throw new UserError('Application not found.');
  const file = application.screenshotFile;
  if (!file) throw new UserError('No screenshot for this application.');
  const full = path.join(SCREENSHOT_DIR, path.basename(file));
  if (!fs.existsSync(full)) throw new UserError('Screenshot file is missing.');
  // dotfiles: 'allow' is needed because the data folder can sit inside a dot-directory such as ~/.config.
  res.sendFile(path.basename(file), { root: SCREENSHOT_DIR, dotfiles: 'allow' });
});

/* ----------------------------------- runs ---------------------------------- */

api.get('/runs', (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 200);
  res.json({ runs: listRuns(limit), active: isRunActive(), currentRun: getActiveRun() });
});

api.get('/runs/:id', (req, res) => {
  const id = Number(req.params.id);
  const run = Number.isFinite(id) ? getRun(id) : null;
  if (!run) throw new UserError('Run not found.');
  res.json(runSummaryPayload(run));
});

api.post('/run', (req, res) => {
  if (isRunActive()) throw new PipelineBusyError();
  void runAgent('manual').catch((err) => {
    console.error('Manual run crashed:', err);
  });
  const run = getActiveRun();
  res.status(202).json({ run, active: true });
});

/* --------------------------------- answers --------------------------------- */

api.get('/answers', (_req, res) => {
  res.json({ answers: listAnswers() });
});

api.post('/answers', (req, res) => {
  const question = cleanString(req.body?.question, 600);
  const answer = cleanString(req.body?.answer, 4000);
  if (!question || !answer) throw new UserError('Add both a question and an answer.');
  res.status(201).json({ answer: addAnswer(question, answer), answers: listAnswers() });
});

api.put('/answers/:id', (req, res) => {
  const id = Number(req.params.id);
  const question = cleanString(req.body?.question, 600);
  const answer = cleanString(req.body?.answer, 4000);
  if (!Number.isFinite(id)) throw new UserError('Answer not found.');
  if (!question || !answer) throw new UserError('Add both a question and an answer.');
  const updated = updateAnswer(id, question, answer);
  if (!updated) throw new UserError('Answer not found.');
  res.json({ answer: updated, answers: listAnswers() });
});

api.delete('/answers/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) throw new UserError('Answer not found.');
  deleteAnswer(id);
  res.json({ answers: listAnswers() });
});

/* ----------------------------------- ai ------------------------------------ */

api.post('/ai/test', async (_req, res) => {
  const result = await testAiConnection(getSettings());
  res.json(result);
});

/* ---------------------------------- export --------------------------------- */

api.get('/export.csv', (_req, res) => {
  const apps = listApplications({ status: 'all', limit: 1000 });
  const header = [
    'Company',
    'Role',
    'Location',
    'Workplace',
    'Source',
    'ATS',
    'Match score',
    'Application status',
    'Stage',
    'Hold reason',
    'Applied at',
    'Confirmation',
    'Confirmation URL',
    'Job URL',
    'Failure reason',
  ];
  const lines = [header.map(escapeCsv).join(',')];
  for (const a of apps) {
    const j = a.job;
    lines.push(
      [
        j?.company ?? '',
        j?.title ?? '',
        j?.location ?? '',
        j?.workplace ?? '',
        j ? (SOURCE_LABELS[j.source] ?? j.source) : '',
        j ? (ATS_LABELS[j.ats] ?? j.ats) : '',
        j?.score ?? '',
        APPLICATION_STATUS_LABELS[a.status] ?? a.status,
        STAGE_LABELS[a.stage] ?? a.stage,
        a.holdReason ?? '',
        a.submittedAt ?? '',
        a.confirmation,
        a.confirmationUrl,
        j?.url ?? '',
        a.failureReason,
      ]
        .map(escapeCsv)
        .join(','),
    );
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="jobloop-ledger-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`\uFEFF${lines.join('\r\n')}`);
});

/* --------------------------------- fallbacks -------------------------------- */

api.use((_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

app.use('/api', api);

if (fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
  app.use(express.static(WEB_DIST, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api')) return next();
    // dotfiles: 'allow' keeps the UI working when the project lives inside a dot-directory such as ~/.config.
    res.sendFile('index.html', { root: WEB_DIST, dotfiles: 'allow' });
  });
} else {
  app.get('/', (_req, res) => {
    res
      .type('text/plain')
      .send('JobLoop API is running. Start the UI with "npm run dev" or build it with "npm run build" and restart.');
  });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof UserError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof PipelineBusyError) {
    res.status(409).json({ error: err.message });
    return;
  }
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That file is larger than 8 MB. Upload a smaller resume.' : `Upload failed: ${err.message}`;
    res.status(400).json({ error: msg });
    return;
  }
  if (err instanceof SyntaxError && 'body' in (err as object)) {
    res.status(400).json({ error: 'Invalid JSON body.' });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  console.error('API error:', err);
  res.status(500).json({ error: `Something went wrong on the server: ${message}` });
});

/* --------------------------------- startup --------------------------------- */

const server = app.listen(PORT, HOST, () => {
  console.log(`JobLoop listening on http://${HOST}:${PORT} (data: ${DATA_DIR})`);
  startScheduler();
});

function shutdown(signal: string) {
  console.log(`\n${signal} received. Closing JobLoop…`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export { app, buildDashboard };
