import type { AiSettings, JobRecord, Profile, Settings } from '../shared/types.js';
import { extractJsonObject, truncate } from './util.js';

export interface EffectiveAi {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function effectiveAi(settings: Settings): EffectiveAi {
  const a: AiSettings = settings.ai;
  const envKey = process.env.LLM_API_KEY || '';
  const apiKey = a.apiKey || envKey;
  const baseUrl = (a.baseUrl || process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = a.model || process.env.LLM_MODEL || 'gpt-4o-mini';
  return { enabled: Boolean(apiKey) && a.enabled, baseUrl, apiKey, model };
}

async function chat(
  ai: EffectiveAi,
  system: string,
  user: string,
  opts: { maxTokens?: number; json?: boolean; timeoutMs?: number } = {},
): Promise<string> {
  const res = await fetch(`${ai.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ai.apiKey}`,
    },
    body: JSON.stringify({
      model: ai.model,
      temperature: 0.2,
      max_tokens: opts.maxTokens ?? 700,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 45000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`AI request failed: HTTP ${res.status}${body ? ` — ${body.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`);
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content?.trim() ?? '';
}

export interface AiMatchResult {
  score: number;
  summary: string;
  reason: string;
  gap: string;
}

export async function aiMatchJob(
  ai: EffectiveAi,
  job: { title: string; company: string; description: string },
  resumeText: string,
  profile: Profile,
  targetTitles: string[],
): Promise<AiMatchResult | null> {
  const system =
    'You are a strict, honest job-fit evaluator. Compare the candidate resume with the job. Use only facts in the resume. ' +
    'Do not inflate the score. Return ONLY valid JSON with keys: score (integer 0-100), summary (one short sentence), ' +
    'reason (max 20 words explaining the strongest fit), gap (max 20 words explaining the biggest gap, or empty string).';
  const user = [
    `Target roles: ${targetTitles.join(', ') || 'not specified'}`,
    `Candidate location: ${profile.location || 'not specified'} (India-based, authorised to work in India; no sponsorship needed); total experience: ${profile.yearsExperience || 'not specified'} years; relevant experience in target role: ${profile.relevantYears || 'not specified'} years`,,
    '',
    'RESUME:',
    truncate(resumeText, 6500),
    '',
    `JOB: ${job.title} at ${job.company}`,
    truncate(job.description, 5000),
  ].join('\n');
  try {
    const raw = await chat(ai, system, user, { maxTokens: 350 });
    const parsed = extractJsonObject(raw);
    if (!parsed) return null;
    const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score))));
    if (!Number.isFinite(score)) return null;
    return {
      score,
      summary: String(parsed.summary ?? '').slice(0, 240),
      reason: String(parsed.reason ?? '').slice(0, 200),
      gap: String(parsed.gap ?? '').slice(0, 200),
    };
  } catch (err) {
    console.warn('AI match failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function aiDraftAnswer(
  ai: EffectiveAi,
  question: string,
  job: { title: string; company: string; description: string },
  resumeText: string,
  profile: Profile,
): Promise<string | null> {
  const system =
    'You help a job candidate answer an application question. Write in first person, 1-3 sentences, under 65 words. ' +
    'Use ONLY facts from the resume and profile. Never invent employers, dates, degrees, numbers or legal facts. ' +
    'If the question asks for a legal declaration, demographic detail, disability, veteran status, salary history, or any fact not in the resume/profile, return {"answer":null}. ' +
    'Return ONLY JSON: {"answer":"..."} or {"answer":null}.';
  const user = [
    `Question: ${question}`,
    `Role: ${job.title} at ${job.company}`,
    `Job description excerpt: ${truncate(job.description, 1800)}`,
    '',
    'RESUME:',
    truncate(resumeText, 4500),
    '',
    `PROFILE: ${JSON.stringify({
      name: `${profile.firstName} ${profile.lastName}`.trim(),
      location: profile.location,
      yearsExperience: profile.yearsExperience,
      relevantYears: profile.relevantYears,
      workAuthorization: 'Yes, authorised to work in India',
      needsSponsorship: 'No',
      expectedSalary: profile.expectedSalary,
      noticePeriod: profile.noticePeriod,
      startDate: profile.startDate,
      relocation: profile.relocation,
    })}`,
  ].join('\n');
  try {
    const raw = await chat(ai, system, user, { maxTokens: 220 });
    const parsed = extractJsonObject(raw);
    if (!parsed) return null;
    const answer = typeof parsed.answer === 'string' ? parsed.answer.trim() : '';
    return answer.length > 1 ? answer : null;
  } catch (err) {
    console.warn('AI answer failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

export function localCoverLetter(job: Pick<JobRecord, 'title' | 'company' | 'matchedSkills'>, profile: Profile, matchedSkills: string[]): string {
  const name = `${profile.firstName} ${profile.lastName}`.trim() || 'Candidate';
  const skills = matchedSkills.slice(0, 4);
  const skillLine =
    skills.length >= 2
      ? `My background includes hands-on work with ${skills.slice(0, -1).join(', ')} and ${skills[skills.length - 1]}, which map directly to the needs of this role.`
      : skills.length === 1
        ? `My background includes hands-on work with ${skills[0]}, which maps directly to the needs of this role.`
        : 'My experience maps closely to the responsibilities described in the role.';
  const years = profile.yearsExperience.trim();
  const intro = years
    ? `With ${years} years of experience, I am applying for the ${job.title} role at ${job.company}.`
    : `I am applying for the ${job.title} role at ${job.company}.`;
  return [
    'Dear Hiring Manager,',
    '',
    intro,
    '',
    skillLine,
    '',
    `I would welcome the chance to discuss how my background can help the ${job.company} team. My resume has more detail on the work I have done.`,
    '',
    'Sincerely,',
    name,
    [profile.email, profile.phone, profile.linkedin].filter(Boolean).join(' · '),
  ]
    .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
    .join('\n')
    .trim();
}

export async function generateCoverLetter(
  settings: Settings,
  job: Pick<JobRecord, 'title' | 'company' | 'description' | 'matchedSkills'>,
  resumeText: string,
): Promise<{ text: string; source: 'ai' | 'local' }> {
  const ai = effectiveAi(settings);
  if (ai.enabled && settings.automation.aiTailor) {
    const system =
      'Write a concise, specific cover letter in the candidate voice. 130-170 words. Use only facts from the resume and job description. ' +
      'Do not invent achievements, numbers, employers, or personal connections to the company. Do not use placeholders. ' +
      'Return ONLY JSON: {"letter":"..."}. Include a greeting and sign-off.';
    const user = [
      `Role: ${job.title} at ${job.company}`,
      `Job description: ${truncate(job.description, 3200)}`,
      '',
      'RESUME:',
      truncate(resumeText, 5000),
      '',
      `Candidate: ${settings.profile.firstName} ${settings.profile.lastName}, ${settings.profile.email}, ${settings.profile.phone}`,
    ].join('\n');
    try {
      const raw = await chat(ai, system, user, { maxTokens: 500 });
      const parsed = extractJsonObject(raw);
      const letter = typeof parsed?.letter === 'string' ? parsed.letter.trim() : '';
      if (letter.length > 80) return { text: letter, source: 'ai' };
    } catch (err) {
      console.warn('AI cover letter failed, using local draft:', err instanceof Error ? err.message : err);
    }
  }
  return { text: localCoverLetter(job, settings.profile, job.matchedSkills ?? []), source: 'local' };
}

export async function testAiConnection(settings: Settings): Promise<{ ok: boolean; message: string }> {
  const ai = effectiveAi(settings);
  if (!ai.apiKey) return { ok: false, message: 'Add an API key first.' };
  try {
    const raw = await chat(
      ai,
      'Reply with JSON only: {"ok":true}',
      'Connection test. Reply with {"ok":true}.',
      { maxTokens: 30, timeoutMs: 25000 },
    );
    const parsed = extractJsonObject(raw);
    if (parsed?.ok) return { ok: true, message: `Connected to ${ai.model}.` };
    return { ok: true, message: `The provider replied (${truncate(raw, 80)}).` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Connection failed.' };
  }
}
