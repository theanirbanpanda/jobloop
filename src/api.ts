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
  dashboard: () => request<DashboardData>('/dashboard'),
  settings: () => request<PublicSettings>('/settings'),
  saveSettings: (s: Settings) => request<PublicSettings>('/settings', { method: 'PUT', body: s }),

  resumes: () => request<{ resumes: ResumeRecord[] }>('/resumes'),
  uploadResume: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ resume: ResumeRecord; settings: PublicSettings; resumes: ResumeRecord[] }>('/resume', {
      method: 'POST',
      form: fd,
    });
  },
  activateResume: (id: number) =>
    request<{ resume: ResumeRecord; resumes: ResumeRecord[] }>(`/resumes/${id}/activate`, { method: 'POST' }),
  deleteResume: (id: number) => request<{ ok: boolean; resumes: ResumeRecord[] }>(`/resumes/${id}`, { method: 'DELETE' }),

  jobs: (params: JobQueryParams) => request<{ jobs: JobRecord[]; total: number }>(`/jobs${qs({ ...params })}`),
  job: (id: number) => request<{ job: JobRecord; application: ApplicationRecord | null }>(`/jobs/${id}`),
  applyJob: (id: number) => request<{ application: ApplicationRecord; job: JobRecord }>(`/jobs/${id}/apply`, { method: 'POST' }),
  skipJob: (id: number) => request<{ job: JobRecord }>(`/jobs/${id}/skip`, { method: 'POST' }),
  restoreJob: (id: number) => request<{ job: JobRecord }>(`/jobs/${id}/restore`, { method: 'POST' }),
  markApplied: (id: number, stage: ApplicationStage = 'applied') =>
    request<{ application: ApplicationRecord; job: JobRecord }>(`/jobs/${id}/mark-applied`, { method: 'POST', body: { stage } }),

  applications: (params: { status?: string; stage?: string; search?: string } = {}) =>
    request<{ applications: ApplicationRecord[] }>(`/applications${qs({ ...params })}`),
  application: (id: number) => request<{ application: ApplicationRecord }>(`/applications/${id}`),
  approveApplication: (id: number) =>
    request<{ application: ApplicationRecord }>(`/applications/${id}/approve`, { method: 'POST' }),
  retryApplication: (id: number) =>
    request<{ application: ApplicationRecord }>(`/applications/${id}/retry`, { method: 'POST' }),
  saveAnswers: (id: number, answers: { question: string; answer: string }[]) =>
    request<{ application: ApplicationRecord }>(`/applications/${id}/answers`, { method: 'POST', body: { answers } }),
  setStage: (id: number, stage: ApplicationStage) =>
    request<{ application: ApplicationRecord }>(`/applications/${id}/stage`, { method: 'PATCH', body: { stage } }),

  runs: () => request<{ runs: RunRecord[]; active: boolean; currentRun: RunRecord | null }>('/runs'),
  run: (id: number) => request<{ run: RunRecord; logs: RunLog[] }>(`/runs/${id}`),
  startRun: () => request<{ run: RunRecord | null; active: boolean }>('/run', { method: 'POST' }),

  answers: () => request<{ answers: AnswerRule[] }>('/answers'),
  addAnswer: (question: string, answer: string) =>
    request<{ answer: AnswerRule; answers: AnswerRule[] }>('/answers', { method: 'POST', body: { question, answer } }),
  updateAnswer: (id: number, question: string, answer: string) =>
    request<{ answer: AnswerRule; answers: AnswerRule[] }>(`/answers/${id}`, { method: 'PUT', body: { question, answer } }),
  deleteAnswer: (id: number) => request<{ answers: AnswerRule[] }>(`/answers/${id}`, { method: 'DELETE' }),

  testAi: () => request<{ ok: boolean; message: string }>('/ai/test', { method: 'POST' }),
};
