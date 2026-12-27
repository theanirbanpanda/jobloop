import { detectAts, fetchJson, fetchText, htmlToText, normalizeWhitespace, sha1 } from './util.js';

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-IN,en;q=0.9',
};

/** A job parsed from a public job page (JSON-LD or an ATS API). */
export interface WebPosting {
  key: string;
  source: string;
  sourceName: string;
  title: string;
  company: string;
  location: string;
  workplace: string;
  employmentType: string;
  salary: string;
  description: string;
  tags: string[];
  postedAt: string;
  url: string;
  applyUrl: string;
  ats: string;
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

export function humanizeSlug(slug: string): string {
  const small = new Set(['and', 'or', 'of', 'in', 'at', 'for', 'to', 'the', 'a', 'an', 'on', 'by', 'with']);
  return slug
    .split('-')
    .filter(Boolean)
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (i > 0 && small.has(lower)) return lower;
      if (/^[a-z]{1,2}$/i.test(w)) return w.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function parseLd(text: string): unknown {
  let t = text.trim();
  t = t.replace(/^<!--/, '').replace(/-->$/, '').trim();
  t = t.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
  try {
    return JSON.parse(t);
  } catch {
    // Some pages include a trailing semicolon or control characters.
    const start = t.indexOf('{');
    const end = t.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(t.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function collectJobPostings(node: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJobPostings(item, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  const type = obj['@type'];
  const types = Array.isArray(type) ? type.map(String) : [String(type ?? '')];
  if (types.some((t) => t.toLowerCase() === 'jobposting')) {
    out.push(obj);
    return;
  }
  if (obj['@graph']) collectJobPostings(obj['@graph'], out, depth + 1);
  for (const [key, value] of Object.entries(obj)) {
    if (key === '@graph') continue;
    if (value && typeof value === 'object') collectJobPostings(value, out, depth + 1);
  }
}

/** Find all schema.org JobPosting objects in the JSON-LD blocks of an HTML page. */
export function extractJobPostingObjects(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const parsed = parseLd(m[1]);
    if (parsed) collectJobPostings(parsed, out);
  }
  return out;
}

function locationTextFromLd(ld: Record<string, unknown>): { location: string; workplace: string } {
  const locType = str(ld.jobLocationType).toUpperCase();
  const remote = locType.includes('TELECOMMUTE') || /\bremote\b/i.test(str(ld.jobLocationType));
  const raw = ld.jobLocation;
  const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const places: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      places.push(item);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const address = (obj.address && typeof obj.address === 'object' ? obj.address : obj) as Record<string, unknown>;
    const countryRaw = address.addressCountry;
    const country =
      typeof countryRaw === 'object' && countryRaw
        ? str((countryRaw as Record<string, unknown>).name) || str((countryRaw as Record<string, unknown>).addressCountry)
        : str(countryRaw);
    const countryName = /^in$/i.test(country) ? 'India' : country;
    const parts = [str(address.addressLocality), str(address.addressRegion), countryName].filter(Boolean);
    const unique = parts.filter((p, i) => parts.findIndex((x) => x.toLowerCase() === p.toLowerCase()) === i);
    if (unique.length) places.push(unique.join(', '));
  }
  const location = normalizeWhitespace(Array.from(new Set(places)).join(' / ')) || (remote ? 'Remote' : '');
  let workplace = remote ? 'Remote' : '';
  if (!workplace && /\bremote\b/i.test(location)) workplace = 'Remote';
  return { location, workplace };
}

function salaryFromLd(ld: Record<string, unknown>): string {
  const base = (ld.baseSalary && typeof ld.baseSalary === 'object' ? ld.baseSalary : ld.estimatedSalary) as
    | Record<string, unknown>
    | undefined;
  if (!base) return '';
  const currency = str(base.currency) || str((base.salaryCurrency as string) ?? '');
  const value = (base.value && typeof base.value === 'object' ? base.value : base) as Record<string, unknown>;
  const min = value.minValue !== undefined ? Number(value.minValue) : value.value !== undefined ? Number(value.value) : 0;
  const max = value.maxValue !== undefined ? Number(value.maxValue) : min;
  const unit = str(value.unitText).toLowerCase().replace('_', ' ');
  if (!min && !max) return '';
  const fmt = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '');
  const range = min && max && max !== min ? `${fmt(min)}–${fmt(max)}` : fmt(min || max);
  return [currency, range, unit && unit !== 'year' ? `/ ${unit}` : ''].filter(Boolean).join(' ').trim();
}

export function webPostingFromLd(
  ld: Record<string, unknown>,
  pageUrl: string,
  source: string,
  sourceName: string,
): WebPosting | null {
  const title = normalizeWhitespace(str(ld.title) || str(ld.name));
  if (!title) return null;
  const org = ld.hiringOrganization;
  const company =
    typeof org === 'string'
      ? org.trim()
      : org && typeof org === 'object'
        ? normalizeWhitespace(str((org as Record<string, unknown>).name))
        : '';
  const { location, workplace } = locationTextFromLd(ld);
  const empRaw = ld.employmentType;
  const emp = (Array.isArray(empRaw) ? empRaw.map(str) : [str(empRaw)])
    .filter(Boolean)
    .map((s) => s.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()))
    .join(', ');
  const skillsRaw = ld.skills;
  const tags = (Array.isArray(skillsRaw) ? skillsRaw.map(str) : str(skillsRaw).split(','))
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 20);
  if (emp) tags.unshift(emp);
  const description = htmlToText(str(ld.description));
  const ident = ld.identifier;
  const key =
    (typeof ident === 'string' ? ident : ident && typeof ident === 'object' ? str((ident as Record<string, unknown>).value) : '') ||
    sha1(`${pageUrl}:${title}`);
  const url = pageUrl;
  return {
    key,
    source,
    sourceName,
    title,
    company,
    location,
    workplace,
    employmentType: emp,
    salary: salaryFromLd(ld),
    description,
    tags: Array.from(new Set(tags)),
    postedAt: isoDate(ld.datePosted),
    url,
    applyUrl: url,
    ats: detectAts(url),
  };
}

/** Parse all JobPosting items from an HTML page. */
export function postingsFromHtml(html: string, pageUrl: string, source: string, sourceName: string): WebPosting[] {
  const out: WebPosting[] = [];
  for (const ld of extractJobPostingObjects(html)) {
    const p = webPostingFromLd(ld, pageUrl, source, sourceName);
    if (p) out.push(p);
  }
  return out;
}

export type AtsKind = 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters' | 'workable' | 'workday';

/** Find links to known applicant systems inside a company career page. */
export function parseAtsHints(html: string): Record<AtsKind, string[]> {
  const found: Record<AtsKind, Set<string>> = {
    greenhouse: new Set(),
    lever: new Set(),
    ashby: new Set(),
    smartrecruiters: new Set(),
    workable: new Set(),
    workday: new Set(),
  };
  const addHrefs = (re: RegExp, kind: AtsKind, map: (m: RegExpExecArray) => string) => {
    for (const m of html.matchAll(re)) {
      const token = map(m as RegExpExecArray);
      if (token) found[kind].add(token);
    }
  };
  addHrefs(/(?:job-boards|boards)\.greenhouse\.io\/(?:embed\/job_app\?for=)?([a-z0-9_-]{2,60})/gi, 'greenhouse', (m) => m[1].toLowerCase());
  addHrefs(/jobs\.lever\.co\/([a-z0-9_-]{2,60})/gi, 'lever', (m) => m[1].toLowerCase());
  addHrefs(/jobs\.ashbyhq\.com\/([a-z0-9_.-]{2,60})/gi, 'ashby', (m) => m[1].toLowerCase());
  addHrefs(/(?:careers|jobs)\.smartrecruiters\.com\/([A-Za-z0-9_.-]{2,60})(?:\/|"|'|\?|$)/g, 'smartrecruiters', (m) => m[1]);
  const workableToken = (m: RegExpExecArray) => {
    const token = m[1].toLowerCase();
    return ['apply', 'www', 'jobs', 'resources', 'help', 'support'].includes(token) ? '' : token;
  };
  addHrefs(/apply\.workable\.com\/([a-z0-9_-]{2,60})/gi, 'workable', workableToken);
  addHrefs(/https?:\/\/([a-z0-9_-]{2,60})\.workable\.com/gi, 'workable', workableToken);
  for (const m of html.matchAll(/https?:\/\/([a-z0-9-]+\.wd\d+\.myworkdayjobs\.com)(\/[A-Za-z0-9_/-]*)/gi)) {
    const host = m[1].toLowerCase();
    const tenant = host.split('.')[0];
    const segs = m[2]
      .split('/')
      .filter(Boolean)
      .filter((s) => !/^[a-z]{2}-[A-Z]{2}$/.test(s));
    if (!segs.length) continue;
    const site = segs[0].toLowerCase() === tenant && segs[1] ? segs[1] : segs[0];
    found.workday.add(`${host}/${tenant}/${site}`);
  }
  return {
    greenhouse: Array.from(found.greenhouse),
    lever: Array.from(found.lever),
    ashby: Array.from(found.ashby),
    smartrecruiters: Array.from(found.smartrecruiters),
    workable: Array.from(found.workable),
    workday: Array.from(found.workday),
  };
}

/** Same-site links that look like individual job postings. */
export function extractJobLinks(html: string, baseUrl: string): string[] {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return [];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/href=["']([^"']+)["']/gi)) {
    const raw = m[1].replace(/&amp;/g, '&').trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('javascript:')) continue;
    let u: URL;
    try {
      u = new URL(raw, base);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
    if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    const path = u.pathname.toLowerCase();
    if (!/\/(job|jobs|position|positions|opening|openings|vacanc|role|roles|career|careers|apply)\//.test(`${path}/`) && !/\/(job|jobs|position|opening|vacancy|role)(-|$)/.test(path)) {
      continue;
    }
    if (/\/(jobs?|careers?)\/?$/.test(path) || /\/(search|login|signin)\b/.test(path)) continue;
    u.hash = '';
    const clean = u.toString();
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}

function postingFromGreenhouse(token: string, job: Record<string, unknown>): WebPosting | null {
  const id = str(job.id);
  const title = str(job.title);
  if (!id || !title) return null;
  const loc = str((job.location as Record<string, unknown> | undefined)?.name);
  const content = htmlToText(str(job.content));
  const offices = Array.isArray(job.offices) ? (job.offices as Record<string, unknown>[]).map((o) => str(o.name)) : [];
  const departments = Array.isArray(job.departments) ? (job.departments as Record<string, unknown>[]).map((d) => str(d.name)) : [];
  const isRemote = /\bremote\b/i.test(loc) || /\bremote\b/i.test(title);
  const url = str(job.absolute_url) || `https://job-boards.greenhouse.io/${token}/jobs/${id}`;
  return {
    key: `greenhouse:${token}:${id}`,
    source: 'greenhouse',
    sourceName: `Greenhouse · ${token}`,
    title,
    company: str(job.company_name) || token,
    location: loc,
    workplace: isRemote ? 'Remote' : '',
    employmentType: '',
    salary: '',
    description: content,
    tags: [...departments, ...offices].filter(Boolean),
    postedAt: isoDate(job.first_published ?? job.updated_at),
    url,
    applyUrl: `https://job-boards.greenhouse.io/${encodeURIComponent(token)}/jobs/${encodeURIComponent(id)}`,
    ats: 'greenhouse',
  };
}

function postingFromLever(token: string, job: Record<string, unknown>): WebPosting | null {
  const id = str(job.id);
  const title = str(job.text);
  if (!id || !title) return null;
  const cats = (job.categories ?? {}) as Record<string, unknown>;
  const lists = Array.isArray(job.lists) ? (job.lists as Record<string, unknown>[]) : [];
  const description = [
    str(job.descriptionPlain),
    ...lists.map((l) => `${str(l.text)}\n${htmlToText(str(l.content))}`),
    str(job.additionalPlain),
  ]
    .filter(Boolean)
    .join('\n\n');
  const hosted = str(job.hostedUrl) || `https://jobs.lever.co/${token}/${id}`;
  const workplace = str(job.workplaceType);
  const salaryObj = (job.salaryRange ?? {}) as Record<string, unknown>;
  const min = Number(salaryObj.min ?? 0);
  const max = Number(salaryObj.max ?? 0);
  const salary =
    min || max
      ? `${str(salaryObj.currency)} ${min ? min.toLocaleString('en-US') : '?'}–${max ? max.toLocaleString('en-US') : '?'} ${str(salaryObj.interval)}`.trim()
      : '';
  return {
    key: `lever:${token}:${id}`,
    source: 'lever',
    sourceName: `Lever · ${token}`,
    title,
    company: token,
    location:
      str(cats.location) || (Array.isArray(cats.allLocations) ? (cats.allLocations as unknown[]).map(str).join(', ') : ''),
    workplace: workplace ? workplace.charAt(0).toUpperCase() + workplace.slice(1) : '',
    employmentType: str(cats.commitment),
    salary,
    description,
    tags: [str(cats.team), str(cats.department)].filter(Boolean),
    postedAt: isoDate(job.createdAt),
    url: hosted,
    applyUrl: str(job.applyUrl) || `${hosted}/apply`,
    ats: 'lever',
  };
}

function postingFromAshby(token: string, job: Record<string, unknown>): WebPosting | null {
  const id = str(job.id);
  const title = str(job.title);
  if (!id || !title) return null;
  const jobUrl = str(job.jobUrl) || `https://jobs.ashbyhq.com/${token}/${id}`;
  const comp = (job.compensation ?? {}) as Record<string, unknown>;
  const tiers = Array.isArray(comp.compensationTiers) ? (comp.compensationTiers as Record<string, unknown>[]) : [];
  const summary =
    str(comp.compensationTierSummary) ||
    tiers.map((t) => str(t.tierSummary) || str(t.compensationTierSummary)).filter(Boolean).join('; ');
  const remote = Boolean(job.isRemote) || /remote/i.test(str(job.workplaceType));
  return {
    key: `ashby:${token}:${id}`,
    source: 'ashby',
    sourceName: `Ashby · ${token}`,
    title,
    company: token,
    location: str(job.location),
    workplace: str(job.workplaceType) || (remote ? 'Remote' : ''),
    employmentType: str(job.employmentType).replace(/([a-z])([A-Z])/g, '$1 $2'),
    salary: summary,
    description: htmlToText(str(job.descriptionHtml)),
    tags: [str(job.department), str(job.team)].filter(Boolean),
    postedAt: isoDate(job.publishedAt),
    url: jobUrl,
    applyUrl: str(job.applyUrl) || `${jobUrl.replace(/\/$/, '')}/application`,
    ats: 'ashby',
  };
}

function smartRecruitersFromPosting(
  company: string,
  posting: Record<string, unknown>,
  detail?: Record<string, unknown>,
): WebPosting | null {
  const id = str(posting.id);
  const title = str(posting.name);
  if (!id || !title) return null;
  const d = detail ?? posting;
  const loc = (d.location ?? posting.location ?? {}) as Record<string, unknown>;
  const full = str(loc.fullLocation) || [str(loc.city), str(loc.region), str(loc.country)].filter(Boolean).join(', ');
  const companyName = str((posting.company as Record<string, unknown> | undefined)?.name) || company;
  const sections = ((d.jobAd as Record<string, unknown> | undefined)?.sections ?? {}) as Record<
    string,
    { text?: string; title?: string }
  >;
  const description =
    Object.values(sections)
      .map((s) => htmlToText(str(s?.text)))
      .filter(Boolean)
      .join('\n\n') || htmlToText(str(d.description));
  const postedAt = isoDate(d.releasedDate ?? posting.releasedDate);
  const typeLabel = str((d.typeOfEmployment as Record<string, unknown> | undefined)?.label);
  const url = str(posting.postingUrl) || `https://jobs.smartrecruiters.com/${company}/${id}`;
  return {
    key: `smartrecruiters:${company}:${id}`,
    source: 'smartrecruiters',
    sourceName: `SmartRecruiters · ${company}`,
    title,
    company: companyName,
    location: full,
    workplace: loc.remote === true ? 'Remote' : loc.hybrid === true ? 'Hybrid' : '',
    employmentType: typeLabel,
    salary: '',
    description,
    tags: [str((d.department as Record<string, unknown> | undefined)?.label), str((d.function as Record<string, unknown> | undefined)?.label)].filter(Boolean),
    postedAt,
    url,
    applyUrl: str(posting.applyUrl) || url,
    ats: 'external',
  };
}

/** Fetch one job posting by its public URL. Returns null when the page has no job data or blocks access. */
export async function fetchJobPosting(
  rawUrl: string,
  opts: { source?: string; sourceName?: string } = {},
): Promise<WebPosting | null> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();

  // Greenhouse
  const gh = u.pathname.match(/\/([^/]+)\/jobs\/(\d+)/);
  if (/(^|\.)greenhouse\.io$/.test(host) && gh) {
    const [, token, jobId] = gh;
    try {
      const data = await fetchJson<{ jobs?: Record<string, unknown>[] }>(
        `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`,
        { timeoutMs: 30000 },
      );
      const job = (data.jobs ?? []).find((j) => str(j.id) === jobId);
      if (job) return postingFromGreenhouse(token, job);
    } catch {
      // Fall through to the generic page parser.
    }
  }

  // Lever
  const lv = u.pathname.match(/^\/([^/]+)\/([0-9a-f-]{8,})/i);
  if (/(^|\.)lever\.co$/.test(host) && lv) {
    const [, token, jobId] = lv;
    try {
      const data = await fetchJson<Record<string, unknown>[]>(`https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`, {
        timeoutMs: 30000,
      });
      const job = (Array.isArray(data) ? data : []).find((j) => str(j.id) === jobId);
      if (job) return postingFromLever(token, job);
    } catch {
      // Fall through.
    }
  }

  // Ashby
  const ab = u.pathname.match(/^\/([^/]+)\/([0-9a-f-]{8,})/i);
  if (/(^|\.)ashbyhq\.com$/.test(host) && ab) {
    const [, token, jobId] = ab;
    try {
      const data = await fetchJson<{ jobs?: Record<string, unknown>[] }>(
        `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`,
        { timeoutMs: 30000 },
      );
      const job = (data.jobs ?? []).find((j) => str(j.id) === jobId);
      if (job) return postingFromAshby(token, job);
    } catch {
      // Fall through.
    }
  }

  // SmartRecruiters
  if (/(^|\.)smartrecruiters\.com$/.test(host)) {
    const sr = u.pathname.match(/^\/([^/]+)\/(\d{8,})/);
    if (sr) {
      const [, company, id] = sr;
      try {
        const detail = await fetchJson<Record<string, unknown>>(
          `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company)}/postings/${encodeURIComponent(id)}`,
          { timeoutMs: 25000 },
        );
        const p = smartRecruitersFromPosting(company, { ...detail, id: str(detail.id) || id }, detail);
        if (p) return p;
      } catch {
        // Fall through.
      }
    }
  }

  // Workday
  const wd = host.match(/^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/);
  if (wd) {
    const site = u.pathname.split('/').filter(Boolean)[0] ?? '';
    if (site) {
      try {
        const path = u.pathname.slice(u.pathname.indexOf(site) + site.length);
        const data = await fetchJson<{ jobPostingInfo?: Record<string, unknown> }>(
          `https://${u.hostname}/wday/cxs/${wd[1]}/${site}${path}`,
          { timeoutMs: 25000 },
        );
        const info = data.jobPostingInfo;
        if (info && str(info.title)) {
          const url = u.pathname.includes('/job/') ? `https://${u.hostname}/${site}${path}` : u.toString();
          const loc = str(info.location) || str(info.jobRequisitionLocation);
          const remote = str(info.remoteType);
          return {
            key: `workday:${wd[1]}:${site}:${str(info.id) || sha1(url)}`,
            source: 'workday',
            sourceName: `Workday · ${wd[1]}`,
            title: str(info.title),
            company: wd[1],
            location: loc,
            workplace: /remote/i.test(remote) || /remote/i.test(loc) ? 'Remote' : '',
            employmentType: str(info.timeType),
            salary: '',
            description: htmlToText(str(info.jobDescription)),
            tags: [str(info.jobReqId)].filter(Boolean),
            postedAt: isoDate(info.startDate ?? info.postedOn),
            url,
            applyUrl: str(info.externalUrl) || url,
            ats: 'external',
          };
        }
      } catch {
        // Fall through.
      }
    }
  }

  // Any other page: read schema.org JobPosting JSON-LD.
  try {
    const html = await fetchText(rawUrl, { timeoutMs: 25000, headers: BROWSER_HEADERS });
    const source = opts.source ?? 'careers';
    const sourceName = opts.sourceName ?? `Careers · ${host.replace(/^www\./, '')}`;
    const postings = postingsFromHtml(html, rawUrl, source, sourceName);
    if (postings.length) return postings[0];
  } catch {
    return null;
  }
  return null;
}

/** Fetch the full SmartRecruiters posting detail (the list endpoint has no description). */
export async function fetchSmartRecruitersDetail(company: string, id: string): Promise<Record<string, unknown> | null> {
  try {
    return await fetchJson<Record<string, unknown>>(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company)}/postings/${encodeURIComponent(id)}`,
      { timeoutMs: 25000 },
    );
  } catch {
    return null;
  }
}

export { smartRecruitersFromPosting };
