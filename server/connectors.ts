import type { Settings } from '../shared/types.js';
import { expandTitle } from './skills.js';
import { detectAts, fetchJson, fetchText, htmlToText, normalizeWhitespace, sleep, truncate } from './util.js';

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
