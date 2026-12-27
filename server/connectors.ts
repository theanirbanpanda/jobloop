import { gunzipSync } from 'node:zlib';
import type { Settings } from '../shared/types.js';
import { expandTitle } from './skills.js';
import {
  extractJobLinks,
  fetchJobPosting,
  fetchSmartRecruitersDetail,
  humanizeSlug,
  parseAtsHints,
  postingsFromHtml,
  smartRecruitersFromPosting,
  type WebPosting,
} from './jobpage.js';
import { detectAts, fetchJson, fetchText, htmlToText, normalizeWhitespace, sha1, sleep, truncate } from './util.js';
import { webSearch } from './websearch.js';

/** Search phrases for Indian boards: expand acronyms (APM → Associate Product Manager) and drop repeats. */
export function searchQueries(titles: string[], max = 4): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const title of titles) {
    const q = expandTitle(title).replace(/\s+/g, ' ').trim();
    const key = q.toLowerCase();
    if (!q || seen.has(key)) continue;
    seen.add(key);
    out.push(q);
    if (out.length >= max) break;
  }
  return out;
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BROWSER_HEADERS = {
  'User-Agent': BROWSER_UA,
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-IN,en;q=0.9',
};

export interface RawJob {
  source: string;
  sourceName: string;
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

export interface SourceResult {
  name: string;
  source: string;
  jobs: RawJob[];
  error?: string;
  ms: number;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

function isoDate(v: unknown): string {
  if (typeof v === 'number') {
    const ms = v < 1e12 ? v * 1000 : v;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }
  return '';
}

function base(data: Partial<RawJob> & { source: string; sourceName: string; externalId: string; title: string; company: string }): RawJob {
  return {
    source: data.source,
    sourceName: data.sourceName,
    externalId: data.externalId,
    url: data.url || '',
    applyUrl: data.applyUrl || data.url || '',
    ats: data.ats || detectAts(data.applyUrl || data.url || ''),
    title: normalizeWhitespace(data.title),
    company: normalizeWhitespace(data.company),
    location: data.location || '',
    workplace: data.workplace || '',
    employmentType: data.employmentType || '',
    salary: data.salary || '',
    description: data.description || '',
    tags: data.tags || [],
    postedAt: data.postedAt || '',
  };
}

async function fetchRemotive(): Promise<RawJob[]> {
  const data = await fetchJson<{ jobs?: Record<string, unknown>[] }>('https://remotive.com/api/remote-jobs', {
    timeoutMs: 25000,
  });
  return (data.jobs ?? []).map((j) => {
    const url = str(j.url);
    return base({
      source: 'remotive',
      sourceName: 'Remotive',
      externalId: str(j.id),
      url,
      applyUrl: url,
      title: str(j.title),
      company: str(j.company_name),
      location: str(j.candidate_required_location) || 'Remote',
      workplace: 'Remote',
      employmentType: str(j.job_type).replace(/_/g, ' '),
      salary: str(j.salary),
      description: htmlToText(str(j.description)),
      tags: Array.isArray(j.tags) ? (j.tags as unknown[]).map(str).filter(Boolean) : [],
      postedAt: isoDate(j.publication_date),
    });
  });
}

async function fetchArbeitnow(): Promise<RawJob[]> {
  const data = await fetchJson<{ data?: Record<string, unknown>[] }>('https://www.arbeitnow.com/api/job-board-api', {
    timeoutMs: 30000,
  });
  return (data.data ?? []).map((j) => {
    const url = str(j.url);
    const remote = Boolean(j.remote);
    return base({
      source: 'arbeitnow',
      sourceName: 'Arbeitnow',
      externalId: str(j.slug),
      url,
      applyUrl: url,
      title: str(j.title),
      company: str(j.company_name),
      location: str(j.location),
      workplace: remote ? 'Remote' : '',
      employmentType: Array.isArray(j.job_types) ? (j.job_types as unknown[]).map(str).join(', ') : str(j.job_types),
      description: htmlToText(str(j.description)),
      tags: Array.isArray(j.tags) ? (j.tags as unknown[]).map(str).filter(Boolean) : [],
      postedAt: isoDate(j.created_at),
    });
  });
}

async function fetchRemoteOk(): Promise<RawJob[]> {
  const data = await fetchJson<Record<string, unknown>[]>('https://remoteok.com/api', { timeoutMs: 25000 });
  return data
    .filter((j) => j && typeof j === 'object' && (j.id || j.slug) && j.position)
    .map((j) => {
      const slug = str(j.slug);
      const url = str(j.url) || (slug ? `https://remoteok.com/remote-jobs/${slug}` : 'https://remoteok.com');
      const applyUrl = str(j.apply_url) || url;
      const salary =
        j.salary_min && j.salary_max
          ? `$${Number(j.salary_min).toLocaleString('en-US')}–$${Number(j.salary_max).toLocaleString('en-US')}`
          : '';
      return base({
        source: 'remoteok',
        sourceName: 'Remote OK',
        externalId: str(j.id) || slug,
        url,
        applyUrl,
        title: str(j.position),
        company: str(j.company),
        location: str(j.location) || 'Remote',
        workplace: 'Remote',
        employmentType: (Array.isArray(j.tags) ? (j.tags as unknown[]).map(str) : []).find((t) => /full.?time|part.?time|contract/i.test(t)) ?? '',
        salary,
        description: htmlToText(str(j.description)),
        tags: Array.isArray(j.tags) ? (j.tags as unknown[]).map(str).filter(Boolean) : [],
        postedAt: isoDate(j.date ?? j.epoch),
      });
    });
}

async function fetchJobicy(): Promise<RawJob[]> {
  const data = await fetchJson<{ jobs?: Record<string, unknown>[] }>('https://jobicy.com/api/v2/remote-jobs?count=50', {
    timeoutMs: 25000,
  });
  return (data.jobs ?? []).map((j) => {
    const url = str(j.url);
    const min = j.annualSalaryMin ? Number(j.annualSalaryMin) : 0;
    const max = j.annualSalaryMax ? Number(j.annualSalaryMax) : 0;
    const currency = str(j.salaryCurrency);
    const salary = min || max ? `${currency ? `${currency} ` : ''}${min ? min.toLocaleString('en-US') : '?'}–${max ? max.toLocaleString('en-US') : '?'}/yr` : '';
    return base({
      source: 'jobicy',
      sourceName: 'Jobicy',
      externalId: str(j.id),
      url,
      applyUrl: url,
      title: str(j.jobTitle),
      company: str(j.companyName),
      location: str(j.jobGeo) || 'Remote',
      workplace: 'Remote',
      employmentType: Array.isArray(j.jobType) ? (j.jobType as unknown[]).map(str).join(', ') : str(j.jobType),
      salary,
      description: htmlToText(str(j.jobDescription) || str(j.jobExcerpt)),
      tags: [
        ...(Array.isArray(j.jobIndustry) ? (j.jobIndustry as unknown[]).map(str) : []),
        ...(Array.isArray(j.jobLevel) ? (j.jobLevel as unknown[]).map(str) : []),
      ].filter(Boolean),
      postedAt: isoDate(j.pubDate),
    });
  });
}

async function fetchGreenhouse(token: string): Promise<RawJob[]> {
  const data = await fetchJson<{ jobs?: Record<string, unknown>[] }>(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`,
    { timeoutMs: 45000 },
  );
  return (data.jobs ?? []).map((j) => {
    const id = str(j.id);
    const location = str((j.location as Record<string, unknown> | undefined)?.name);
    const title = str(j.title);
    const content = htmlToText(str(j.content));
    const isRemote = /\bremote\b/i.test(location) || /\bremote\b/i.test(title);
    const offices = Array.isArray(j.offices) ? (j.offices as Record<string, unknown>[]).map((o) => str(o.name)) : [];
    const departments = Array.isArray(j.departments) ? (j.departments as Record<string, unknown>[]).map((d) => str(d.name)) : [];
    const metadata = Array.isArray(j.metadata)
      ? (j.metadata as { value?: unknown }[]).map((m) => (m.value == null ? '' : str(m.value))).filter(Boolean)
      : [];
    return base({
      source: 'greenhouse',
      sourceName: `Greenhouse · ${token}`,
      externalId: `${token}:${id}`,
      url: str(j.absolute_url) || `https://job-boards.greenhouse.io/${token}/jobs/${id}`,
      applyUrl: `https://job-boards.greenhouse.io/${encodeURIComponent(token)}/jobs/${encodeURIComponent(id)}`,
      ats: 'greenhouse',
      title,
      company: str(j.company_name) || token,
      location,
      workplace: isRemote ? 'Remote' : '',
      salary: metadata.find((m) => /[$€£₹]|salary|compensation/i.test(m)) ?? '',
      description: content,
      tags: [...departments, ...offices].filter(Boolean),
      postedAt: isoDate(j.first_published ?? j.updated_at),
    });
  });
}

async function fetchLever(token: string): Promise<RawJob[]> {
  const data = await fetchJson<Record<string, unknown>[]>(
    `https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`,
    { timeoutMs: 25000 },
  );
  return (Array.isArray(data) ? data : []).map((j) => {
    const cats = (j.categories ?? {}) as Record<string, unknown>;
    const lists = Array.isArray(j.lists) ? (j.lists as Record<string, unknown>[]) : [];
    const description = [
      str(j.descriptionPlain),
      ...lists.map((l) => `${str(l.text)}\n${htmlToText(str(l.content))}`),
      str(j.additionalPlain),
    ]
      .filter(Boolean)
      .join('\n\n');
    const hosted = str(j.hostedUrl);
    const apply = str(j.applyUrl) || `${hosted}/apply`;
    const workplace = str(j.workplaceType);
    const salaryObj = (j.salaryRange ?? {}) as Record<string, unknown>;
    const min = Number(salaryObj.min ?? 0);
    const max = Number(salaryObj.max ?? 0);
    const salary = min || max ? `${str(salaryObj.currency)} ${min ? min.toLocaleString('en-US') : '?'}–${max ? max.toLocaleString('en-US') : '?'} ${str(salaryObj.interval)}`.trim() : '';
    return base({
      source: 'lever',
      sourceName: `Lever · ${token}`,
      externalId: `${token}:${str(j.id)}`,
      url: hosted,
      applyUrl: apply,
      ats: 'lever',
      title: str(j.text),
      company: token,
      location: str(cats.location) || (Array.isArray(cats.allLocations) ? (cats.allLocations as unknown[]).map(str).join(', ') : ''),
      workplace: workplace ? workplace.charAt(0).toUpperCase() + workplace.slice(1) : '',
      employmentType: str(cats.commitment),
      salary,
      description,
      tags: [str(cats.team), str(cats.department)].filter(Boolean),
      postedAt: isoDate(j.createdAt),
    });
  });
}

async function fetchAshby(token: string): Promise<RawJob[]> {
  const data = await fetchJson<{ jobs?: Record<string, unknown>[] }>(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`,
    { timeoutMs: 30000 },
  );
  return (data.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const jobUrl = str(j.jobUrl) || `https://jobs.ashbyhq.com/${token}/${str(j.id)}`;
      const applyUrl = str(j.applyUrl) || `${jobUrl.replace(/\/$/, '')}/application`;
      const comp = (j.compensation ?? {}) as Record<string, unknown>;
      const tiers = Array.isArray(comp.compensationTiers) ? (comp.compensationTiers as Record<string, unknown>[]) : [];
      const tierSummary = str(comp.compensationTierSummary) || tiers.map((t) => str(t.tierSummary) || str(t.compensationTierSummary)).filter(Boolean).join('; ');
      const remote = Boolean(j.isRemote) || /remote/i.test(str(j.workplaceType));
      return base({
        source: 'ashby',
        sourceName: `Ashby · ${token}`,
        externalId: `${token}:${str(j.id)}`,
        url: jobUrl,
        applyUrl,
        ats: 'ashby',
        title: str(j.title),
        company: token,
        location: str(j.location),
        workplace: str(j.workplaceType) || (remote ? 'Remote' : ''),
        employmentType: str(j.employmentType).replace(/([a-z])([A-Z])/g, '$1 $2'),
        salary: tierSummary,
        description: htmlToText(str(j.descriptionHtml)),
        tags: [str(j.department), str(j.team)].filter(Boolean),
        postedAt: isoDate(j.publishedAt),
      });
    });
}

async function fetchAdzuna(src: Settings['sources']['adzuna'], titles: string[]): Promise<RawJob[]> {
  const what = src.what.trim() || titles.slice(0, 2).join(' ');
  const params = new URLSearchParams({
    app_id: src.appId,
    app_key: src.appKey,
    results_per_page: '50',
    'content-type': 'application/json',
  });
  if (what) params.set('what', what);
  if (src.where.trim()) params.set('where', src.where.trim());
  const data = await fetchJson<{ results?: Record<string, unknown>[] }>(
    `https://api.adzuna.com/v1/api/jobs/${encodeURIComponent(src.country)}/search/1?${params.toString()}`,
    { timeoutMs: 25000 },
  );
  return (data.results ?? []).map((j) => {
    const company = (j.company ?? {}) as Record<string, unknown>;
    const location = (j.location ?? {}) as Record<string, unknown>;
    const redirect = str(j.redirect_url);
    const min = Number(j.salary_min ?? 0);
    const max = Number(j.salary_max ?? 0);
    return base({
      source: 'adzuna',
      sourceName: 'Adzuna',
      externalId: str(j.id),
      url: redirect,
      applyUrl: redirect,
      title: str(j.title),
      company: str(company.display_name),
      location: str(location.display_name),
      workplace: /\bremote\b/i.test(str(location.display_name) + str(j.title)) ? 'Remote' : '',
      employmentType: [str(j.contract_time), str(j.contract_type)].filter(Boolean).join(', ').replace(/_/g, ' '),
      salary: min || max ? `${min ? Math.round(min).toLocaleString('en-US') : '?'}–${max ? Math.round(max).toLocaleString('en-US') : '?'}` : '',
      description: htmlToText(str(j.description)),
      tags: [str(j.category)].filter(Boolean),
      postedAt: isoDate(j.created),
    });
  });
}

/* ----------------------------- India job boards ---------------------------- */

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Convert text like "3 days ago" or "Just now" into an ISO timestamp. */
export function relativeToIso(text: string): string {
  const t = text.toLowerCase();
  const m = t.match(/(\d+)\s*(minute|hour|day|week|month)s?\s*ago/);
  if (m) {
    const n = Number(m[1]);
    const unitMs: Record<string, number> = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000, month: 2_592_000_000 };
    return new Date(Date.now() - n * unitMs[m[2]]).toISOString();
  }
  if (/just now|today|few minutes|few seconds/.test(t)) return new Date().toISOString();
  if (/yesterday/.test(t)) return new Date(Date.now() - 86_400_000).toISOString();
  return '';
}

function firstText(html: string, re: RegExp): string {
  const m = html.match(re);
  return m ? normalizeWhitespace(htmlToText(m[1] ?? '')) : '';
}

/** LinkedIn public (guest) job search for India, with short descriptions. */
export async function parseLinkedInCards(html: string): Promise<RawJob[]> {
  const blocks = html.split(/<li[\s>]/).filter((b) => b.includes('base-search-card'));
  const out: RawJob[] = [];
  for (const b of blocks) {
    const id = b.match(/data-entity-urn="urn:li:jobPosting:(\d+)"/)?.[1];
    if (!id) continue;
    const link = b.match(/href="(https?:\/\/[a-z.]*linkedin\.com\/jobs\/view\/[^"?]+)/)?.[1];
    const title = firstText(b, /class="base-search-card__title"[^>]*>([\s\S]*?)<\/h3>/);
    const company = firstText(b, /class="base-search-card__subtitle"[^>]*>([\s\S]*?)<\/h4>/);
    const location = firstText(b, /class="job-search-card__location">([\s\S]*?)<\/span>/);
    const posted = b.match(/<time[^>]*datetime="([^"]+)"/)?.[1] ?? '';
    if (!title || !company) continue;
    const url = link || `https://www.linkedin.com/jobs/view/${id}/`;
    out.push(
      base({
        source: 'linkedin',
        sourceName: 'LinkedIn Jobs',
        externalId: `li:${id}`,
        url,
        applyUrl: url,
        ats: 'external',
        title,
        company,
        location: location || 'India',
        workplace: /\bremote\b/i.test(location) ? 'Remote' : '',
        description: '',
        tags: [],
        postedAt: posted,
      }),
    );
  }
  return out;
}

function parseLinkedInDetail(html: string): { description: string; employmentType: string; seniority: string } {
  const start = html.indexOf('description__text');
  let description = '';
  if (start >= 0) {
    let end = html.indexOf('description__job-criteria', start);
    if (end < 0) end = html.indexOf('show-more-less-html__button', start);
    if (end < 0) end = Math.min(html.length, start + 40000);
    description = htmlToText(html.slice(start, end));
    description = description.replace(/^description__text[^>]*>\s*/i, '').slice(0, 12000);
  }
  const criteria: Record<string, string> = {};
  const critRe = /description__job-criteria-subheader[^>]*>\s*([^<]+?)\s*<\/h3>[\s\S]*?description__job-criteria-text[^>]*>\s*([^<]+?)\s*<\/span>/g;
  for (const m of html.matchAll(critRe)) criteria[m[1].toLowerCase()] = normalizeWhitespace(htmlToText(m[2]));
  return {
    description,
    employmentType: criteria['employment type'] ?? '',
    seniority: criteria['seniority level'] ?? '',
  };
}

async function fetchLinkedIn(titles: string[], maxAgeDays: number): Promise<RawJob[]> {
  const queries = searchQueries(titles, 4);
  if (!queries.length) return [];
  const seen = new Map<string, RawJob>();
  const seconds = Math.max(86400, Math.min(maxAgeDays, 60) * 86400);
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    for (const start of [0, 10, 20]) {
      const params = new URLSearchParams({
        keywords: title,
        location: 'India',
        start: String(start),
        f_TPR: `r${seconds}`,
      });
      try {
        const html = await fetchText(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params.toString()}`, {
          timeoutMs: 25000,
          headers: BROWSER_HEADERS,
        });
        const jobs = await parseLinkedInCards(html);
        for (const job of jobs) if (!seen.has(job.externalId)) seen.set(job.externalId, job);
      } catch (err) {
        failures++;
        lastError = err;
      }
      await sleep(450);
    }
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('LinkedIn did not return results.');

  // Fetch the short description so matching can use the real skills. LinkedIn rate-limits
  // this endpoint, so keep it gentle: a limited number of cards, one at a time, and
  // fetch the cards closest to the user's target titles first.
  const list = Array.from(seen.values());
  const targetWords = new Set(queries.flatMap((q) => q.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)));
  const relevance = (job: RawJob) =>
    job.title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => targetWords.has(w)).length;
  const ordered = [...list].sort((a, b) => relevance(b) - relevance(a));
  const detailCap = Math.min(ordered.length, 20);
  let throttled = false;
  let consecutiveFails = 0;
  for (let i = 0; i < detailCap && !throttled; i++) {
    const job = ordered[i];
    const id = job.externalId.replace(/^li:/, '');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const html = await fetchText(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${encodeURIComponent(id)}`, {
          timeoutMs: 15000,
          headers: BROWSER_HEADERS,
        });
        const detail = parseLinkedInDetail(html);
        job.description = detail.description;
        job.employmentType = detail.employmentType;
        job.tags = [detail.seniority, detail.employmentType].filter(Boolean);
        consecutiveFails = 0;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        consecutiveFails++;
        if (/429|too many/i.test(msg)) {
          if (attempt === 0) {
            await sleep(6000);
            continue;
          }
          throttled = true;
        }
        break;
      }
    }
    if (consecutiveFails >= 3) break;
    await sleep(600);
  }
  return list;
}

/** Instahyre public job search API (Indian tech roles). */
async function fetchInstahyre(titles: string[]): Promise<RawJob[]> {
  const queries = searchQueries(titles, 4);
  if (!queries.length) return [];
  const seen = new Map<string, RawJob>();
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    for (const offset of [0, 20]) {
      const params = new URLSearchParams({
        company_size: '0',
        isLandingPage: 'true',
        job_type: '0',
        limit: '20',
        offset: String(offset),
        skills: title,
      });
      try {
        const data = await fetchJson<{ objects?: Record<string, unknown>[] }>(
          `https://www.instahyre.com/api/v1/candidate_opportunities/job_search?${params.toString()}`,
          { timeoutMs: 25000, headers: { ...BROWSER_HEADERS, Accept: 'application/json' } },
        );
        for (const j of data.objects ?? []) {
          const id = str(j.id);
          const jobTitle = str(j.title) || str(j.candidate_title);
          const employer = (j.employer ?? {}) as Record<string, unknown>;
          const company = str(employer.company_name);
          const locations = str(j.locations);
          const keywords = Array.isArray(j.keywords) ? (j.keywords as unknown[]).map(str).filter(Boolean) : [];
          if (!id || !jobTitle || !company) continue;
          const url = str(j.public_url) || `https://www.instahyre.com/job-${id}/`;
          const remote = /work from home|remote|anywhere/i.test(locations);
          const externalId = `ih:${id}`;
          if (seen.has(externalId)) continue;
          seen.set(
            externalId,
            base({
              source: 'instahyre',
              sourceName: 'Instahyre',
              externalId,
              url,
              applyUrl: url,
              ats: 'external',
              title: jobTitle,
              company,
              location: locations || 'India',
              workplace: remote ? 'Remote' : '',
              description: `${jobTitle} at ${company}. Location: ${locations || 'India'}. Skills: ${keywords.join(', ')}.`,
              tags: keywords.slice(0, 20),
            }),
          );
        }
      } catch (err) {
        failures++;
        lastError = err;
      }
      await sleep(200);
    }
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('Instahyre did not return results.');
  return Array.from(seen.values());
}

/** Pull the full job description from a Shine job page. */
export function parseShineDetail(html: string): string {
  const marker = 'collapsible-jd-body_body__';
  const start = html.indexOf(marker);
  if (start < 0) return '';
  const from = html.indexOf('>', start) + 1;
  let end = html.indexOf('job-description-page_', from);
  if (end < 0 || end - from > 20000) end = Math.min(html.length, from + 12000);
  const text = htmlToText(html.slice(from, end));
  return text.replace(/\s*Job Description\s*$/i, '').trim().slice(0, 12000);
}

/** Shine.com job search pages (HTML), with full descriptions for cards that fit the target titles. */
async function fetchShine(titles: string[]): Promise<RawJob[]> {
  const queries = searchQueries(titles, 4);
  if (!queries.length) return [];
  const seen = new Map<string, RawJob>();
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    const slug = slugify(title);
    if (!slug) continue;
    for (const page of [1, 2]) {
      const url = `https://www.shine.com/job-search/${slug}-jobs${page > 1 ? `-${page}` : ''}`;
      try {
        const html = await fetchText(url, { timeoutMs: 25000, headers: BROWSER_HEADERS });
        const blocks = html.split(/<article class="result-card_/).slice(1);
        for (const b of blocks) {
          const jobUrl = b.match(/itemProp="url" content="([^"]+)"/)?.[1];
          const titleText = firstText(b, /class="result-card_role__[^"]*"[^>]*>([\s\S]*?)<\/h2>/);
          const company = firstText(b, /class="result-card_company__[^"]*">([^<]+)<\/span>/);
          if (!titleText || !company) continue;
          const metas = Array.from(b.matchAll(/class="result-card_meta-text__[^"]*">([^<]+)<\/span>/g)).map((m) => normalizeWhitespace(m[1]));
          const experience = metas.find((m) => /yrs?\b|years?|fresher|experience/i.test(m)) ?? '';
          const salary = metas.find((m) => /₹|rs\.?|lpa|lakh|disclosed|\/yr/i.test(m) && m !== experience) ?? '';
          const location = metas.find((m) => m !== experience && m !== salary) ?? '';
          const skills = Array.from(b.matchAll(/class="result-card_skills-item__[^"]*">([\s\S]*?)<\/span>/g))
            .map((m) => normalizeWhitespace(htmlToText(m[1]).replace(/^·\s*/, '')))
            .filter(Boolean);
          const posted = b.match(/class="result-card_posted__[^"]*">([^<]+)<\/span>/)?.[1] ?? '';
          const finalUrl = (jobUrl || '').replace(/\?.*$/, '');
          const id = finalUrl.match(/\/(\d+)$/)?.[1] ?? `${slug}-${company}-${titleText}`;
          const externalId = `shine:${id}`;
          if (seen.has(externalId)) continue;
          seen.set(
            externalId,
            base({
              source: 'shine',
              sourceName: 'Shine',
              externalId,
              url: finalUrl,
              applyUrl: finalUrl,
              ats: 'external',
              title: titleText,
              company,
              location: location || 'India',
              workplace: /remote|work from home/i.test(`${location} ${titleText}`) ? 'Remote' : '',
              employmentType: /remote|work from home/i.test(`${location} ${titleText}`) ? 'Remote' : '',
              salary: salary && !/not disclosed/i.test(salary) ? salary : '',
              description: [
                `${titleText} at ${company}.`,
                experience ? `Experience: ${experience}.` : '',
                location ? `Location: ${location}.` : '',
                skills.length ? `Skills: ${skills.join(', ')}.` : '',
              ]
                .filter(Boolean)
                .join(' '),
              tags: skills.slice(0, 20),
              postedAt: relativeToIso(posted),
            }),
          );
        }
      } catch (err) {
        failures++;
        lastError = err;
      }
      await sleep(200);
    }
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('Shine did not return results.');

  // Shine search cards list only a few skills. Open the most relevant cards to get the real
  // description, so the experience filter and match score use the full posting.
  const list = Array.from(seen.values());
  const targetWords = new Set(queries.flatMap((q) => q.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)));
  const relevant = list
    .map((job) => ({
      job,
      hits: job.title
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => targetWords.has(w)).length,
    }))
    .filter((x) => x.hits >= Math.max(2, Math.ceil(targetWords.size / 2)))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 16);
  for (const { job } of relevant) {
    if (!job.url || !/^https:\/\/www\.shine\.com\/jobs\//.test(job.url)) continue;
    try {
      const html = await fetchText(job.url, { timeoutMs: 20000, headers: BROWSER_HEADERS });
      const detail = parseShineDetail(html);
      if (detail.length > 60) job.description = detail;
    } catch {
      // Keep the search card text when the detail page does not load.
    }
    await sleep(350);
  }
  return list;
}

/** Internshala fresher & early-career job listings (HTML). */
async function fetchInternshala(titles: string[]): Promise<RawJob[]> {
  const queries = searchQueries(titles, 4);
  if (!queries.length) return [];
  const seen = new Map<string, RawJob>();
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    const slug = slugify(title);
    if (!slug) continue;
    try {
      const html = await fetchText(`https://internshala.com/jobs/${slug}-jobs/`, {
        timeoutMs: 25000,
        headers: BROWSER_HEADERS,
      });
      const blocks = html.split(/<div class="container-fluid individual_internship/).slice(1);
      for (const b of blocks) {
        const id = b.match(/internshipId="(\d+)"/)?.[1] ?? b.match(/individual_internship_(\d+)/)?.[1];
        const href = b.match(/data-href='([^']+)'/)?.[1] ?? b.match(/class="job-title-href"[^>]*href="([^"]+)"/)?.[1];
        const titleText = firstText(b, /class="job-title-href"[^>]*>([^<]+)<\/a>/);
        const company = firstText(b, /class="company-name">\s*([^<]+)/);
        if (!id || !titleText || !company) continue;
        const externalId = `is:${id}`;
        if (seen.has(externalId)) continue;
        const text = htmlToText(b);
        const locMatch = b.match(/class="row-1-item\s+locations">([\s\S]*?)<\/p>/);
        const location =
          (locMatch ? htmlToText(locMatch[1]).replace(/\s*,\s*/g, ', ').replace(/, $/, '') : '') || 'India';
        const salary = firstText(b, /class="desktop">\s*([^<]+)<\/span>/);
        const posted = relativeToIso(text);
        const url = `https://internshala.com${href ?? ''}`;
        if (!href) continue;
        seen.set(
          externalId,
          base({
            source: 'internshala',
            sourceName: 'Internshala',
            externalId,
            url,
            applyUrl: url,
            ats: 'external',
            title: titleText,
            company,
            location: /work from home|remote/i.test(location) ? 'Remote' : location,
            workplace: /work from home|remote/i.test(location) ? 'Remote' : '',
            salary: salary.replace(/\s*\/year$/i, ''),
            description: text.slice(0, 8000),
            tags: [],
            postedAt: posted,
          }),
        );
      }
    } catch (err) {
      failures++;
      lastError = err;
    }
    await sleep(200);
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('Internshala did not return results.');
  return Array.from(seen.values());
}

/* ------------------------- extra India boards and ATS ------------------------ */

function webToRaw(p: WebPosting): RawJob {
  return base({
    source: p.source,
    sourceName: p.sourceName,
    externalId: p.key,
    url: p.url,
    applyUrl: p.applyUrl,
    ats: p.ats,
    title: p.title,
    company: p.company,
    location: p.location,
    workplace: p.workplace,
    employmentType: p.employmentType,
    salary: p.salary,
    description: p.description,
    tags: p.tags,
    postedAt: p.postedAt,
  });
}

async function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

async function fetchGzipText(url: string, timeoutMs = 35000): Promise<string> {
  const res = await fetch(url, {
    headers: { ...BROWSER_HEADERS, Accept: 'application/xml,text/xml,application/x-gzip,*/*' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const buf = Buffer.from(await res.arrayBuffer());
  try {
    return gunzipSync(buf).toString('utf8');
  } catch {
    return buf.toString('utf8');
  }
}

/** Foundit (Monster India) public search API. */
async function fetchFoundit(src: Settings['sources']['foundit'], titles: string[]): Promise<RawJob[]> {
  if (!src) return [];
  const queries = searchQueries(titles, 4);
  const seen = new Map<string, RawJob>();
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    try {
      const params = new URLSearchParams({ query: title, locations: 'India', pageNo: '1' });
      const data = await fetchJson<{ jobSearchResponse?: { data?: Record<string, unknown>[] } }>(
        `https://www.foundit.in/middleware/jobsearch?${params.toString()}`,
        {
          timeoutMs: 25000,
          headers: {
            ...BROWSER_HEADERS,
            Accept: 'application/json',
            Referer: 'https://www.foundit.in/srp/results?query=' + encodeURIComponent(title),
          },
        },
      );
      for (const j of data.jobSearchResponse?.data ?? []) {
        const id = str(j.jobId) || str(j.id);
        const jobTitle = str(j.title);
        const company = str(j.companyName);
        if (!id || !jobTitle) continue;
        const externalId = `fd:${id}`;
        if (seen.has(externalId)) continue;
        const jd = str(j.seoJdUrl) || str(j.jdUrl);
        const url = jd ? (jd.startsWith('http') ? jd : `https://www.foundit.in${jd}`) : str(j.redirectUrl);
        const loc = str(j.locations) || 'India';
        const exp = str(j.exp);
        const salary = (() => {
          const s = str(j.salary);
          if (s && !/^0\s*-\s*0/.test(s)) return s;
          const min = Number((j.minimumSalary as Record<string, unknown> | undefined)?.absoluteValue ?? 0);
          const max = Number((j.maximumSalary as Record<string, unknown> | undefined)?.absoluteValue ?? 0);
          if (!min && !max) return '';
          return `₹${min ? min.toLocaleString('en-IN') : '?'}–${max ? max.toLocaleString('en-IN') : '?'}`;
        })();
        const skills = str(j.skills)
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
          .slice(0, 20);
        const types = Array.isArray(j.employmentTypes) ? (j.employmentTypes as unknown[]).map(str).filter(Boolean) : [];
        const description = [
          `${jobTitle} at ${company || 'the company'}.`,
          `Location: ${loc}.`,
          exp ? `Experience: ${exp}.` : '',
          types.length ? `Type: ${types.join(', ')}.` : '',
          skills.length ? `Skills: ${skills.join(', ')}.` : '',
          salary ? `Salary: ${salary}.` : '',
        ]
          .filter(Boolean)
          .join(' ');
        seen.set(
          externalId,
          base({
            source: 'foundit',
            sourceName: 'Foundit',
            externalId,
            url,
            applyUrl: url,
            ats: 'external',
            title: jobTitle,
            company,
            location: loc,
            workplace: /remote|work from home|wfh/i.test(`${loc} ${jobTitle}`) ? 'Remote' : '',
            employmentType: types.join(', '),
            salary,
            description,
            tags: skills,
            postedAt: isoDate(j.createdAt),
          }),
        );
      }
    } catch (err) {
      failures++;
      lastError = err;
    }
    await sleep(250);
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('Foundit did not return results.');
  return Array.from(seen.values());
}

/** Workable public job search (company careers hosted by Workable). */
async function fetchWorkable(titles: string[]): Promise<RawJob[]> {
  const queries = searchQueries(titles, 4);
  const seen = new Map<string, RawJob>();
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    try {
      const params = new URLSearchParams({ query: title, location: 'India' });
      const data = await fetchJson<{ jobs?: Record<string, unknown>[] }>(
        `https://jobs.workable.com/api/v1/jobs?${params.toString()}`,
        { timeoutMs: 25000, headers: { ...BROWSER_HEADERS, Accept: 'application/json' } },
      );
      for (const j of data.jobs ?? []) {
        const id = str(j.id);
        const jobTitle = str(j.title);
        const company = str((j.company as Record<string, unknown> | undefined)?.title);
        const url = str(j.url);
        if (!id || !jobTitle || !url) continue;
        const externalId = `wk:${id}`;
        if (seen.has(externalId)) continue;
        const locObj = (j.location ?? {}) as Record<string, unknown>;
        const location = [str(locObj.city), str(locObj.subregion), str(locObj.countryName)].filter(Boolean).join(', ') || 'India';
        const workplaceRaw = str(j.workplace).toLowerCase();
        const workplace = workplaceRaw === 'remote' ? 'Remote' : workplaceRaw === 'hybrid' ? 'Hybrid' : '';
        const desc = [str(j.description), str(j.requirementsSection), str(j.benefitsSection)].filter(Boolean).join('\n');
        const tags = (Array.isArray(j.locations) ? (j.locations as unknown[]).map(str) : []).filter((t) => t && t !== 'TELECOMMUTE');
        seen.set(
          externalId,
          base({
            source: 'workable',
            sourceName: 'Workable',
            externalId,
            url,
            applyUrl: url,
            ats: 'external',
            title: jobTitle,
            company,
            location: workplace === 'Remote' && !locObj.city ? `Remote, ${location}` : location,
            workplace,
            employmentType: str(j.employmentType),
            description: htmlToText(desc),
            tags,
            postedAt: isoDate(j.created),
          }),
        );
      }
    } catch (err) {
      failures++;
      lastError = err;
    }
    await sleep(200);
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('Workable did not return results.');
  return Array.from(seen.values());
}

/** Workable jobs for one company account (from a company career page link). */
async function fetchWorkableAccount(token: string): Promise<RawJob[]> {
  const data = await fetchJson<{ name?: string; jobs?: Record<string, unknown>[] }>(
    `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(token)}?details=true`,
    { timeoutMs: 25000, headers: { ...BROWSER_HEADERS, Accept: 'application/json' } },
  );
  const company = str(data.name) || humanizeSlug(token);
  return (data.jobs ?? []).map((j) => {
    const id = str(j.shortcode) || str(j.id);
    const url = str(j.url) || str(j.application_url) || `https://apply.workable.com/${token}/j/${id}/`;
    const loc = [str(j.city), str(j.state), str(j.country)].filter(Boolean).join(', ') || str(j.location);
    const workplace = /remote/i.test(str(j.telecommuting) === 'true' ? 'Remote' : str(j.workplace));
    return base({
      source: 'workable',
      sourceName: `Workable · ${token}`,
      externalId: `wk:${id}`,
      url,
      applyUrl: url,
      ats: 'external',
      title: str(j.title),
      company,
      location: loc,
      workplace: workplace ? 'Remote' : '',
      employmentType: str(j.employment_type) || str(j.type),
      description: htmlToText([str(j.description), str(j.requirements), str(j.benefits)].filter(Boolean).join('\n')),
      tags: Array.isArray(j.skills) ? (j.skills as unknown[]).map(str).filter(Boolean) : [],
      postedAt: isoDate(j.published_on ?? j.created_at),
    });
  });
}

/** Cutshort public search pages (Next.js data) plus full descriptions on job pages. */
async function fetchCutshort(titles: string[]): Promise<RawJob[]> {
  const queries = searchQueries(titles, 4);
  const seen = new Map<string, RawJob>();
  const rawCards = new Map<string, Record<string, unknown>>();
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    const slug = slugify(title);
    if (!slug) continue;
    try {
      const html = await fetchText(`https://cutshort.io/jobs/${slug}-jobs`, { timeoutMs: 25000, headers: BROWSER_HEADERS });
      const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!match) continue;
      const data = JSON.parse(match[1]) as {
        props?: { pageProps?: { dehydratedState?: { queries?: { state?: { data?: { data?: { pageData?: { jobs?: Record<string, unknown>[] } } } } }[] } } };
      };
      const queriesData = data.props?.pageProps?.dehydratedState?.queries ?? [];
      const jobs = queriesData.flatMap((q) => q.state?.data?.data?.pageData?.jobs ?? []);
      for (const j of jobs) {
        const id = str(j._id);
        const jobTitle = str(j.headline);
        const companyObj = (j.companyDetails ?? {}) as Record<string, unknown>;
        const company = str(companyObj.name);
        const url = str(j.publicUrl);
        if (!id || !jobTitle || !company || !url) continue;
        const externalId = `cs:${id}`;
        if (seen.has(externalId)) continue;
        rawCards.set(externalId, j);
        const locations = Array.isArray(j.locations) ? (j.locations as unknown[]).map(str).filter(Boolean) : [];
        const skills = Array.isArray(j.allSkills) ? (j.allSkills as unknown[]).map(str).filter(Boolean) : [];
        const remoteType = str(j.remoteType).toLowerCase();
        const exp = j.expRange && typeof j.expRange === 'object' ? (j.expRange as Record<string, unknown>) : null;
        const expText = exp ? `${str(exp.min) || '0'}-${str(exp.max) || '?'} years` : '';
        const salary = str(j.salaryRangeText);
        const description = [
          `${jobTitle} at ${company}.`,
          locations.length ? `Location: ${locations.join(', ')}.` : '',
          expText ? `Experience: ${expText}.` : '',
          skills.length ? `Skills: ${skills.join(', ')}.` : '',
          htmlToText(str(j.sanitizedComment)),
        ]
          .filter(Boolean)
          .join(' ');
        seen.set(
          externalId,
          base({
            source: 'cutshort',
            sourceName: 'Cutshort',
            externalId,
            url,
            applyUrl: url,
            ats: 'external',
            title: jobTitle,
            company,
            location: locations.join(', ') || 'India',
            workplace: remoteType.includes('remote') ? 'Remote' : remoteType.includes('hybrid') ? 'Hybrid' : '',
            employmentType: '',
            salary,
            description,
            tags: skills.slice(0, 20),
            postedAt: isoDate(j.createdAt ?? j.publishedAt),
          }),
        );
      }
    } catch (err) {
      failures++;
      lastError = err;
    }
    await sleep(250);
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('Cutshort did not return results.');

  // Open the most relevant cards for the real description (cap 10 to stay polite).
  const targetWords = new Set(queries.flatMap((q) => q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)));
  const relevant = Array.from(seen.values())
    .map((job) => ({
      job,
      hits: job.title
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => targetWords.has(w)).length,
    }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 10);
  for (const { job } of relevant) {
    try {
      const html = await fetchText(job.url, { timeoutMs: 20000, headers: BROWSER_HEADERS });
      const postings = postingsFromHtml(html, job.url, 'cutshort', 'Cutshort');
      const detail = postings[0];
      if (detail) {
        if (detail.description) job.description = detail.description;
        if (detail.postedAt) job.postedAt = detail.postedAt;
        if (detail.employmentType) job.employmentType = detail.employmentType;
        if (detail.salary) job.salary = detail.salary;
        if (detail.tags.length) job.tags = Array.from(new Set([...job.tags, ...detail.tags])).slice(0, 20);
      }
    } catch {
      // Keep card data when the detail page does not load.
    }
    await sleep(250);
  }
  return Array.from(seen.values());
}

/** Apna public job search (Next.js server data) plus job page descriptions. */
async function fetchApna(titles: string[]): Promise<RawJob[]> {
  const queries = searchQueries(titles, 4);
  const seen = new Map<string, RawJob>();
  let failures = 0;
  let lastError: unknown = null;
  for (const title of queries) {
    try {
      const html = await fetchText(`https://apna.co/jobs?search=${encodeURIComponent(title)}`, {
        timeoutMs: 25000,
        headers: BROWSER_HEADERS,
      });
      const chunks = Array.from(html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)).map((m) => {
        try {
          return JSON.parse(`"${m[1]}"`) as string;
        } catch {
          return '';
        }
      });
      const payload = chunks.join('');
      const marker = payload.indexOf('"initialSSRJobFeedData":');
      if (marker < 0) continue;
      const keyIdx = payload.indexOf('"jobsList":', marker);
      if (keyIdx < 0) continue;
      const start = payload.indexOf('[', keyIdx);
      if (start < 0) continue;
      let depth = 0;
      let inString = false;
      let escape = false;
      let end = -1;
      for (let i = start; i < payload.length; i++) {
        const c = payload[i];
        if (inString) {
          if (escape) escape = false;
          else if (c === '\\') escape = true;
          else if (c === '"') inString = false;
          continue;
        }
        if (c === '"') inString = true;
        else if (c === '[') depth++;
        else if (c === ']') {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end < 0) continue;
      const list = JSON.parse(payload.slice(start, end + 1)) as { data?: Record<string, unknown> }[];
      for (const item of list) {
        const d = item?.data;
        if (!d) continue;
        const id = str(d.jobID);
        const jobTitle = str(d.jobTitle);
        const org = (d.jobOrganisationDetails ?? {}) as Record<string, unknown>;
        const company = str(org.organisationName);
        const publicUrl = str(d.jobPublicURL);
        if (!id || !jobTitle || !company || !publicUrl) continue;
        const externalId = `ap:${id}`;
        if (seen.has(externalId)) continue;
        const url = `https://apna.co${publicUrl}`;
        const tags = (Array.isArray(d.jobUITags) ? (d.jobUITags as Record<string, unknown>[]) : [])
          .map((t) => str(t.tagLabel))
          .filter(Boolean);
        const salaryObj = (d.jobSalaryRangeDetails ?? {}) as Record<string, unknown>;
        const min = Number(salaryObj.salaryMin ?? 0);
        const max = Number(salaryObj.salaryMax ?? 0);
        const salary = min || max ? `₹${min ? Math.round(min).toLocaleString('en-IN') : '?'}–${max ? Math.round(max).toLocaleString('en-IN') : '?'}/month` : '';
        const location = str(d.jobCardAddress) || 'India';
        const tagText = tags.join(', ');
        seen.set(
          externalId,
          base({
            source: 'apna',
            sourceName: 'Apna',
            externalId,
            url,
            applyUrl: url,
            ats: 'external',
            title: jobTitle,
            company,
            location: /work from home|remote/i.test(`${tagText} ${location}`) ? 'Remote' : location,
            workplace: /work from home|remote/i.test(`${tagText} ${location}`) ? 'Remote' : '',
            employmentType: tags.find((t) => /full time|part time/i.test(t)) ?? '',
            salary,
            description: [`${jobTitle} at ${company}.`, `Location: ${location}.`, tagText ? `Details: ${tagText}.` : ''].filter(Boolean).join(' '),
            tags: tags.slice(0, 20),
          }),
        );
      }
    } catch (err) {
      failures++;
      lastError = err;
    }
    await sleep(250);
  }
  if (!seen.size && failures) throw lastError instanceof Error ? lastError : new Error('Apna did not return results.');

  const targetWords = new Set(queries.flatMap((q) => q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)));
  const relevant = Array.from(seen.values())
    .map((job) => ({
      job,
      hits: job.title
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => targetWords.has(w)).length,
    }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 8);
  for (const { job } of relevant) {
    const p = await fetchJobPosting(job.url, { source: 'apna', sourceName: 'Apna' }).catch(() => null);
    if (p) {
      if (p.description) job.description = p.description;
      if (p.postedAt) job.postedAt = p.postedAt;
      if (p.employmentType) job.employmentType = p.employmentType;
      if (p.salary) job.salary = p.salary;
    }
    await sleep(200);
  }
  return Array.from(seen.values());
}

/** Naukri job pages from Naukri's public sitemap. Company names come from Naukri's company sitemap. */
let naukriCompanyCache: Promise<Set<string>> | null = null;

const NAUKRI_LOCATION_SLUGS: [string, string][] = [
  ['new-delhi', 'New Delhi'],
  ['navi-mumbai', 'Navi Mumbai'],
  ['work-from-home', 'Remote'],
  ['all-areas', ''],
  ['bangalore', 'Bengaluru'],
  ['bengaluru', 'Bengaluru'],
  ['hyderabad', 'Hyderabad'],
  ['secunderabad', 'Secunderabad'],
  ['ahmedabad', 'Ahmedabad'],
  ['gandhinagar', 'Gandhinagar'],
  ['chandigarh', 'Chandigarh'],
  ['bhubaneswar', 'Bhubaneswar'],
  ['thiruvananthapuram', 'Thiruvananthapuram'],
  ['trivandrum', 'Thiruvananthapuram'],
  ['coimbatore', 'Coimbatore'],
  ['visakhapatnam', 'Visakhapatnam'],
  ['vadodara', 'Vadodara'],
  ['faridabad', 'Faridabad'],
  ['ghaziabad', 'Ghaziabad'],
  ['gurugram', 'Gurugram'],
  ['gurgaon', 'Gurugram'],
  ['mumbai', 'Mumbai'],
  ['chennai', 'Chennai'],
  ['kolkata', 'Kolkata'],
  ['jaipur', 'Jaipur'],
  ['indore', 'Indore'],
  ['mohali', 'Mohali'],
  ['lucknow', 'Lucknow'],
  ['dehradun', 'Dehradun'],
  ['bangalore', 'Bengaluru'],
  ['remote', 'Remote'],
  ['delhi', 'Delhi'],
  ['noida', 'Noida'],
  ['pune', 'Pune'],
  ['kochi', 'Kochi'],
  ['cochin', 'Kochi'],
  ['mysuru', 'Mysuru'],
  ['mysore', 'Mysuru'],
  ['nagpur', 'Nagpur'],
  ['surat', 'Surat'],
  ['bhopal', 'Bhopal'],
  ['patna', 'Patna'],
  ['ranchi', 'Ranchi'],
  ['guwahati', 'Guwahati'],
  ['kanpur', 'Kanpur'],
  ['goa', 'Goa'],
  ['panaji', 'Panaji'],
  ['india', ''],
];

function naukriCompanySlugs(): Promise<Set<string>> {
  if (!naukriCompanyCache) {
    naukriCompanyCache = (async () => {
      const out = new Set<string>();
      for (const name of ['jobByCompany-1.xml.gz', 'jobByCompany-2.xml.gz']) {
        try {
          const xml = await fetchGzipText(`https://www.naukri.com/sitemap/${name}`);
          for (const m of xml.matchAll(/naukri\.com\/([a-z0-9-]+)-jobs-careers-\d+/g)) out.add(m[1]);
        } catch {
          // A missing company sitemap only lowers the match rate.
        }
      }
      return out;
    })();
  }
  return naukriCompanyCache;
}

function parseNaukriUrl(url: string, companies: Set<string>): Partial<RawJob> | null {
  const m = url.match(/\/job-listings-([^/?#]+)$/);
  if (!m) return null;
  const slug = m[1];
  let core = slug;
  let expMin = '';
  let expMax = '';
  let jobId = '';
  const expMatch = slug.match(/^(.*)-(\d+)-to-(\d+)-years-(\d+)$/);
  if (expMatch) {
    core = expMatch[1];
    expMin = expMatch[2];
    expMax = expMatch[3];
    jobId = expMatch[4];
  } else {
    const idOnly = core.match(/^(.*)-(\d{6,})$/);
    if (idOnly) {
      core = idOnly[1];
      jobId = idOnly[2];
    }
  }
  if (!jobId) return null;
  // Strip known location phrases from the right.
  let rest = core;
  const locs: string[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const [token, label] of NAUKRI_LOCATION_SLUGS) {
      if (rest === token) break;
      if (rest.endsWith(`-${token}`)) {
        if (label && !locs.includes(label)) locs.unshift(label);
        rest = rest.slice(0, -(token.length + 1));
        changed = true;
        break;
      }
    }
  }
  const tokens = rest.split('-').filter(Boolean);
  if (tokens.length < 2) return null;
  // Find the longest company slug in the remaining title + company text.
  let best: { start: number; end: number } | null = null;
  for (let i = 1; i < tokens.length; i++) {
    let candidate = '';
    for (let j = i; j < tokens.length; j++) {
      candidate = candidate ? `${candidate}-${tokens[j]}` : tokens[j];
      if (companies.has(candidate)) {
        if (!best || j - i > best.end - best.start - 1) best = { start: i, end: j + 1 };
      }
    }
  }
  if (!best) {
    // Fallback for a company that is not in the sitemap list: use a company-like suffix near the end.
    const suffixes = new Set([
      'technologies',
      'technology',
      'solutions',
      'services',
      'consulting',
      'labs',
      'systems',
      'software',
      'infotech',
      'limited',
      'ltd',
      'private',
      'pvt',
      'india',
      'global',
      'group',
      'corporation',
      'company',
      'inc',
      'llp',
    ]);
    let suffixAt = -1;
    for (let k = tokens.length - 1; k >= 1; k--) {
      if (suffixes.has(tokens[k])) {
        suffixAt = k;
        break;
      }
    }
    if (suffixAt > 1) {
      best = { start: Math.max(1, suffixAt - 2), end: tokens.length };
    } else if (tokens.length >= 3) {
      best = { start: tokens.length - 2, end: tokens.length };
    }
  }
  if (!best) return null;
  const titleSlug = tokens.slice(0, best.start).join('-');
  const companySlug = tokens.slice(best.start).join('-');
  if (!titleSlug) return null;
  const title = humanizeSlug(titleSlug);
  const company = humanizeSlug(companySlug.replace(/-hiring-for-a-client$/i, ''));
  const location = locs.join(', ') || 'India';
  const description = [
    `${title} at ${company}.`,
    `Location: ${location}.`,
    expMin || expMax ? `Experience: ${expMin || '0'} to ${expMax || '?'} years.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return base({
    source: 'naukri',
    sourceName: 'Naukri',
    externalId: `nk:${jobId}`,
    url,
    applyUrl: url,
    ats: 'external',
    title,
    company,
    location,
    workplace: /remote|work from home/i.test(location) ? 'Remote' : '',
    description,
    tags: [],
    postedAt: '',
  });
}

async function fetchNaukri(titles: string[]): Promise<RawJob[]> {
  const titleSlugs = searchQueries(titles, 4).map((t) => slugify(t));
  const titleWords = Array.from(
    new Set(
      searchQueries(titles, 4)
        .flatMap((t) => slugify(t).split('-'))
        .filter((w) => w.length > 2),
    ),
  );
  if (!titleSlugs.length) return [];
  const companies = await naukriCompanySlugs();
  const sitemaps: string[] = [];
  try {
    const index = await fetchText('https://www.naukri.com/sitemap/incremental-jd-pages.xml', {
      timeoutMs: 25000,
      headers: BROWSER_HEADERS,
    });
    for (const m of index.matchAll(/<loc>([^<]+sitemap-latest-jd-pages-[^<]+)<\/loc>/g)) sitemaps.push(m[1]);
  } catch {
    // Fall back to the city sitemaps below.
  }
  const cityMaps = [
    'jobDescPagesBangalore.xml',
    'jobDescPagesMumbai-1.xml.gz',
    'jobDescPagesPune-1.xml.gz',
    'jobDescPagesDelhi.xml',
    'jobDescPagesNoida.xml',
    'jobDescPagesChennai-1.xml.gz',
    'jobDescPagesHyderabad-1.xml.gz',
    'jobDescPagesKolkata.xml',
  ].map((f) => `https://www.naukri.com/sitemap/${f}`);
  const allMaps = [...sitemaps.slice(0, 6), ...cityMaps];
  const seen = new Map<string, RawJob>();
  let ok = 0;
  let lastError: unknown = null;
  const queue = allMaps.slice();
  const worker = async () => {
    while (queue.length && seen.size < 90) {
      const url = queue.shift()!;
      try {
        const xml = await fetchGzipText(url);
        ok++;
        for (const m of xml.matchAll(/<loc>(https:\/\/www\.naukri\.com\/job-listings-[^<]+)<\/loc>/g)) {
          const jobUrl = m[1];
          const slug = jobUrl.slice(jobUrl.lastIndexOf('/job-listings-') + 'job-listings-'.length);
          const matchTitle = titleSlugs.some((ts) => ts && slug.includes(ts)) || titleWords.every((w) => `-${slug}-`.includes(`-${w}-`));
          if (!matchTitle) continue;
          const job = parseNaukriUrl(jobUrl, companies);
          if (!job || !job.externalId || seen.has(job.externalId)) continue;
          seen.set(job.externalId, job as RawJob);
          if (seen.size >= 90) break;
        }
      } catch (err) {
        lastError = err;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (!seen.size && ok === 0) throw lastError instanceof Error ? lastError : new Error('Naukri sitemap did not load.');
  return Array.from(seen.values());
}

/** SmartRecruiters company boards. */
async function fetchSmartRecruiters(token: string, titles: string[]): Promise<RawJob[]> {
  const data = await fetchJson<{ content?: Record<string, unknown>[] }>(
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(token)}/postings?limit=100`,
    { timeoutMs: 30000, headers: { ...BROWSER_HEADERS, Accept: 'application/json' } },
  );
  const targetWords = new Set(
    searchQueries(titles, 4)
      .flatMap((t) => t.toLowerCase().split(/[^a-z0-9]+/))
      .filter((w) => w.length > 2),
  );
  const india = (data.content ?? []).filter((p) => {
    const loc = (p.location ?? {}) as Record<string, unknown>;
    const full = str(loc.fullLocation);
    return str(loc.country).toLowerCase() === 'in' || /\bindia\b/i.test(full);
  });
  const queryPhrases = searchQueries(titles, 4).map((q) => q.toLowerCase());
  const strong = india.filter((p) => {
    const name = str(p.name).toLowerCase();
    if (queryPhrases.some((q) => name.includes(q))) return true;
    return targetWords.size > 0 && [...targetWords].every((w) => name.includes(w));
  });
  const ranked = (strong.length ? strong : india)
    .map((p) => ({
      p,
      hits: str(p.name)
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => targetWords.has(w)).length,
    }))
    .filter((x) => strong.length > 0 || x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 12);
  const out: RawJob[] = [];
  for (const { p } of ranked) {
    const id = str(p.id);
    if (!id) continue;
    const detail = await fetchSmartRecruitersDetail(token, id);
    const posting = smartRecruitersFromPosting(token, p, detail ?? undefined);
    if (posting) out.push(webToRaw(posting));
    await sleep(150);
  }
  return out;
}

/** Workday company boards (host/tenant/site). */
async function fetchWorkday(entry: string, titles: string[]): Promise<RawJob[]> {
  const parts = entry.split('/');
  if (parts.length < 3) return [];
  const [host, tenant, site] = parts;
  if (!/\.wd\d+\.myworkdayjobs\.com$/.test(host)) return [];
  const seen = new Map<string, RawJob>();
  const queries = searchQueries(titles, 2);
  for (const title of queries) {
    try {
      const data = await postJson<{ jobPostings?: Record<string, unknown>[] }>(
        `https://${host}/wday/cxs/${tenant}/${site}/jobs`,
        { appliedFacets: {}, limit: 20, offset: 0, searchText: `${title} India` },
      );
      for (const j of (data.jobPostings ?? []).slice(0, 12)) {
        const path = str(j.externalPath);
        if (!path) continue;
        const key = `wd:${tenant}:${site}:${path}`;
        if (seen.has(key)) continue;
        try {
          const detail = await fetchJson<{ jobPostingInfo?: Record<string, unknown>; hiringOrganization?: Record<string, unknown> }>(
            `https://${host}/wday/cxs/${tenant}/${site}${path}`,
            { timeoutMs: 20000, headers: { Accept: 'application/json' } },
          );
          const info = detail.jobPostingInfo;
          if (!info || !str(info.title)) continue;
          const loc = str(info.location) || str(j.locationsText);
          const remote = str(info.remoteType);
          const url = `https://${host}/${site}${path}`;
          seen.set(
            key,
            base({
              source: 'workday',
              sourceName: `Workday · ${humanizeSlug(tenant)}`,
              externalId: key,
              url,
              applyUrl: str(info.externalUrl) || url,
              ats: 'external',
              title: str(info.title),
              company:
                str(detail.hiringOrganization?.name).replace(/^\d+\s+/, '') || humanizeSlug(tenant),
              location: loc,
              workplace: /remote/i.test(remote) || /remote/i.test(loc) ? 'Remote' : '',
              employmentType: str(info.timeType),
              description: htmlToText(str(info.jobDescription)),
              tags: [str(info.jobReqId)].filter(Boolean),
              postedAt: isoDate(info.startDate ?? info.postedOn),
            }),
          );
        } catch {
          // Skip a posting whose detail does not load.
        }
        await sleep(150);
      }
    } catch {
      // Try the next title.
    }
  }
  return Array.from(seen.values());
}

function sourceForUrl(url: string): { source: string; sourceName: string } {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return { source: 'careers', sourceName: 'Company career site' };
  }
  if (host.includes('naukri.com')) return { source: 'naukri', sourceName: 'Naukri' };
  if (host.includes('linkedin.com')) return { source: 'linkedin', sourceName: 'LinkedIn Jobs' };
  if (host.includes('instahyre.com')) return { source: 'instahyre', sourceName: 'Instahyre' };
  if (host.includes('internshala.com')) return { source: 'internshala', sourceName: 'Internshala' };
  if (host.includes('shine.com')) return { source: 'shine', sourceName: 'Shine' };
  if (host.includes('indeed.')) return { source: 'indeed', sourceName: 'Indeed' };
  if (host.includes('foundit.in') || host.includes('monsterindia.com')) return { source: 'foundit', sourceName: 'Foundit' };
  if (host.includes('cutshort.io')) return { source: 'cutshort', sourceName: 'Cutshort' };
  if (host.includes('apna.co')) return { source: 'apna', sourceName: 'Apna' };
  if (host.includes('workable.com')) return { source: 'workable', sourceName: 'Workable' };
  if (host.includes('smartrecruiters.com')) return { source: 'smartrecruiters', sourceName: 'SmartRecruiters' };
  if (host.includes('lever.co')) return { source: 'lever', sourceName: 'Lever' };
  if (host.includes('greenhouse.io')) return { source: 'greenhouse', sourceName: 'Greenhouse' };
  if (host.includes('ashbyhq.com')) return { source: 'ashby', sourceName: 'Ashby' };
  if (host.includes('myworkdayjobs.com')) return { source: 'workday', sourceName: 'Workday' };
  return { source: 'careers', sourceName: `Careers · ${host.replace(/^www\./, '')}` };
}

/** Fetch a single job from any public job link. */
export async function fetchJobByUrl(url: string): Promise<RawJob> {
  const { source, sourceName } = sourceForUrl(url);
  // Naukri job pages block automated readers, so rebuild the card from the public job URL.
  if (source === 'naukri' && /\/job-listings-/.test(url)) {
    const companies = await naukriCompanySlugs().catch(() => new Set<string>());
    const parsed = parseNaukriUrl(url, companies);
    if (parsed && parsed.externalId) return parsed as RawJob;
  }
  // LinkedIn guest posting page works without a login.
  if (source === 'linkedin') {
    const id = url.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})/)?.[1] || url.match(/[?&](?:currentJobId|jobId)=(\d{6,})/)?.[1];
    if (id) {
      try {
        const html = await fetchText(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${encodeURIComponent(id)}`, {
          timeoutMs: 20000,
          headers: BROWSER_HEADERS,
        });
        const detail = parseLinkedInDetail(html);
        const title = firstText(html, /top-card-layout__title[^>]*>([\s\S]*?)<\/h1>/) || firstText(html, /<title>([\s\S]*?)<\/title>/);
        const company = firstText(html, /topcard__org-name-link[^>]*>([\s\S]*?)<\/a>/);
        const location = firstText(html, /topcard__flavor--bullet[^>]*>([\s\S]*?)<\/span>/) || 'India';
        if (title && company) {
          return base({
            source: 'linkedin',
            sourceName: 'LinkedIn Jobs',
            externalId: `li:${id}`,
            url,
            applyUrl: url,
            ats: 'external',
            title,
            company,
            location,
            workplace: /\bremote\b/i.test(location) ? 'Remote' : '',
            employmentType: detail.employmentType,
            description: detail.description,
            tags: [detail.seniority, detail.employmentType].filter(Boolean),
            postedAt: '',
          });
        }
      } catch {
        // Fall through to the generic reader below.
      }
    }
  }
  const posting = await fetchJobPosting(url, { source, sourceName });
  if (!posting) throw new Error('Could not read a job posting from that link. Use a direct job page or an applicant system link.');
  posting.source = source;
  if (!posting.sourceName || posting.sourceName === 'Company career site') posting.sourceName = sourceName;
  return webToRaw(posting);
}

/** Scan company career page URLs: follow their ATS links, read job JSON-LD and job links. */
async function fetchCareerSites(urls: string[], titles: string[]): Promise<RawJob[]> {
  const out = new Map<string, RawJob>();
  const add = (job: RawJob) => {
    if (job.externalId && !out.has(job.externalId)) out.set(job.externalId, job);
  };
  const targetWords = new Set(
    searchQueries(titles, 4)
      .flatMap((t) => t.toLowerCase().split(/[^a-z0-9]+/))
      .filter((w) => w.length > 2),
  );
  let ok = 0;
  let lastError: unknown = null;
  for (const pageUrl of urls) {
    try {
      const html = await fetchText(pageUrl, { timeoutMs: 25000, headers: BROWSER_HEADERS });
      ok++;
      const hints = parseAtsHints(html);
      for (const token of hints.greenhouse.slice(0, 3)) {
        try {
          for (const j of await fetchGreenhouse(token)) add(j);
        } catch {
          // ignore this hint
        }
      }
      for (const token of hints.lever.slice(0, 3)) {
        try {
          for (const j of await fetchLever(token)) add(j);
        } catch {
          // ignore
        }
      }
      for (const token of hints.ashby.slice(0, 3)) {
        try {
          for (const j of await fetchAshby(token)) add(j);
        } catch {
          // ignore
        }
      }
      for (const token of hints.smartrecruiters.slice(0, 2)) {
        try {
          for (const j of await fetchSmartRecruiters(token, titles)) add(j);
        } catch {
          // ignore
        }
      }
      for (const token of hints.workable.slice(0, 2)) {
        try {
          for (const j of await fetchWorkableAccount(token)) add(j);
        } catch {
          // ignore
        }
      }
      for (const entry of hints.workday.slice(0, 2)) {
        try {
          for (const j of await fetchWorkday(entry, titles)) add(j);
        } catch {
          // ignore
        }
      }
      for (const p of postingsFromHtml(html, pageUrl, 'careers', `Careers · ${new URL(pageUrl).hostname.replace(/^www\./, '')}`)) {
        add(webToRaw(p));
      }
      const links = extractJobLinks(html, pageUrl)
        .filter((l) => {
          const path = l.toLowerCase();
          return targetWords.size === 0 || [...targetWords].some((w) => path.includes(w)) || /\/job/.test(path);
        })
        .slice(0, 8);
      for (const link of links) {
        const p = await fetchJobPosting(link, { source: 'careers', sourceName: `Careers · ${new URL(pageUrl).hostname.replace(/^www\./, '')}` }).catch(() => null);
        if (p) add(webToRaw(p));
        await sleep(150);
      }
    } catch (err) {
      lastError = err;
    }
  }
  if (!ok && lastError) throw lastError instanceof Error ? lastError : new Error('Company career pages did not load.');
  return Array.from(out.values());
}

/** Jobs discovered through web search: Indeed postings, company career sites and other ATS pages. */
async function fetchWebDiscovery(settings: Settings): Promise<RawJob[]> {
  const titles = searchQueries(settings.preferences.titles, 2);
  const queries: string[] = [];
  if (settings.sources.websearch) {
    for (const title of titles) {
      queries.push(`"${title}" India careers apply -site:linkedin.com -site:naukri.com -site:indeed.com -site:foundit.in -site:glassdoor.co.in -site:shine.com -site:instahyre.com -site:internshala.com -site:cutshort.io -site:apna.co`);
    }
    // Look for early-stage startup roles as well.
    if (titles[0]) {
      queries.push(`"${titles[0]}" India startup "seed stage" OR "Series A" careers apply -site:linkedin.com -site:naukri.com -site:indeed.com`);
    }
  }
  if (settings.sources.indeed && titles[0]) {
    queries.push(`site:in.indeed.com/viewjob "${titles[0]}" India`);
  }
  if (!queries.length) return [];
  const hits = await webSearch(queries);
  const out = new Map<string, RawJob>();
  for (const hit of hits) {
    if (out.size >= 30) break;
    let u: URL;
    try {
      u = new URL(hit.url);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host.includes('indeed.')) {
      if (!/\/viewjob|\/rc\/clk|jk=/.test(`${path}?${u.search}`) && !/\/viewjob/.test(path)) continue;
      const posting = await fetchJobPosting(hit.url, { source: 'indeed', sourceName: 'Indeed' }).catch(() => null);
      if (posting) {
        const raw = webToRaw(posting);
        if (!out.has(raw.externalId)) out.set(raw.externalId, raw);
        continue;
      }
      const titleText = hit.title.replace(/\s*[-|–]\s*Indeed\.com?\s*$/i, '').replace(/^Indeed\s*[-|–]?\s*/i, '').trim();
      const parts = titleText.split(/\s+[-–|]\s+/).map((s) => s.trim()).filter(Boolean);
      const title = parts[0] || titleText;
      const loc = parts.slice(1).find((s) => /india|bengaluru|bangalore|mumbai|pune|hyderabad|chennai|delhi|noida|gurugram|gurgaon|kolkata|ahmedabad|jaipur|remote/i.test(s)) || 'India';
      if (!title) continue;
      const jk = u.searchParams.get('jk') || u.searchParams.get('vjk') || '';
      const externalId = `in:${jk || sha1(hit.url)}`;
      if (out.has(externalId)) continue;
      out.set(
        externalId,
        base({
          source: 'indeed',
          sourceName: 'Indeed',
          externalId,
          url: hit.url,
          applyUrl: hit.url,
          ats: 'external',
          title,
          company: '',
          location: loc,
          workplace: /remote/i.test(`${title} ${loc}`) ? 'Remote' : '',
          description: hit.snippet || `${title} in ${loc} (Indeed search result).`,
          tags: [],
          postedAt: '',
        }),
      );
      continue;
    }
    const { source, sourceName } = sourceForUrl(hit.url);
    if (source === 'naukri' && !/\/job-listings-/.test(path)) continue;
    if (source === 'careers' && /\/(jobs?|careers?|search)\/?$/.test(path)) continue;
    const posting = await fetchJobPosting(hit.url, { source, sourceName }).catch(() => null);
    if (!posting) continue;
    posting.source = source;
    if (source !== 'careers') posting.sourceName = sourceName;
    const raw = webToRaw(posting);
    if (!out.has(raw.externalId)) out.set(raw.externalId, raw);
  }
  return Array.from(out.values());
}

function sanitizeTokens(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return Array.from(
    new Set(
      list
        .map((v) => String(v).trim().toLowerCase().replace(/^https?:\/\/[^/]+\/(?:embed\/job_board\?for=)?/, '').replace(/[/?#].*$/, ''))
        .filter((v) => /^[a-z0-9][a-z0-9._-]{0,60}$/.test(v)),
    ),
  ).slice(0, 25);
}

interface Task {
  name: string;
  source: string;
  run: () => Promise<RawJob[]>;
}

export function buildSourceTasks(settings: Settings): { name: string; source: string; run: () => Promise<RawJob[]> }[] {
  const s = settings.sources;
  const titles = settings.preferences.titles;
  const tasks: Task[] = [];
  // India-first boards.
  if (s.linkedin) {
    tasks.push({
      name: 'LinkedIn Jobs',
      source: 'linkedin',
      run: () => fetchLinkedIn(titles, settings.preferences.maxAgeDays),
    });
  }
  if (s.instahyre) tasks.push({ name: 'Instahyre', source: 'instahyre', run: () => fetchInstahyre(titles) });
  if (s.internshala) tasks.push({ name: 'Internshala', source: 'internshala', run: () => fetchInternshala(titles) });
  if (s.shine) tasks.push({ name: 'Shine', source: 'shine', run: () => fetchShine(titles) });
  if (s.naukri) tasks.push({ name: 'Naukri', source: 'naukri', run: () => fetchNaukri(titles) });
  if (s.foundit) tasks.push({ name: 'Foundit', source: 'foundit', run: () => fetchFoundit(true, titles) });
  if (s.cutshort) tasks.push({ name: 'Cutshort', source: 'cutshort', run: () => fetchCutshort(titles) });
  if (s.apna) tasks.push({ name: 'Apna', source: 'apna', run: () => fetchApna(titles) });
  if (s.workable) tasks.push({ name: 'Workable', source: 'workable', run: () => fetchWorkable(titles) });
  // Global remote feeds are off by default; kept for anyone who turns them on.
  if (s.remotive) tasks.push({ name: 'Remotive', source: 'remotive', run: fetchRemotive });
  if (s.arbeitnow) tasks.push({ name: 'Arbeitnow', source: 'arbeitnow', run: fetchArbeitnow });
  if (s.remoteok) tasks.push({ name: 'Remote OK', source: 'remoteok', run: fetchRemoteOk });
  if (s.jobicy) tasks.push({ name: 'Jobicy', source: 'jobicy', run: fetchJobicy });
  for (const token of sanitizeTokens(s.greenhouse)) {
    tasks.push({ name: `Greenhouse · ${token}`, source: 'greenhouse', run: () => fetchGreenhouse(token) });
  }
  for (const token of sanitizeTokens(s.ashby)) {
    tasks.push({ name: `Ashby · ${token}`, source: 'ashby', run: () => fetchAshby(token) });
  }
  for (const token of sanitizeTokens(s.lever)) {
    tasks.push({ name: `Lever · ${token}`, source: 'lever', run: () => fetchLever(token) });
  }
  const srTokens = Array.from(
    new Set(
      (Array.isArray(s.smartrecruiters) ? s.smartrecruiters : [])
        .map((v) => String(v).trim().replace(/^https?:\/\/[^/]+\//i, '').replace(/[/?#].*$/, ''))
        .filter((v) => /^[A-Za-z0-9_.-]{2,60}$/.test(v)),
    ),
  ).slice(0, 15);
  for (const token of srTokens) {
    tasks.push({ name: `SmartRecruiters · ${token}`, source: 'smartrecruiters', run: () => fetchSmartRecruiters(token, titles) });
  }
  const workdayEntries = (Array.isArray(s.workday) ? s.workday : [])
    .map((v) => String(v).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, ''))
    .filter((v) => /^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\/[a-z0-9-]+\/[a-z0-9_-]+$/.test(v));
  for (const entry of Array.from(new Set(workdayEntries)).slice(0, 15)) {
    const tenant = entry.split('/')[1];
    tasks.push({ name: `Workday · ${tenant}`, source: 'workday', run: () => fetchWorkday(entry, titles) });
  }
  const careerUrls = Array.from(
    new Set(
      (Array.isArray(s.careers) ? s.careers : [])
        .map((v) => String(v).trim())
        .filter((v) => /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(v)),
    ),
  ).slice(0, 15);
  if (s.careers && careerUrls.length) {
    tasks.push({ name: 'Company career sites', source: 'careers', run: () => fetchCareerSites(careerUrls, titles) });
  }
  if (s.websearch || s.indeed) {
    tasks.push({ name: 'Web search', source: 'websearch', run: () => fetchWebDiscovery(settings) });
  }
  if (s.adzuna.enabled && s.adzuna.appId.trim() && s.adzuna.appKey.trim()) {
    tasks.push({
      name: 'Adzuna',
      source: 'adzuna',
      run: () => fetchAdzuna(s.adzuna, settings.preferences.titles),
    });
  }
  return tasks;
}

export async function fetchAllSources(settings: Settings): Promise<SourceResult[]> {
  const tasks = buildSourceTasks(settings);
  const settled = await Promise.all(
    tasks.map(async (task): Promise<SourceResult> => {
      const started = Date.now();
      try {
        const jobs = await task.run();
        return { name: task.name, source: task.source, jobs, ms: Date.now() - started };
      } catch (err) {
        return {
          name: task.name,
          source: task.source,
          jobs: [],
          ms: Date.now() - started,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );
  return settled;
}

export function describeRawJob(raw: RawJob): string {
  return truncate(`${raw.title} at ${raw.company} (${raw.sourceName})`, 120);
}
