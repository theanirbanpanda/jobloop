import type { Settings } from '../shared/types.js';
import { getActiveResume } from './db.js';
import { isValidEmail, isValidTimezone, splitList, validTime } from './util.js';

function cleanList(value: unknown, max = 25): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? splitList(value) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const s = String(raw).trim().slice(0, 80);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanString(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function cleanBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function cleanNumber(value: unknown, fallback: number, lo: number, hi: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

/** Merge untrusted input over current settings, keeping types and limits safe. */
export function normalizeIncoming(body: unknown, current: Settings): Settings {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const p = (b.profile && typeof b.profile === 'object' ? b.profile : {}) as Record<string, unknown>;
  const pr = (b.preferences && typeof b.preferences === 'object' ? b.preferences : {}) as Record<string, unknown>;
  const au = (b.automation && typeof b.automation === 'object' ? b.automation : {}) as Record<string, unknown>;
  const so = (b.sources && typeof b.sources === 'object' ? b.sources : {}) as Record<string, unknown>;
  const az = (so.adzuna && typeof so.adzuna === 'object' ? so.adzuna : {}) as Record<string, unknown>;
  const ai = (b.ai && typeof b.ai === 'object' ? b.ai : {}) as Record<string, unknown>;
  const cur = current;

  const profile = { ...cur.profile };
  if ('firstName' in p) profile.firstName = cleanString(p.firstName, 80);
  if ('lastName' in p) profile.lastName = cleanString(p.lastName, 80);
  if ('email' in p) profile.email = cleanString(p.email, 160);
  if ('phone' in p) profile.phone = cleanString(p.phone, 40);
  if ('location' in p) profile.location = cleanString(p.location, 120);
  if ('linkedin' in p) profile.linkedin = cleanString(p.linkedin, 240);
  if ('github' in p) profile.github = cleanString(p.github, 240);
  if ('portfolio' in p) profile.portfolio = cleanString(p.portfolio, 240);
  if ('currentCompany' in p) profile.currentCompany = cleanString(p.currentCompany, 120);
  if ('workAuthorization' in p) profile.workAuthorization = cleanString(p.workAuthorization, 80);
  if ('needsSponsorship' in p) profile.needsSponsorship = cleanString(p.needsSponsorship, 40);
  if ('yearsExperience' in p) profile.yearsExperience = cleanString(p.yearsExperience, 20);
  if ('relevantYears' in p) profile.relevantYears = cleanString(p.relevantYears, 20);
  if ('noticePeriod' in p) profile.noticePeriod = cleanString(p.noticePeriod, 60);
  if ('expectedSalary' in p) profile.expectedSalary = cleanString(p.expectedSalary, 80);
  if ('startDate' in p) profile.startDate = cleanString(p.startDate, 60);
  if ('pronouns' in p) profile.pronouns = cleanString(p.pronouns, 40);
  if ('howDidYouHear' in p) profile.howDidYouHear = cleanString(p.howDidYouHear, 60);
  if ('relocation' in p) profile.relocation = cleanString(p.relocation, 40);
  if ('consentToTerms' in p) profile.consentToTerms = cleanBool(p.consentToTerms, cur.profile.consentToTerms);

  const preferences = { ...cur.preferences };
  if ('titles' in pr) preferences.titles = cleanList(pr.titles, 12);
  if ('locations' in pr) preferences.locations = cleanList(pr.locations, 12);
  if ('remote' in pr && ['any', 'remote', 'hybrid', 'onsite'].includes(String(pr.remote))) {
    preferences.remote = pr.remote as Settings['preferences']['remote'];
  }
  if ('employmentTypes' in pr) preferences.employmentTypes = cleanList(pr.employmentTypes, 8);
  if ('minScore' in pr) preferences.minScore = cleanNumber(pr.minScore, cur.preferences.minScore, 0, 100);
  if ('dailyLimit' in pr) preferences.dailyLimit = cleanNumber(pr.dailyLimit, cur.preferences.dailyLimit, 0, 40);
  if ('maxPerRun' in pr) preferences.maxPerRun = cleanNumber(pr.maxPerRun, cur.preferences.maxPerRun, 1, 40);
  if ('maxAgeDays' in pr) preferences.maxAgeDays = cleanNumber(pr.maxAgeDays, cur.preferences.maxAgeDays, 1, 365);
  if ('excludeCompanies' in pr) preferences.excludeCompanies = cleanList(pr.excludeCompanies, 50);
  if ('excludeKeywords' in pr) preferences.excludeKeywords = cleanList(pr.excludeKeywords, 50);
  if ('maxExperienceYears' in pr) {
    const raw = pr.maxExperienceYears;
    if (raw === null || raw === undefined || raw === '') preferences.maxExperienceYears = null;
    else {
      const n = typeof raw === 'number' ? raw : Number(raw);
      preferences.maxExperienceYears = Number.isFinite(n) ? Math.max(0, Math.min(25, Math.round(n))) : cur.preferences.maxExperienceYears;
    }
  }
  if ('includeInternships' in pr) {
    preferences.includeInternships = cleanBool(pr.includeInternships, cur.preferences.includeInternships);
  }
  if ('minMonthlySalary' in pr) {
    preferences.minMonthlySalary = cleanNumber(pr.minMonthlySalary, cur.preferences.minMonthlySalary, 0, 10000000);
  }
  if ('requireKnownSalary' in pr) {
    preferences.requireKnownSalary = cleanBool(pr.requireKnownSalary, cur.preferences.requireKnownSalary);
  }
  if ('topMatches' in pr) {
    preferences.topMatches = cleanNumber(pr.topMatches, cur.preferences.topMatches, 1, 50);
  }

  const automation = { ...cur.automation };
  // Automatic submission is removed. Applications are always prepared for manual review.
  automation.applyMode = 'review';
  if ('scheduleEnabled' in au) automation.scheduleEnabled = cleanBool(au.scheduleEnabled, cur.automation.scheduleEnabled);
  if ('scheduleTime' in au) automation.scheduleTime = cleanString(au.scheduleTime, 5);
  if ('timezone' in au) automation.timezone = cleanString(au.timezone, 80);
  if ('aiTailor' in au) automation.aiTailor = cleanBool(au.aiTailor, cur.automation.aiTailor);
  if ('headless' in au) automation.headless = cleanBool(au.headless, cur.automation.headless);

  const sources = { ...cur.sources, adzuna: { ...cur.sources.adzuna } };
  for (const key of [
    'linkedin',
    'instahyre',
    'internshala',
    'shine',
    'naukri',
    'indeed',
    'foundit',
    'cutshort',
    'apna',
    'workable',
    'websearch',
    'remotive',
    'arbeitnow',
    'remoteok',
    'jobicy',
  ] as const) {
    if (key in so) sources[key] = cleanBool(so[key], cur.sources[key]);
  }
  if ('greenhouse' in so) {
    sources.greenhouse = cleanList(so.greenhouse, 30).map((s) => s.toLowerCase().replace(/[^a-z0-9_-]/g, ''));
  }
  if ('lever' in so) {
    sources.lever = cleanList(so.lever, 30).map((s) => s.toLowerCase().replace(/[^a-z0-9_-]/g, ''));
  }
  if ('ashby' in so) {
    sources.ashby = cleanList(so.ashby, 30).map((s) => s.toLowerCase().replace(/[^a-z0-9_.-]/g, ''));
  }
  if ('smartrecruiters' in so) {
    sources.smartrecruiters = cleanList(so.smartrecruiters, 30).map((s) => s.replace(/[^A-Za-z0-9_.-]/g, ''));
  }
  if ('workday' in so) {
    sources.workday = cleanList(so.workday, 25)
      .map((s) => s.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''))
      .filter((s) => /^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\/[a-z0-9-]+\/[a-z0-9_-]+$/.test(s));
  }
  if ('careers' in so) {
    sources.careers = cleanList(so.careers, 25).filter((s) => /^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(s));
  }
  if ('enabled' in az) sources.adzuna.enabled = cleanBool(az.enabled, cur.sources.adzuna.enabled);
  if ('appId' in az) sources.adzuna.appId = cleanString(az.appId, 80);
  if ('appKey' in az) sources.adzuna.appKey = cleanString(az.appKey, 160);
  if ('country' in az) sources.adzuna.country = cleanString(az.country, 4).toLowerCase() || 'in';
  if ('what' in az) sources.adzuna.what = cleanString(az.what, 80);
  if ('where' in az) sources.adzuna.where = cleanString(az.where, 80);

  const nextAi = { ...cur.ai };
  if ('enabled' in ai) nextAi.enabled = cleanBool(ai.enabled, cur.ai.enabled);
  if ('baseUrl' in ai) nextAi.baseUrl = cleanString(ai.baseUrl, 240) || cur.ai.baseUrl;
  if ('model' in ai) nextAi.model = cleanString(ai.model, 120) || cur.ai.model;
  if ('apiKey' in ai) nextAi.apiKey = cleanString(ai.apiKey, 300);

  const onboardingComplete =
    'onboardingComplete' in b ? cleanBool(b.onboardingComplete, cur.onboardingComplete) : cur.onboardingComplete;

  return { profile, preferences, automation, sources, ai: nextAi, onboardingComplete };
}

export function validateSettings(s: Settings): string | null {
  if (!isValidTimezone(s.automation.timezone)) return 'Choose a valid time zone.';
  if (!validTime(s.automation.scheduleTime)) return 'Schedule time must look like 09:00.';
  if (s.ai.enabled && !s.ai.baseUrl.startsWith('http')) return 'The AI base URL must start with http.';
  if (s.onboardingComplete) {
    if (!s.profile.firstName || !s.profile.lastName) return 'Add your first and last name.';
    if (!isValidEmail(s.profile.email)) return 'Add a valid email address. Your applications need it.';
    if (!s.profile.phone) return 'Add a phone number. Many application forms require it.';
    if (!s.profile.location) return 'Add your city and country.';
    if (!s.preferences.titles.length) return 'Add at least one target role.';
    if (!getActiveResume()) return 'Upload your resume before finishing setup.';
  }
  return null;
}
