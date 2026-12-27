import type { JobRecord } from './types.js';

export interface ExperienceRange {
  min: number;
  max: number | null;
  text: string;
}

/**
 * Read the years of experience a posting asks for. Handles Indian board formats such as
 * "Experience: 2 to 7 Yrs", "4–8 Years", "5+ years" and "minimum 3 years".
 */
export function parseExperienceRequirement(text: string): ExperienceRange | null {
  if (!text) return null;
  const t = text.replace(/\s+/g, ' ');
  const found: ExperienceRange[] = [];
  const push = (min: number, max: number | null, raw: string) => {
    if (!Number.isFinite(min) || min < 0 || min > 25) return;
    if (max !== null && (!Number.isFinite(max) || max < min)) return;
    found.push({ min, max, text: raw.trim() });
  };
  for (const m of t.matchAll(/(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})\s*(?:\+)?\s*(?:years?|yrs?)\b/gi)) {
    push(Number(m[1]), Number(m[2]), m[0]);
  }
  for (const m of t.matchAll(/(?:experience|exp\.?)\s*(?:of|required|needed|:|-|–)?\s*(\d{1,2})\s*(?:\+)?\s*(?:years?|yrs?)\b/gi)) {
    push(Number(m[1]), null, m[0]);
  }
  for (const m of t.matchAll(/(?:minimum|min\.?|at least|over)\s*(?:of\s*)?(\d{1,2})\s*(?:\+)?\s*(?:years?|yrs?)\b/gi)) {
    push(Number(m[1]), null, m[0]);
  }
  for (const m of t.matchAll(/(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/gi)) {
    push(Number(m[1]), null, m[0]);
  }
  for (const m of t.matchAll(/(\d{1,2})\s*(?:years?|yrs?)\s+(?:of\s+)?(?:relevant\s+|hands[- ]on\s+|professional\s+|industry\s+)?experience/gi)) {
    push(Number(m[1]), null, m[0]);
  }
  if (!found.length) {
    if (/\b(?:fresher|freshers|no prior experience|entry[- ]level)\b/i.test(t)) return { min: 0, max: null, text: 'fresher' };
    return null;
  }
  // A stated range beats the single-year match inside it ("2-5 years" also matches "5 years of experience").
  const ranges = found.filter((f) => f.max !== null);
  const pool = ranges.length ? ranges : found;
  pool.sort((a, b) => b.min - a.min || (b.max ?? 0) - (a.max ?? 0));
  return pool[0];
}

export interface JobChecks {
  /** Years of experience stated in the posting. Null when the posting does not state it. */
  experience: string | null;
  /** College or degree preference stated in the posting. Null when not stated. */
  education: string | null;
  /** Salary stated in the posting. Null when not stated. */
  salary: string | null;
  /** Skills the posting lists, split by resume match. Null when the posting lists none. */
  skills: { matched: string[]; missing: string[]; total: number } | null;
}

function formatExperience(range: ExperienceRange | null): string | null {
  if (!range) return null;
  if (range.min === 0 && range.max === null) return 'Fresher welcome';
  if (range.max !== null) return `${range.min}–${range.max} yrs experience`;
  return `${range.min}+ yrs experience`;
}

const EDU_PATTERNS: { label: string; re: RegExp }[] = [
  { label: 'MBA', re: /\bMBA\b/i },
  { label: 'IIM', re: /\bIIMs?\b/ },
  { label: 'IIT', re: /\bIITs?\b/ },
  { label: 'NIT', re: /\bNITs?\b/ },
  { label: 'B-school', re: /\b(?:B[- ]school|business school)\b/i },
  { label: 'Tier-1 college', re: /\b(?:tier[- ]?1|tier one|top[- ]tier|premier (?:institute|college|engineering))\b/i },
];

const EDU_PREFERRED_RE =
  /\b(?:preferred?|prefer|plus|good to have|desired|advantage|added advantage|nice to have|bonus|is a bonus)\b/i;

function extractEducation(text: string): string | null {
  if (!text) return null;
  const labels: string[] = [];
  let preferred = true;
  for (const { label, re } of EDU_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    labels.push(label);
    // Look at the sentence around the match to tell "preferred" from "required".
    const start = Math.max(0, text.lastIndexOf('\n', m.index) + 1);
    const lineEnd = text.indexOf('\n', m.index);
    const line = text.slice(start, lineEnd === -1 ? text.length : lineEnd);
    if (!EDU_PREFERRED_RE.test(line)) preferred = false;
  }
  if (!labels.length) return null;
  return `${labels.join(' / ')} ${preferred ? 'preferred' : 'asked'}`;
}

/**
 * Read a degree or college bar that a posting asks for or prefers (MBA, PGDM, tier-1 college, IIM/IIT/NIT).
 * Returns a short label, or null when the posting does not set such a bar. Bare skill lists and
 * "similar jobs" text do not count; the mention must sit with qualification wording.
 */
export function educationBar(text: string): string | null {
  if (!text) return null;
  const t = text.replace(/\s+/g, ' ');
  const ctx = /\b(?:preferred?|prefer|preferably|required|requirement|must|degree|from|institute|institution|college|university|qualification|background|equivalent|graduates?|holder|plus|good to have|desired)\b/i;
  const nearCtx = (index: number) => ctx.test(t.slice(Math.max(0, index - 90), Math.min(t.length, index + 90)));
  for (const m of t.matchAll(/\b(?:MBA|PGDM)\b/gi)) {
    if (nearCtx(m.index ?? 0)) return m[0].toUpperCase();
  }
  for (const m of t.matchAll(/\b(?:tier[- ]?1|tier one|top[- ]tier|premier)\s+(?:college|institute|institution|university|engineering|school|b[- ]?school)\b/gi)) {
    return 'tier-1 college';
  }
  for (const m of t.matchAll(/\b(?:IITs?|IIMs?|NITs?|IIITs?|BITS)\b/g)) {
    const w = t.slice(Math.max(0, m.index - 70), Math.min(t.length, (m.index ?? 0) + 70));
    if (/\b(?:from|preferred?|preferably|degree|graduates?\s+of|passout|passouts?)\b/i.test(w)) return m[0].replace(/s$/, '');
  }
  return null;
}

const SALARY_PATTERNS: RegExp[] = [
  // "₹ 8,00,000 - 10,00,000", "Rs. 6-8 LPA", "INR 12,00,000 per annum"
  /(?:₹|Rs\.?|INR)\s*\d[\d,]*(?:\.\d+)?\s*(?:-|–|—|to)\s*(?:₹|Rs\.?|INR)?\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:\/year|\/annum|per annum|p\.?a\.?|LPA|lakhs?|lacs?))?/i,
  // "8-12 LPA", "6 to 9 lakhs"
  /\b\d+(?:\.\d+)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*(?:LPA|lakhs?|lacs?)\b/i,
  // "₹12,00,000", "Rs 8 LPA", "INR 10 lakhs"
  /(?:₹|Rs\.?|INR)\s*\d[\d,]*(?:\.\d+)?\s*(?:LPA|lakhs?|lacs?|k\b|\/month|\/mo|per month|pm\b)?/i,
  // "12 LPA", "8 lakhs per annum"
  /\b\d+(?:\.\d+)?\s*(?:LPA|lakhs?|lacs?)\b(?:\s*(?:per annum|p\.?a\.?|\/year))?/i,
  // "CTC: 8-12 LPA", "salary of up to ₹10 LPA"
  /(?:CTC|salary|compensation|package)\s*(?:of|is|:|-|–|up to|around)?\s*(?:₹|Rs\.?|INR)?\s*\d[\d,]*(?:\.\d+)?\s*(?:-|–|to)?\s*(?:₹|Rs\.?|INR)?\s*\d*[\d,]*(?:\.\d+)?\s*(?:LPA|lakhs?|lacs?|per annum)?/i,
];

function extractSalary(text: string): string | null {
  if (!text) return null;
  for (const re of SALARY_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    const value = m[0].replace(/\s+/g, ' ').trim().replace(/[.,;:\s]+$/, '');
    // A bare number with no currency or unit is not a salary, so skip those.
    if (!/(?:₹|Rs\.?|INR|LPA|lakh|lacs?|per annum|p\.?a\.?|per month|\/month)/i.test(value)) continue;
    return value.slice(0, 60);
  }
  return null;
}

export interface MonthlySalary {
  /** Lowest monthly pay in INR stated by the posting. */
  min: number;
  /** Highest monthly pay in INR stated by the posting. */
  max: number;
}

function amount(raw: string): number {
  return Number(raw.replace(/,/g, ''));
}

function annualToMonthly(value: number): number {
  return Math.round(value / 12);
}

/**
 * Read a monthly INR pay range from a salary field or posting text.
 * Returns null when the text does not state a clear INR pay amount.
 * Nothing is guessed: USD amounts, "best in industry" and blank text return null.
 */
export function parseMonthlySalary(salaryField: string, description = ''): MonthlySalary | null {
  const descChunks = (description || '')
    .match(/[^.\n]{0,90}\b(?:salary|ctc|compensation|stipend|package|pay|paid)\b[^.\n]{0,140}/gi)
    ?.join(' ') ?? '';
  const sources = [salaryField, descChunks].filter((s) => typeof s === 'string' && s.trim());
  for (const raw of sources) {
    const t = raw.replace(/\s+/g, ' ');
    // Explicit monthly range: "₹40,000 - ₹60,000 per month", "Rs 40k - 60k /month"
    let m = t.match(/(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:-|–|—|to)\s*(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:\/month|\/mo\b|per month|p\.?m\.?\b)/i);
    if (m) {
      const a = amount(m[1]) * (m[2] ? 1000 : 1);
      const b = amount(m[3]) * (m[4] ? 1000 : 1);
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    // Explicit monthly amount: "₹40,000/month", "stipend of ₹45k per month", "₹20 - ₹25 / mo"
    m = t.match(/(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:-|–|—|to)\s*(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*\/ mo\b/i);
    if (m) {
      const a = amount(m[1]) * (m[2] ? 1000 : 1);
      const b = amount(m[3]) * (m[4] ? 1000 : 1);
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    m = t.match(/(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:\/month|\/mo\b|per month|p\.?m\.?\b)/i);
    if (m) {
      const v = amount(m[1]) * (m[2] ? 1000 : 1);
      if (v > 0) return { min: v, max: v };
    }
    m = t.match(/stipend\s*(?:of|is|:)?\s*(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\b/i);
    if (m) {
      const v = amount(m[1]) * (m[2] ? 1000 : 1);
      if (v > 0) return { min: v, max: v };
    }
    // LPA or lakh ranges: "6-10 LPA", "₹6L - ₹10L / yr", "12 to 18 lakhs"
    m = t.match(/(?:₹|Rs\.?|INR)?\s*(\d+(?:\.\d+)?)\s*(?:L\b)?\s*(?:-|–|—|to)\s*(?:₹|Rs\.?|INR)?\s*(\d+(?:\.\d+)?)\s*(?:L\b|LPA|lakhs?|lacs?)\b/i);
    if (m) {
      const a = Math.round((Number(m[1]) * 100000) / 12);
      const b = Math.round((Number(m[2]) * 100000) / 12);
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    m = t.match(/(\d+(?:\.\d+)?)\s*(?:LPA|lakhs?|lacs?)\b/i);
    if (m) {
      const v = Math.round((Number(m[1]) * 100000) / 12);
      if (v > 0) return { min: v, max: v };
    }
    // Rupee ranges: "₹ 8,00,000 - 10,00,000", "Rs. 30,000 - Rs. 50,000"
    m = t.match(/(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d+)?)\s*(?:-|–|—|to)\s*(?:₹|Rs\.?|INR)?\s*(\d[\d,]*(?:\.\d+)?)/i);
    if (m) {
      let a = amount(m[1]);
      let b = amount(m[2]);
      if (a <= 0 || b <= 0) continue;
      const annual = /(?:\/year|\/yr|per annum|p\.?a\.?\b|annum)/i.test(t) || Math.max(a, b) >= 100000;
      if (annual) {
        a = annualToMonthly(a);
        b = annualToMonthly(b);
      }
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
    // Single rupee amount with an annual unit: "₹12,00,000 per annum"
    m = t.match(/(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d+)?)\s*(?:\/year|\/yr|per annum|p\.?a\.?\b)/i);
    if (m) {
      const v = annualToMonthly(amount(m[1]));
      if (v > 0) return { min: v, max: v };
    }
  }
  return null;
}

/** Facts taken from the posting text only. Nothing is guessed. Missing facts stay null. */
export function jobChecks(job: Pick<JobRecord, 'title' | 'description' | 'tags' | 'salary' | 'matchedSkills' | 'missingSkills'>): JobChecks {
  const text = `${job.title}\n${(job.tags ?? []).join(' ')}\n${job.description ?? ''}`;
  const matched = job.matchedSkills ?? [];
  const missing = job.missingSkills ?? [];
  const total = matched.length + missing.length;
  return {
    experience: formatExperience(parseExperienceRequirement(text)),
    education: extractEducation(`${job.title}\n${job.description ?? ''}`),
    salary: job.salary?.trim() || extractSalary(job.description ?? ''),
    skills: total > 0 ? { matched, missing, total } : null,
  };
}
