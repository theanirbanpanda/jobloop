import type {
  AnswerRule,
  ApplicationRecord,
  ApplicationStage,
  DashboardData,
  JobRecord,
  PublicSettings,
  ResumeRecord,
  RunLog,
  RunRecord,
  Settings,
} from '../shared/types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/**
 * Hosted showcase mode: the UI is static on GitHub Pages and reads JSON snapshots from ./data.
 * Local mode talks to the Express API as before.
 */
export const STATIC_MODE = import.meta.env.VITE_STATIC === '1';

const BASE_URL = import.meta.env.BASE_URL || '/';
const DATA_BASE = `${BASE_URL.replace(/\/?$/, '/')}data/`;
const GITHUB_REPO = (import.meta.env.VITE_GITHUB_REPO as string | undefined) || '';
function issueUrl(title: string, labels: string, body: string): string {
  if (!GITHUB_REPO) return '';
  return `https://github.com/${GITHUB_REPO}/issues/new?title=${encodeURIComponent(title)}&labels=${encodeURIComponent(labels)}&body=${encodeURIComponent(body)}`;
}

export const showcase = {
  readOnly: STATIC_MODE,
  dataBase: DATA_BASE,
  canControl: Boolean(GITHUB_REPO),
  repoUrl: GITHUB_REPO ? `https://github.com/${GITHUB_REPO}` : '',
  runUrl: issueUrl(
    'Run JobLoop search',
    'run-agent',
    'Click "Create new issue" below. JobLoop will search, score and update the site in about 5 minutes.',
  ),
  pauseUrl: issueUrl(
    'Pause JobLoop agent',
    'pause-agent',
    'Click "Create new issue" below to pause the automatic searches. The Search jobs now button still works.',
  ),
  resumeUrl: issueUrl(
    'Resume JobLoop agent',
    'resume-agent',
    'Click "Create new issue" below to turn the automatic searches back on.',
  ),
  preferencesUrl: (payload: unknown): string =>
    issueUrl(
      'Update JobLoop preferences',
      'update-preferences',
      `Save these JobLoop preferences.\n\n<!-- jobloop:preferences -->\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\n\nClick "Create new issue" below. JobLoop applies the change and updates the site in about 2 minutes.`,
    ),
  resumeUploadUrl: issueUrl(
    'Upload JobLoop resume',
    'upload-resume',
    'Drag your resume file (PDF, DOCX or TXT) into this box, then click "Create new issue".\nDo not remove the marker below.\n\n<!-- jobloop:resume -->\n',
  ),
  jobUrlIssue: (url: string): string =>
    issueUrl(
      'Add a job link to JobLoop',
      'add-job',
      `Add this job to JobLoop:\n\n${url}\n\n<!-- jobloop:job-url -->\n\nClick "Create new issue" below. JobLoop fetches the posting, scores it and updates the site.`,
    ),
};

async function request<T>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const init: RequestInit = { method: opts.method ?? 'GET' };
  if (opts.form) {
    init.body = opts.form;
  } else if (opts.body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError('Cannot reach the JobLoop server. Is it still running?', 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error || `Request failed with status ${res.status}.`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

function qs(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/* ------------------------------ static showcase ----------------------------- */

interface JobsFile {
  jobs: JobRecord[];
  total: number;
}
interface AppsFile {
  applications: ApplicationRecord[];
}
interface RunsFile {
  runs: RunRecord[];
  active: boolean;
  currentRun: RunRecord | null;
}
interface RunLogsFile {
  byRun: Record<string, RunLog[]>;
}
interface ResumesFile {
  resumes: ResumeRecord[];
}
interface AnswersFile {
  answers: AnswerRule[];
}

const staticCache = new Map<string, { at: number; data: unknown }>();

/** Fetch a snapshot file with a timestamp so the browser and CDN do not serve an old copy. */
async function staticJson<T>(file: string): Promise<T> {
  const hit = staticCache.get(file);
  if (hit && Date.now() - hit.at < 1200) return hit.data as T;
  let res: Response;
  try {
    res = await fetch(`${DATA_BASE}${file}?t=${Date.now()}`, { cache: 'no-store' });
  } catch {
    throw new ApiError('Cannot load the live snapshot. Check your internet connection.', 0);
  }
  if (!res.ok) throw new ApiError('The live snapshot is not ready yet. Try again in a moment.', res.status);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new ApiError('The live snapshot could not be read.', 500);
  }
  staticCache.set(file, { at: Date.now(), data });
  return data as T;
}

function readOnly<T>(): Promise<T> {
  return Promise.reject(
    new ApiError('This hosted page is a read-only showcase. Run JobLoop on your computer to change data.', 403),
  );
}

function timeOf(job: JobRecord): number {
  const raw = job.postedAt || job.discoveredAt;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : 0;
}

async function staticJobs(params: JobQueryParams): Promise<{ jobs: JobRecord[]; total: number }> {
  const { jobs: all } = await staticJson<JobsFile>('jobs.json');
  let list = all.slice();
  if (params.status && params.status !== 'all') {
    const set = new Set(
      params.status
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    list = list.filter((j) => set.has(j.status));
  } else if (params.status !== 'all') {
    list = list.filter((j) => j.status !== 'skipped');
  }
  if (typeof params.minScore === 'number') list = list.filter((j) => j.score >= params.minScore!);
  if (params.recommendation) list = list.filter((j) => j.recommendation === params.recommendation);
  if (params.ats) {
    list =
      params.ats === 'manual'
        ? list.filter((j) => j.ats === 'external')
        : list.filter((j) => j.ats === params.ats);
  }
  const term = params.search?.trim().toLowerCase();
  if (term) {
    list = list.filter(
      (j) =>
        j.title.toLowerCase().includes(term) ||
        j.company.toLowerCase().includes(term) ||
        j.location.toLowerCase().includes(term),
    );
  }
  const sort = params.sort ?? 'score';
  list.sort((a, b) => {
    if (sort === 'date') return timeOf(b) - timeOf(a);
    if (sort === 'company') return a.company.toLowerCase().localeCompare(b.company.toLowerCase()) || b.score - a.score;
    return b.score - a.score || timeOf(b) - timeOf(a);
  });
  const total = list.length;
  const limit = Math.min(Math.max(params.limit ?? 100, 1), 500);
  const offset = Math.max(params.offset ?? 0, 0);
  return { jobs: list.slice(offset, offset + limit), total };
}

async function staticApplications(params: {
  status?: string;
  stage?: string;
  search?: string;
}): Promise<{ applications: ApplicationRecord[] }> {
  const { applications } = await staticJson<AppsFile>('applications.json');
  let list = applications.slice();
  if (params.status && params.status !== 'all') {
    const set = new Set(params.status.split(',').map((s) => s.trim()));
    list = list.filter((a) => set.has(a.status));
  }
  if (params.stage && params.stage !== 'all') list = list.filter((a) => a.stage === params.stage);
  const term = params.search?.trim().toLowerCase();
  if (term) {
    list = list.filter((a) => {
      const j = a.job;
      if (!j) return false;
      return (
        j.title.toLowerCase().includes(term) ||
        j.company.toLowerCase().includes(term) ||
        j.location.toLowerCase().includes(term)
      );
    });
  }
  return { applications: list };
}

/* ----------------------------------- api ----------------------------------- */

export interface JobQueryParams {
  status?: string;
  search?: string;
  sort?: string;
  recommendation?: string;
  ats?: string;
  limit?: number;
  offset?: number;
  minScore?: number;
}

export const api = {
  dashboard: () => (STATIC_MODE ? staticJson<DashboardData>('dashboard.json') : request<DashboardData>('/dashboard')),
  settings: () => (STATIC_MODE ? readOnly<PublicSettings>() : request<PublicSettings>('/settings')),
  saveSettings: (s: Settings) =>
    STATIC_MODE ? readOnly<PublicSettings>() : request<PublicSettings>('/settings', { method: 'PUT', body: s }),

  resumes: () => (STATIC_MODE ? staticJson<ResumesFile>('resumes.json') : request<{ resumes: ResumeRecord[] }>('/resumes')),
  uploadResume: (file: File) => {
    if (STATIC_MODE) return readOnly<{ resume: ResumeRecord; settings: PublicSettings; resumes: ResumeRecord[] }>();
    const fd = new FormData();
    fd.append('file', file);
    return request<{ resume: ResumeRecord; settings: PublicSettings; resumes: ResumeRecord[] }>('/resume', {
      method: 'POST',
      form: fd,
    });
  },
  activateResume: (id: number) =>
    STATIC_MODE
      ? readOnly<{ resume: ResumeRecord; resumes: ResumeRecord[] }>()
      : request<{ resume: ResumeRecord; resumes: ResumeRecord[] }>(`/resumes/${id}/activate`, { method: 'POST' }),
  deleteResume: (id: number) =>
    STATIC_MODE
      ? readOnly<{ ok: boolean; resumes: ResumeRecord[] }>()
      : request<{ ok: boolean; resumes: ResumeRecord[] }>(`/resumes/${id}`, { method: 'DELETE' }),

  jobs: (params: JobQueryParams) =>
    STATIC_MODE ? staticJobs(params) : request<{ jobs: JobRecord[]; total: number }>(`/jobs${qs({ ...params })}`),
  job: async (id: number): Promise<{ job: JobRecord; application: ApplicationRecord | null }> => {
    if (!STATIC_MODE) return request<{ job: JobRecord; application: ApplicationRecord | null }>(`/jobs/${id}`);
    const [jobsFile, appsFile] = await Promise.all([staticJson<JobsFile>('jobs.json'), staticJson<AppsFile>('applications.json')]);
    const job = jobsFile.jobs.find((j) => j.id === id);
    if (!job) throw new ApiError('Job not found.', 404);
    return { job, application: appsFile.applications.find((a) => a.jobId === id) ?? null };
  },
  applyJob: (id: number) =>
    STATIC_MODE ? readOnly<{ application: ApplicationRecord; job: JobRecord }>() : request<{ application: ApplicationRecord; job: JobRecord }>(`/jobs/${id}/apply`, { method: 'POST' }),
  skipJob: (id: number) =>
    STATIC_MODE ? readOnly<{ job: JobRecord }>() : request<{ job: JobRecord }>(`/jobs/${id}/skip`, { method: 'POST' }),
  restoreJob: (id: number) =>
    STATIC_MODE ? readOnly<{ job: JobRecord }>() : request<{ job: JobRecord }>(`/jobs/${id}/restore`, { method: 'POST' }),
  markApplied: (id: number, stage: ApplicationStage = 'applied') =>
    STATIC_MODE
      ? readOnly<{ application: ApplicationRecord; job: JobRecord }>()
      : request<{ application: ApplicationRecord; job: JobRecord }>(`/jobs/${id}/mark-applied`, { method: 'POST', body: { stage } }),

  applications: (params: { status?: string; stage?: string; search?: string } = {}) =>
    STATIC_MODE
      ? staticApplications(params)
      : request<{ applications: ApplicationRecord[] }>(`/applications${qs({ ...params })}`),
  application: async (id: number): Promise<{ application: ApplicationRecord }> => {
    if (!STATIC_MODE) return request<{ application: ApplicationRecord }>(`/applications/${id}`);
    const { applications } = await staticJson<AppsFile>('applications.json');
    const application = applications.find((a) => a.id === id);
    if (!application) throw new ApiError('Application not found.', 404);
    return { application };
  },
  approveApplication: (id: number) =>
    STATIC_MODE
      ? readOnly<{ application: ApplicationRecord }>()
      : request<{ application: ApplicationRecord }>(`/applications/${id}/approve`, { method: 'POST' }),
  retryApplication: (id: number) =>
    STATIC_MODE
      ? readOnly<{ application: ApplicationRecord }>()
      : request<{ application: ApplicationRecord }>(`/applications/${id}/retry`, { method: 'POST' }),
  saveAnswers: (id: number, answers: { question: string; answer: string }[]) =>
    STATIC_MODE
      ? readOnly<{ application: ApplicationRecord }>()
      : request<{ application: ApplicationRecord }>(`/applications/${id}/answers`, { method: 'POST', body: { answers } }),
  setStage: (id: number, stage: ApplicationStage) =>
    STATIC_MODE
      ? readOnly<{ application: ApplicationRecord }>()
      : request<{ application: ApplicationRecord }>(`/applications/${id}/stage`, { method: 'PATCH', body: { stage } }),

  runs: () => (STATIC_MODE ? staticJson<RunsFile>('runs.json') : request<{ runs: RunRecord[]; active: boolean; currentRun: RunRecord | null }>('/runs')),
  run: async (id: number): Promise<{ run: RunRecord; logs: RunLog[] }> => {
    if (!STATIC_MODE) return request<{ run: RunRecord; logs: RunLog[] }>(`/runs/${id}`);
    const [runsFile, logsFile] = await Promise.all([staticJson<RunsFile>('runs.json'), staticJson<RunLogsFile>('run-logs.json')]);
    const run = runsFile.runs.find((r) => r.id === id);
    if (!run) throw new ApiError('Run not found.', 404);
    return { run, logs: logsFile.byRun[String(id)] ?? [] };
  },
  startRun: () =>
    STATIC_MODE ? readOnly<{ run: RunRecord | null; active: boolean }>() : request<{ run: RunRecord | null; active: boolean }>('/run', { method: 'POST' }),

  answers: () => (STATIC_MODE ? staticJson<AnswersFile>('answers.json') : request<{ answers: AnswerRule[] }>('/answers')),
  addAnswer: (question: string, answer: string) =>
    STATIC_MODE
      ? readOnly<{ answer: AnswerRule; answers: AnswerRule[] }>()
      : request<{ answer: AnswerRule; answers: AnswerRule[] }>('/answers', { method: 'POST', body: { question, answer } }),
  updateAnswer: (id: number, question: string, answer: string) =>
    STATIC_MODE
      ? readOnly<{ answer: AnswerRule; answers: AnswerRule[] }>()
      : request<{ answer: AnswerRule; answers: AnswerRule[] }>(`/answers/${id}`, { method: 'PUT', body: { question, answer } }),
  deleteAnswer: (id: number) =>
    STATIC_MODE ? readOnly<{ answers: AnswerRule[] }>() : request<{ answers: AnswerRule[] }>(`/answers/${id}`, { method: 'DELETE' }),

  testAi: () => (STATIC_MODE ? readOnly<{ ok: boolean; message: string }>() : request<{ ok: boolean; message: string }>('/ai/test', { method: 'POST' })),
};
