/**
 * Apply a preferences or resume update from a GitHub issue opened by the hosted site.
 * Labels: update-preferences (JSON payload in a fenced block) and upload-resume (attached file or pasted text).
 * Used by the hosted GitHub Actions workflow.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { RESUME_DIR, addLog, addResume, getActiveResume, getSettings, saveSettings, upsertJob } from '../server/db.js';
import { fetchJobByUrl } from '../server/connectors.js';
import { scoreJob } from '../server/matcher.js';
import { extractResumeText, inferYearsExperience } from '../server/resume.js';
import { normalizeIncoming } from '../server/settings.js';
import { extractSkills } from '../server/skills.js';
import { nowIso, truncate } from '../server/util.js';
import type { JobRecord } from '../shared/types.js';

const issueNumber = process.env.ISSUE_NUMBER || '';
const repo = process.env.GITHUB_REPOSITORY || '';
const label = process.env.ISSUE_LABEL || '';
const body = process.env.ISSUE_BODY || '';

function comment(message: string, close: boolean): void {
  if (!issueNumber || !repo || !process.env.GH_TOKEN) {
    console.log(`(issue comment skipped)\n${message}`);
    return;
  }
  try {
    execFileSync('gh', ['issue', 'comment', issueNumber, '--repo', repo, '--body', message], { stdio: 'inherit' });
    if (close) execFileSync('gh', ['issue', 'close', issueNumber, '--repo', repo], { stdio: 'inherit' });
  } catch (err) {
    console.error('Could not update the issue:', err instanceof Error ? err.message : String(err));
  }
}

function parsePreferences(text: string): unknown {
  const marked = text.match(/<!--\s*jobloop:preferences\s*-->\s*```(?:json)?\s*([\s\S]*?)```/);
  if (marked) return JSON.parse(marked[1]);
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return JSON.parse(fenced[1]);
  const brace = text.match(/\{[\s\S]*\}/);
  if (brace) return JSON.parse(brace[0]);
  throw new Error('The issue has no preferences data.');
}

function applyPreferences(): void {
  const payload = parsePreferences(body) as {
    profile?: Record<string, unknown>;
    preferences?: Record<string, unknown>;
    sources?: Record<string, unknown>;
  };
  const current = getSettings();
  const next = normalizeIncoming(payload, current);
  if (!next.preferences.titles.length) throw new Error('Add at least one target role.');
  saveSettings({ ...next, onboardingComplete: true });
  const prefs = next.preferences;
  comment(
    [
      'JobLoop preferences saved. The next search uses them.',
      '',
      `- Roles: ${prefs.titles.join(', ')}`,
      `- Cities: ${prefs.locations.length ? prefs.locations.join(', ') : 'All of India'}`,
      `- Work arrangement: ${prefs.remote}`,
      `- Minimum match score: ${prefs.minScore}%`,
      `- Drafts per run: ${prefs.maxPerRun}`,
      `- Max job age: ${prefs.maxAgeDays} days`,
      `- Most experience a role may ask: ${prefs.maxExperienceYears === null ? 'no limit' : `${prefs.maxExperienceYears} years`}`,
      `- Include internships: ${prefs.includeInternships ? 'yes' : 'no'}`,
      `- Minimum pay: ${prefs.minMonthlySalary > 0 ? `₹${prefs.minMonthlySalary.toLocaleString('en-IN')}/month` : 'no limit'}`,
      `- Hide roles with no pay listed: ${prefs.requireKnownSalary ? 'yes' : 'no'}`,
      `- Top matches shown: ${prefs.topMatches}`,
      `- Skipped companies: ${prefs.excludeCompanies.length ? prefs.excludeCompanies.join(', ') : 'none'}`,
      `- Skipped words: ${prefs.excludeKeywords.length ? prefs.excludeKeywords.join(', ') : 'none'}`,
      `- Company career pages: ${next.sources.careers.length}`,
      `- SmartRecruiters companies: ${next.sources.smartrecruiters.join(', ') || 'none'}`,
      `- Workday boards: ${next.sources.workday.length}`,
    ].join('\n'),
    true,
  );
  console.log('Preferences saved from issue.');
}

async function downloadAttachment(url: string, token: string): Promise<Buffer> {
  const follow = async (init: RequestInit): Promise<Response> => {
    let res = await fetch(url, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (loc) res = await fetch(loc);
    }
    return res;
  };
  let res = await follow({});
  if (!res.ok && token) res = await follow({ headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Could not download the attached file (status ${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

function detectType(buffer: Buffer): { ext: '.pdf' | '.docx' | '.txt'; mime: string } {
  if (buffer.subarray(0, 4).toString('latin1') === '%PDF') return { ext: '.pdf', mime: 'application/pdf' };
  if (buffer.subarray(0, 2).toString('latin1') === 'PK') {
    return { ext: '.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  }
  return { ext: '.txt', mime: 'text/plain' };
}

async function applyResume(): Promise<void> {
  const linkMatch = body.match(
    /https:\/\/(?:github\.com\/user-attachments\/assets\/[A-Za-z0-9-]+|github\.com\/[^/\s]+\/[^/\s]+\/files\/\d+\/[^\s)]+|private-user-images\.githubusercontent\.com\/[^\s)]+|user-images\.githubusercontent\.com\/[^\s)]+)/,
  );
  let text = '';
  let filename = '';
  let originalName = '';
  let mime = 'text/plain';
  let buffer: Buffer | null = null;

  if (linkMatch) {
    buffer = await downloadAttachment(linkMatch[0], process.env.GH_TOKEN || '');
    const type = detectType(buffer);
    mime = type.mime;
    const stamp = Date.now();
    filename = `resume-${stamp}${type.ext}`;
    originalName = `resume-upload${type.ext}`;
    text = await extractResumeText(buffer, originalName, mime);
  } else {
    const marked = body.match(/<!--\s*jobloop:resume-text\s*-->([\s\S]*?)(?:<!--\s*\/jobloop:resume-text\s*-->|$)/);
    const raw = (marked ? marked[1] : '').replace(/<!--[\s\S]*?-->/g, '').trim();
    if (raw.length < 40) {
      throw new Error('No resume file or text was found. Create a new issue with the Upload resume button and attach a PDF, DOCX or TXT file.');
    }
    text = raw;
    const stamp = Date.now();
    filename = `resume-${stamp}.txt`;
    originalName = 'resume-upload.txt';
    buffer = Buffer.from(text, 'utf8');
  }

  const skills = extractSkills(text);
  fs.mkdirSync(RESUME_DIR, { recursive: true });
  fs.writeFileSync(path.join(RESUME_DIR, filename), buffer!);
  const resume = addResume({ filename, originalName, mime, size: buffer!.length, text, skills });
  if (!resume) throw new Error('Could not save the resume.');

  const settings = getSettings();
  let changed = false;
  if (!settings.profile.yearsExperience.trim()) {
    const years = inferYearsExperience(text);
    if (years) {
      settings.profile.yearsExperience = years;
      changed = true;
    }
  }
  if (changed) saveSettings(settings);

  comment(
    [
      'Resume saved and set as the active resume.',
      '',
      `- File: ${originalName}`,
      `- Skills found: ${skills.length ? skills.slice(0, 20).join(', ') : 'none'}`,
      `- Total experience: ${settings.profile.yearsExperience || 'not found'}`,
      '',
      'JobLoop now scores roles and prepares cover letters from this resume.',
    ].join('\n'),
    true,
  );
  console.log(`Resume saved from issue (${skills.length} skills).`);
}

async function applyJobLink(): Promise<void> {
  const marked = body.match(/<!--\s*jobloop:job-url\s*-->[\s\S]*?(https?:\/\/[^\s)]+)/);
  const direct = body.match(/https?:\/\/[^\s)]+/);
  const url = (marked?.[1] || direct?.[0] || '').replace(/[.,;]+$/, '');
  if (!url) throw new Error('No job link was found in the issue.');
  const job = await fetchJobByUrl(url);
  const settings = getSettings();
  const resume = getActiveResume();
  if (!resume) throw new Error('Upload a resume before adding a job.');
  const resumeSkills = resume.skills.length ? resume.skills : extractSkills(resume.text);
  const skeleton: JobRecord = {
    id: 0,
    fingerprint: `${job.source}:${job.externalId}`,
    source: job.source,
    externalId: job.externalId,
    url: job.url,
    applyUrl: job.applyUrl,
    ats: job.ats,
    title: job.title,
    company: job.company || 'Unknown company',
    location: job.location,
    workplace: job.workplace,
    employmentType: job.employmentType,
    salary: job.salary,
    description: job.description,
    tags: job.tags,
    postedAt: job.postedAt,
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
  };
  const scored = scoreJob(skeleton, {
    resumeText: resume.text,
    resumeSkills,
    profile: settings.profile,
    preferences: settings.preferences,
  });
  const saved = upsertJob(
    {
      fingerprint: skeleton.fingerprint,
      source: job.source,
      externalId: job.externalId,
      url: job.url,
      applyUrl: job.applyUrl,
      ats: job.ats,
      title: truncate(job.title, 240),
      company: truncate(job.company || 'Unknown company', 160),
      location: truncate(job.location, 160),
      workplace: truncate(job.workplace, 60),
      employmentType: truncate(job.employmentType, 80),
      salary: truncate(job.salary, 140),
      description: job.description.slice(0, 24000),
      tags: job.tags.slice(0, 20).map((t) => truncate(t, 60)),
      postedAt: job.postedAt,
    },
    scored,
    null,
  );
  addLog(null, 'info', `Added from a site link: ${saved.job.title} at ${saved.job.company} (${saved.job.score}% match).`);
  comment(
    [
      saved.fresh ? 'Job saved and added to Matches.' : 'Job updated in Matches.',
      '',
      `- Role: ${saved.job.title}`,
      `- Company: ${saved.job.company}`,
      `- Location: ${saved.job.location || 'not stated'}`,
      `- Match score: ${saved.job.score}% (your bar is ${settings.preferences.minScore}%)`,
      saved.job.excludedReason ? `- Note: ${saved.job.excludedReason}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    true,
  );
  console.log(`Job link saved: ${saved.job.title} at ${saved.job.company}.`);
}

try {
  if (label === 'upload-resume') await applyResume();
  else if (label === 'add-job') await applyJobLink();
  else await applyPreferences();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error('Could not apply the site update:', message);
  comment(`JobLoop could not apply this update: ${message}\n\nPlease use the button on the site again.`, true);
  process.exit(1);
}
