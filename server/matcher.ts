import type { JobRecord, Preferences, Profile, Recommendation, Settings } from '../shared/types.js';
import { educationBar, parseExperienceRequirement, parseMonthlySalary, type ExperienceRange } from '../shared/checks.js';
import { effectiveAi } from './ai.js';
import type { ScoreInput } from './db.js';
import { expandTitle, extractSkills, roleFamilies, words } from './skills.js';
import { clamp, nowIso } from './util.js';

const SENIORITY_PATTERNS: { label: string; re: RegExp; minYears: number; rank: number }[] = [
  { label: 'intern', re: /\b(?:intern|internship|trainee|apprentice)\b/i, minYears: 0, rank: 0 },
  { label: 'entry level', re: /\b(?:entry[- ]level|graduate|junior|jr\.?|associate)\b/i, minYears: 0, rank: 1 },
  { label: 'mid level', re: /\b(?:mid[- ]level|intermediate)\b/i, minYears: 2, rank: 2 },
  { label: 'senior', re: /\b(?:senior|sr\.?)\b|\bgroup product manager\b/i, minYears: 4, rank: 3 },
  { label: 'staff or lead', re: /\b(?:staff|lead|principal)\b/i, minYears: 6, rank: 4 },
  { label: 'leadership', re: /\b(?:head|director|vp|vice president|chief|c-level)\b/i, minYears: 8, rank: 5 },
];

/** A plain "Product Manager" is a mid-level role. Only senior/lead/head words raise the level. */
function rankOf(title: string): { label: string; rank: number; minYears: number } {
  let out = { label: 'mid level', rank: 2, minYears: 2 };
  for (const s of SENIORITY_PATTERNS) {
    if (s.re.test(title)) out = { label: s.label, rank: s.rank, minYears: s.minYears };
  }
  return out;
}

export { parseExperienceRequirement, type ExperienceRange };

export function relevantYears(profile: Profile): number | null {
  const n = Number.parseFloat(profile.relevantYears);
  return Number.isFinite(n) ? n : null;
}

export function resumeYears(profile: Profile, resumeText: string): number | null {
  const fromProfile = Number.parseFloat(profile.yearsExperience);
  if (Number.isFinite(fromProfile)) return fromProfile;
  const m = resumeText.match(/(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:professional\s+|relevant\s+|hands-on\s+)?experience/i);
  if (m) return Number.parseFloat(m[1]);
  return null;
}

const GENERIC_TITLE_WORDS = new Set([
  'senior', 'junior', 'sr', 'jr', 'lead', 'staff', 'principal', 'associate', 'mid', 'level', 'graduate', 'intern',
  'engineer', 'developer', 'programmer', 'software', 'product', 'full', 'stack', 'fullstack', 'frontend', 'backend',
  'front', 'back', 'end', 'web', 'mobile', 'application', 'systems', 'system', 'ii', 'iii', 'i',
]);

function titleFit(jobTitle: string, targetTitles: string[]): { fit: number; matchedTarget: string | null; shared: string[] } {
  if (!targetTitles.length) return { fit: 0.5, matchedTarget: null, shared: [] };
  const targets = targetTitles.map(expandTitle);
  const jobExpanded = expandTitle(jobTitle);
  const jobWords = new Set(words(jobExpanded));
  const jobNorm = ` ${words(jobExpanded).join(' ')} `;
  const jobFamilies = roleFamilies(jobExpanded);
  let best = { fit: 0, matchedTarget: null as string | null, shared: [] as string[] };
  for (const target of targets) {
    const targetWords = words(target);
    if (!targetWords.length) continue;
    const shared = targetWords.filter((w) => jobWords.has(w));
    const overlap = shared.length / targetWords.length;
    const targetNorm = ` ${targetWords.join(' ')} `;
    const phrase = jobNorm.includes(targetNorm) || targetNorm.includes(jobNorm) ? 0.3 : 0;
    const families = roleFamilies(target);
    const familyMatch = families.some((f) => jobFamilies.includes(f));
    let fit = overlap + phrase;
    if (familyMatch) fit += 0.25;
    if (familyMatch && shared.length === 0) fit = Math.max(fit, 0.3);
    // A different specialism ("Senior Network Engineer" vs "Senior Frontend Engineer") should not count as a close title match.
    const extra = [...jobWords].filter((w) => !GENERIC_TITLE_WORDS.has(w) && !targetWords.includes(w));
    if (extra.length) fit *= Math.max(0.35, 1 - 0.3 * extra.length);
    fit = clamp(fit, 0, 1);
    if (fit > best.fit) best = { fit, matchedTarget: target, shared };
  }
  return best;
}

function normalizeLoc(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9, ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// JobLoop is built for India: keep roles located in India, plus fully remote roles from anywhere.
const INDIA_RE =
  /\b(india|indian|bengaluru|bangalore|mumbai|navi mumbai|pune|hyderabad|secunderabad|chennai|madras|delhi|new delhi|ncr|noida|greater noida|gurugram|gurgaon|faridabad|ghaziabad|kolkata|calcutta|ahmedabad|jaipur|kochi|cochin|ernakulam|thiruvananthapuram|trivandrum|indore|chandigarh|mohali|nagpur|surat|coimbatore|mysuru|mysore|vizag|visakhapatnam|bhubaneswar|lucknow|kanpur|gandhinagar|vadodara|dehradun|goa|panaji|bhopal|patna|ranchi|guwahati)\b/i;

const NON_INDIA_RE =
  /\b(us|usa|u s|united states|america|americas|north america|canada|uk|united kingdom|britain|england|europe|european|emea|eu|latam|latin america|south america|germany|france|spain|netherlands|poland|sweden|switzerland|ireland|australia|new zealand|singapore|japan|korea|china|hong kong|uae|dubai|saudi|africa|nigeria|kenya|brazil|mexico|argentina|philippines|indonesia|malaysia|vietnam|thailand|turkey|israel)\b/i;

function locationFit(job: JobRecord, prefs: Preferences): { score: number; excluded?: string; reason: string; gap?: string } {
  const loc = normalizeLoc(job.location);
  const workplace = job.workplace.toLowerCase();
  const descStart = job.title.toLowerCase();
  const locWork = `${loc} ${workplace}`;
  const remoteSignal =
    workplace === 'remote' ||
    /\b(remote|worldwide|anywhere|work from home|wfh)\b/.test(`${loc} ${descStart}`) ||
    ['remotive', 'remoteok', 'jobicy'].includes(job.source);
  // Only fully remote roles pass. A hybrid role is not fully remote.
  const isRemote = remoteSignal && !/\bhybrid\b/.test(locWork);
  const prefLocs = prefs.locations.map(normalizeLoc).filter(Boolean);
  const locMatch =
    prefLocs.length === 0 ||
    (loc.length > 0 && prefLocs.some((p) => p === 'anywhere' || p === 'any' || p === 'remote' || loc.includes(p) || p.includes(loc) || p.split(/[ ,]+/).some((part) => part.length > 2 && loc.includes(part)))) ||
    (loc.length === 0 && prefLocs.some((p) => p === 'anywhere' || p === 'any'));
  if (prefs.remote === 'remote' && !isRemote) {
    return { score: 0, excluded: 'Not a remote role, and you asked for remote only.', reason: '' };
  }
  if (prefs.remote === 'onsite' && isRemote) {
    return { score: 0, excluded: 'Remote role, and you asked for on-site work.', reason: '' };
  }
  // India rule: keep India roles and fully remote roles from any country. On-site or hybrid roles outside India are dropped.
  const inIndia = INDIA_RE.test(locWork);
  if (!inIndia && !isRemote) {
    return { score: 0, excluded: `Role is outside India and not fully remote (${job.location || 'location not stated'}).`, reason: '' };
  }
  if (prefs.remote === 'hybrid' && !isRemote && prefLocs.length > 0 && !locMatch) {
    return { score: 0, excluded: 'Location is outside your preferred cities.', reason: '' };
  }
  if (isRemote) {
    if (inIndia) {
      return { score: 15, reason: `Remote role open in India (${job.location || 'India'}).` };
    }
    if (NON_INDIA_RE.test(locWork)) {
      return {
        score: 15,
        reason: `Fully remote role listed for ${job.location || job.workplace}.`,
        gap: `The posting lists ${job.location || job.workplace} as its location. Check that it accepts candidates in India.`,
      };
    }
    return { score: 15, reason: 'Fully remote role open worldwide, so you can work from India.' };
  }
  if (prefLocs.length > 0 && locMatch) {
    return { score: 15, reason: `In India and matches your preferred city: ${job.location || job.workplace}.` };
  }
  return { score: 15, reason: `Located in India: ${job.location || job.workplace || 'India'}.` };
}

export interface ScoreContext {
  resumeText: string;
  resumeSkills: string[];
  profile: Profile;
  preferences: Preferences;
}

export function scoreJob(job: JobRecord, ctx: ScoreContext): ScoreInput {
  const { profile, preferences: prefs, resumeSkills } = ctx;
  const reasons: string[] = [];
  const gaps: string[] = [];
  const maxAsked = prefs.maxExperienceYears;
  const minPay = prefs.minMonthlySalary ?? 0;
  const titleAndText = `${job.title}\n${job.tags.join(' ')}\n${job.description}`;
  const lowerAll = `${job.title}\n${job.company}\n${job.description}`.toLowerCase();

  // Hard exclusions.
  for (const company of prefs.excludeCompanies) {
    const c = company.trim().toLowerCase();
    if (c && job.company.toLowerCase().includes(c)) {
      return { score: 0, scoreSource: 'local', matchedSkills: [], missingSkills: [], reasons: [], gaps: [], recommendation: 'skip', excludedReason: `Excluded company: ${company}` };
    }
  }
  for (const kw of prefs.excludeKeywords) {
    const k = kw.trim().toLowerCase();
    if (k && lowerAll.includes(k)) {
      return { score: 0, scoreSource: 'local', matchedSkills: [], missingSkills: [], reasons: [], gaps: [], recommendation: 'skip', excludedReason: `Excluded keyword: ${keywordLabel(kw)}` };
    }
  }

  const loc = locationFit(job, prefs);
  if (loc.excluded) {
    return { score: 0, scoreSource: 'local', matchedSkills: [], missingSkills: [], reasons: [], gaps: loc.gap ? [loc.gap] : [], recommendation: 'skip', excludedReason: loc.excluded };
  }

  // Internship filter.
  const isInternship = /\b(?:intern|internship|trainee|apprentice)\b/i.test(job.title);
  if (isInternship && prefs.includeInternships === false) {
    return {
      score: 0,
      scoreSource: 'local',
      matchedSkills: [],
      missingSkills: [],
      reasons: [],
      gaps: [],
      recommendation: 'skip',
      excludedReason: 'Internship role, and you asked to hide internships.',
    };
  }

  // Degree or college bar. Postings that ask for or prefer an MBA or a top-tier college are hidden.
  const eduBar = educationBar(`${job.title}\n${job.description}`);
  if (eduBar) {
    return {
      score: 0,
      scoreSource: 'local',
      matchedSkills: [],
      missingSkills: [],
      reasons: [],
      gaps: [],
      recommendation: 'skip',
      excludedReason: `Posting asks for ${eduBar}. You asked to hide roles with an MBA or top-tier college bar.`,
    };
  }

  // Pay filter. Only stated pay counts; nothing is guessed.
  const pay = minPay > 0 ? parseMonthlySalary(job.salary || '', job.description || '') : null;
  if (minPay > 0) {
    if (!pay) {
      if (prefs.requireKnownSalary !== false) {
        return {
          score: 0,
          scoreSource: 'local',
          matchedSkills: [],
          missingSkills: [],
          reasons: [],
          gaps: [],
          recommendation: 'skip',
          excludedReason: `Pay is not listed, so JobLoop cannot confirm it meets your ₹${minPay.toLocaleString('en-IN')}/month minimum.`,
        };
      }
    } else if (pay.min < minPay) {
      return {
        score: 0,
        scoreSource: 'local',
        matchedSkills: [],
        missingSkills: [],
        reasons: [],
        gaps: [],
        recommendation: 'skip',
        excludedReason: `Pay is below your ₹${minPay.toLocaleString('en-IN')}/month minimum (listed as about ₹${pay.min.toLocaleString('en-IN')}–₹${pay.max.toLocaleString('en-IN')} per month).`,
      };
    }
  }

  // Title relevance (35 points).
  const title = titleFit(job.title, prefs.titles);
  const titleScore = 35 * title.fit;
  if (title.fit < 0.18) {
    return {
      score: Math.round(clamp(titleScore + 5, 0, 100)),
      scoreSource: 'local',
      matchedSkills: [],
      missingSkills: [],
      reasons: [],
      gaps: [`Title does not match your target roles (${prefs.titles.join(', ')}).`],
      recommendation: 'skip',
      excludedReason: null,
    };
  }
  if (title.fit >= 0.8) reasons.push(`Title is a close match for ${title.matchedTarget}.`);
  else if (title.fit >= 0.45) reasons.push(`Title is related to ${title.matchedTarget}.`);
  else reasons.push(`Adjacent role to ${title.matchedTarget}.`);

  // Seniority and experience requirements.
  const jobRank = rankOf(expandTitle(job.title));
  const myYears = resumeYears(profile, ctx.resumeText);
  const myRelevant = relevantYears(profile);
  if (myRelevant !== null && myRelevant < 2 && jobRank.rank >= 3) {
    return {
      score: 0,
      scoreSource: 'local',
      matchedSkills: [],
      missingSkills: [],
      reasons: [],
      gaps: [],
      recommendation: 'skip',
      excludedReason: `Senior or lead role (${jobRank.label}). You are switching with ${myRelevant} year${myRelevant === 1 ? '' : 's'} of relevant experience, so this would be a long shot.`,
    };
  }
  const asked: ExperienceRange | null = parseExperienceRequirement(`${job.title}\n${job.tags.join(' ')}\n${job.description}`);
  if (maxAsked !== null && maxAsked !== undefined && asked && asked.min > maxAsked) {
    return {
      score: 0,
      scoreSource: 'local',
      matchedSkills: [],
      missingSkills: [],
      reasons: [],
      gaps: [],
      recommendation: 'skip',
      excludedReason: `Posting asks for ${asked.max ? `${asked.min}–${asked.max}` : `${asked.min}+`} years of experience, above your ${maxAsked}-year limit.`,
    };
  }
  if (asked && asked.max !== 0 && myYears !== null && asked.min > myYears + 1) {
    return {
      score: 0,
      scoreSource: 'local',
      matchedSkills: [],
      missingSkills: [],
      reasons: [],
      gaps: [],
      recommendation: 'skip',
      excludedReason: `Posting asks for ${asked.max ? `${asked.min}–${asked.max}` : `${asked.min}+`} years of experience. You have ${myYears} years in total.`,
    };
  }

  // Skills (35 points). Small postings with few listed skills must not score high on one keyword.
  const jobSkills = extractSkills(titleAndText);
  const resumeSet = new Set(resumeSkills);
  const matched = jobSkills.filter((s) => resumeSet.has(s));
  const missing = jobSkills.filter((s) => !resumeSet.has(s));
  const coverage = jobSkills.length ? matched.length / Math.max(jobSkills.length, 5) : 0.15;
  const skillScore = 35 * coverage;
  if (matched.length) {
    reasons.push(`${matched.length} of ${jobSkills.length} listed skills appear in your resume: ${matched.slice(0, 5).join(', ')}${matched.length > 5 ? '…' : ''}.`);
  } else if (jobSkills.length) {
    gaps.push(`No direct skill overlap found. Missing: ${missing.slice(0, 5).join(', ')}.`);
  } else {
    gaps.push('The posting has little detail. Open the job page to check the skill fit.');
  }
  if (missing.length >= 4) gaps.push(`Resume does not show: ${missing.slice(0, 4).join(', ')}.`);

  // Seniority (10 points). For a career switch, the level is judged on relevant experience.
  const levelYears = myRelevant !== null ? Math.min(myYears ?? myRelevant, myRelevant) : myYears;
  let seniorScore = 7;
  if (levelYears !== null) {
    if (levelYears + 1.5 >= jobRank.minYears) {
      seniorScore = jobRank.rank >= 4 && levelYears < jobRank.minYears ? 7 : 10;
    } else {
      const shortfall = jobRank.minYears - levelYears;
      seniorScore = shortfall <= 2 ? 5 : 2;
      gaps.push(
        myRelevant !== null && myYears !== null && myRelevant < myYears
          ? `Role is ${jobRank.label}; you list ${levelYears} years of relevant experience (${myYears} years in total).`
          : `Role is ${jobRank.label}; you list ${levelYears} years of experience.`,
      );
    }
    if (jobRank.rank <= 1 && (myYears ?? 0) >= 6) {
      seniorScore = 5;
      gaps.push('Role is more junior than your experience level.');
    }
  }
  if (seniorScore >= 9) reasons.push(`Seniority looks aligned (${jobRank.label}).`);
  if (asked) {
    reasons.push(`Posting asks for ${asked.max ? `${asked.min}–${asked.max}` : `${asked.min}+`} years of experience; your profile shows ${myYears ?? '?'} years.`);
  } else if (maxAsked !== null && maxAsked !== undefined) {
    reasons.push('No experience requirement is stated, so your profile is not blocked.');
  }
  if (pay) {
    reasons.push(`Pay is listed at about ₹${pay.min.toLocaleString('en-IN')}–₹${pay.max.toLocaleString('en-IN')} per month.`);
  }

  // Freshness (5 points) and stale penalty.
  let freshScore = 2;
  let stalePenalty = 0;
  if (job.postedAt) {
    const posted = new Date(job.postedAt).getTime();
    if (!Number.isNaN(posted)) {
      const ageDays = Math.max(0, (Date.now() - posted) / 86400000);
      freshScore = ageDays <= 7 ? 5 : ageDays <= 14 ? 4 : ageDays <= 30 ? 3 : ageDays <= 60 ? 2 : 0;
      if (ageDays > Math.max(prefs.maxAgeDays, 30)) {
        stalePenalty = 8;
        gaps.push(`Posting is ${Math.round(ageDays)} days old; confirm it is still open.`);
      } else if (ageDays <= 14) {
        reasons.push(ageDays <= 2 ? 'Posted in the last two days.' : `Posted ${Math.round(ageDays)} days ago.`);
      }
    }
  }

  // Location points (15).
  if (loc.reason) reasons.push(loc.reason);
  if (loc.gap) gaps.push(loc.gap);

  // Seed and Series A postings get a small boost so early-stage startups rise in the list.
  const fullText = `${job.title}\n${job.company}\n${job.tags.join(' ')}\n${job.description}`;
  const earlyStage = /\b(?:pre[- ]?seed|seed[- ]?(?:stage|round|funded|funding)|series[- ]?a\b)/i.test(fullText);
  let earlyBoost = 0;
  if (earlyStage) {
    earlyBoost = 6;
    reasons.push('Posting mentions seed or Series A funding (early-stage startup).');
  }
  // Founder's office roles and non-tech or consumer companies go to the bottom of the list.
  const shortText = `${job.title}\n${job.company}\n${job.tags.join(' ')}`;
  const founderOffice = /\b(?:co[- ]?founder'?s?|founder'?s?|ceo'?s?)\s+office\b/i.test(`${job.title}\n${job.description}`);
  const nonTechConsumer =
    /\b(?:non[- ]?tech|consumer|d2c|b2c|fmcg|fashion|beauty|lifestyle|grocery|e-?commerce|retail|bank|banking|insurance|nbfc|manufacturing|pharma|telecom|logistics|real estate)\b/i.test(shortText) ||
    /\b(?:non[- ]?tech|d2c|b2c|consumer\s+(?:brand|goods|products?|company|startup|app|internet|business)|fmcg|retail|e-?commerce)\b/i.test(job.description);
  const demoted = founderOffice || nonTechConsumer;
  let total = Math.round(clamp(titleScore + skillScore + seniorScore + loc.score + freshScore - stalePenalty + earlyBoost, 0, 100));
  if (demoted && total >= prefs.minScore) {
    // Keep the role but place it after every other match.
    total = prefs.minScore;
    gaps.push(
      founderOffice
        ? "Ranked last: founder's office role."
        : 'Ranked last: non-tech or consumer company role.',
    );
  }
  let recommendation: Recommendation;
  if (total >= 80) recommendation = 'strong';
  else if (total >= prefs.minScore) recommendation = 'good';
  else if (total >= Math.max(prefs.minScore - 12, 35) && title.fit >= 0.3) recommendation = 'stretch';
  else recommendation = 'skip';

  // A title match with no relevant skills at all should not be called a good match.
  if (jobSkills.length >= 4 && matched.length === 0 && recommendation !== 'skip') {
    recommendation = 'stretch';
  }

  return {
    score: total,
    scoreSource: 'local',
    matchedSkills: matched,
    missingSkills: missing,
    reasons,
    gaps,
    recommendation,
    excludedReason: null,
  };
}

function keywordLabel(k: string): string {
  return k.charAt(0).toUpperCase() + k.slice(1);
}

/* -------------------------- cross-site duplicate check -------------------------- */

const COMPANY_NOISE =
  /\b(pvt|private|ltd|limited|llp|inc|incorporated|corp|corporation|technologies|technology|tech|solutions|services|consulting|consultants|group|india|global|international)\b/g;
const TITLE_LEVEL_WORDS = new Set([
  'senior', 'sr', 'junior', 'jr', 'lead', 'staff', 'principal', 'associate', 'i', 'ii', 'iii', 'iv', '1', '2', '3', '4',
]);

export function companyKey(company: string): string {
  return company
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(COMPANY_NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleKey(title: string): string[] {
  return words(expandTitle(title)).filter((w) => !TITLE_LEVEL_WORDS.has(w));
}

function cityTokens(location: string): string[] {
  return location
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['india', 'remote', 'work', 'from', 'home'].includes(w));
}

/** True when two postings describe the same role at the same company in the same city. */
export function isSamePosting(
  a: { company: string; title: string; location?: string },
  b: { company: string; title: string; location?: string },
): boolean {
  const ca = companyKey(a.company);
  const cb = companyKey(b.company);
  if (!ca || !cb || ca !== cb) return false;
  const ta = titleKey(a.title);
  const tb = titleKey(b.title);
  if (!ta.length || !tb.length) return false;
  const setB = new Set(tb);
  const shared = ta.filter((w) => setB.has(w)).length;
  const ratio = shared / Math.min(ta.length, tb.length);
  if (ratio < 0.6) return false;
  const la = cityTokens(a.location ?? '');
  const lb = cityTokens(b.location ?? '');
  if (!la.length || !lb.length) return true;
  return la.some((t) => lb.includes(t));
}

/** Optionally blend in an LLM second opinion. Never lets AI silently drop hard exclusions. */
export async function applyAiScore(
  job: JobRecord,
  local: ScoreInput,
  settings: Settings,
  resumeText: string,
): Promise<ScoreInput> {
  const ai = effectiveAi(settings);
  if (!ai.enabled || !settings.automation.aiTailor) return local;
  if (local.recommendation === 'skip' || local.excludedReason) return local;
  const { aiMatchJob } = await import('./ai.js');
  const result = await aiMatchJob(ai, job, resumeText, settings.profile, settings.preferences.titles);
  if (!result) return local;
  const blended = Math.round(local.score * 0.55 + result.score * 0.45);
  const min = settings.preferences.minScore;
  let recommendation: Recommendation;
  if (local.score >= 50 && blended >= Math.max(min + 15, 80)) recommendation = 'strong';
  else if (local.score >= min - 8 && blended >= min) recommendation = 'good';
  else if (local.score >= min - 12 || blended >= min - 12) recommendation = 'stretch';
  else recommendation = 'skip';
  // Do not auto-promote something AI dislikes strongly.
  if (result.score < 35) recommendation = 'skip';
  return {
    ...local,
    score: blended,
    scoreSource: 'hybrid',
    recommendation,
    reasons: [result.reason || result.summary, ...local.reasons].filter(Boolean).slice(0, 5),
    gaps: [result.gap, ...local.gaps].filter(Boolean).slice(0, 5),
    aiSummary: result.summary || null,
  };
}

export function buildDemoContext(): ScoreContext {
  const profile: Profile = {
    firstName: 'Ananya',
    lastName: 'Sharma',
    email: 'ananya.sharma@example.com',
    phone: '+91 98765 43210',
    location: 'Bengaluru, India',
    linkedin: 'https://linkedin.com/in/ananyasharma',
    github: 'https://github.com/ananyasharma',
    portfolio: 'https://ananyasharma.design',
    currentCompany: 'Northstar Labs',
    workAuthorization: 'Yes',
    needsSponsorship: 'No',
    yearsExperience: '5',
    relevantYears: '5',
    noticePeriod: '2 weeks',
    expectedSalary: '₹28,00,000',
    startDate: 'Immediately',
    pronouns: 'She/Her',
    howDidYouHear: 'LinkedIn',
    relocation: 'Maybe',
    consentToTerms: true,
  };
  const preferences: Preferences = {
    titles: ['Senior Frontend Engineer', 'Full Stack Engineer', 'Product Engineer'],
    locations: ['Bengaluru', 'Remote'],
    remote: 'any',
    employmentTypes: ['Full-time'],
    minScore: 62,
    dailyLimit: 8,
    maxPerRun: 10,
    maxAgeDays: 45,
    excludeCompanies: [],
    excludeKeywords: [],
    maxExperienceYears: null,
    includeInternships: true,
    minMonthlySalary: 0,
    requireKnownSalary: true,
    topMatches: 6,
  };
  const resumeText =
    'Ananya Sharma — Senior Frontend Engineer with 5 years of experience. Skills: React, TypeScript, Next.js, Node.js, GraphQL, PostgreSQL, AWS, Docker, Figma, Design Systems, Jest, CI/CD. Built accessible design systems and customer-facing dashboards.';
  return { resumeText, resumeSkills: extractSkills(resumeText), profile, preferences };
}

export function demoScore(job: JobRecord, ctx: ScoreContext): ScoreInput {
  return scoreJob({ ...job, postedAt: job.postedAt || nowIso() }, ctx);
}
