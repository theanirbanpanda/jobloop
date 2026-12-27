/**
 * Fill a separate demo database (default: ./data-demo) with realistic sample data
 * for previews and visual checks. Never touches the real ./data folder unless you
 * point JOBLOOP_DATA_DIR there yourself.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ApplicationStage,
  ApplicationStatus,
  HoldReason,
  RunStats,
  Settings,
} from '../shared/types.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultDemoDir = path.join(root, 'data-demo');
if (!process.env.JOBLOOP_DATA_DIR) process.env.JOBLOOP_DATA_DIR = defaultDemoDir;
process.env.JOBLOOP_DEMO = '1';

const targetDir = path.resolve(process.env.JOBLOOP_DATA_DIR);
if (targetDir !== defaultDemoDir) {
  console.log(`Seeding demo data into ${targetDir} (JOBLOOP_DATA_DIR is set).`);
} else {
  console.log(`Seeding demo data into ${targetDir} (the real data folder is not touched).`);
}

const dbm = await import('../server/db.js');
const { extractSkills } = await import('../server/skills.js');
const { localCoverLetter } = await import('../server/ai.js');
const { db, RESUME_DIR, SCREENSHOT_DIR, saveSettings, addResume, upsertJob, newFingerprint, setJobStatus } = dbm;

const now = Date.now();
const H = 3600_000;
const D = 24 * H;
const isoAgo = (ms: number) => new Date(now - ms).toISOString();

/* ---------------------------------- reset ---------------------------------- */

db.exec(`DELETE FROM applications; DELETE FROM jobs; DELETE FROM run_logs; DELETE FROM runs; DELETE FROM answers; DELETE FROM resumes;`);
for (const dir of [RESUME_DIR, SCREENSHOT_DIR]) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true, recursive: true });
}

/* --------------------------------- resume ---------------------------------- */

const resumeText = `ANANYA SHARMA
Senior Frontend Engineer · Bengaluru, India
ananya.sharma@example.com · +91 98765 43210
linkedin.com/in/ananyasharma · github.com/ananyasharma · ananyasharma.design

SUMMARY
Senior frontend engineer with 5 years of experience building fast, accessible web products. I care about design systems, performance and clean TypeScript. I have worked across the stack with Node.js and PostgreSQL and enjoy shipping end to end with product and design.

EXPERIENCE
Senior Frontend Engineer — Northstar Labs, Bengaluru (2023 – present)
• Led the rebuild of the customer dashboard in React, TypeScript and Next.js, cutting load time by 45%.
• Built and documented a shared design system used by 6 product teams.
• Added GraphQL data layers and Node.js services backed by PostgreSQL on AWS.
• Set up CI/CD pipelines and Docker-based preview environments.

Frontend Engineer — Bluebird Systems, Bengaluru (2021 – 2023)
• Shipped React and Tailwind CSS features for a B2B analytics product.
• Improved accessibility to WCAG 2.1 AA across core workflows.
• Worked with designers in Figma to turn prototypes into tested components.

SKILLS
React, TypeScript, JavaScript, Next.js, Node.js, GraphQL, REST APIs, PostgreSQL, SQL, AWS, Docker, CI/CD, Tailwind CSS, HTML, CSS, Figma, Design Systems, Git
`;
fs.writeFileSync(path.join(RESUME_DIR, 'demo-resume.txt'), resumeText);
const resume = addResume({
  filename: 'demo-resume.txt',
  originalName: 'Ananya-Sharma-Resume.txt',
  mime: 'text/plain',
  size: Buffer.byteLength(resumeText),
  text: resumeText,
  skills: extractSkills(resumeText),
});

/* --------------------------------- settings -------------------------------- */

const settings: Settings = {
  profile: {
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
  },
  preferences: {
    titles: ['Senior Frontend Engineer', 'Frontend Engineer', 'Full Stack Engineer', 'Product Engineer'],
    locations: ['Bengaluru', 'Remote'],
    remote: 'any',
    employmentTypes: [],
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
  },
  automation: {
    applyMode: 'review',
    scheduleEnabled: true,
    scheduleTime: '09:00',
    timezone: 'Asia/Kolkata',
    aiTailor: true,
    headless: true,
  },
  sources: {
    linkedin: true,
    instahyre: true,
    internshala: true,
    shine: true,
    naukri: true,
    indeed: true,
    foundit: true,
    cutshort: true,
    apna: true,
    workable: true,
    websearch: true,
    remotive: false,
    arbeitnow: false,
    remoteok: false,
    jobicy: false,
    greenhouse: ['groww', 'slice', 'razorpaysoftwareprivatelimited'],
    lever: ['meesho', 'zeta', 'cred', 'paytm'],
    ashby: ['atlan', 'navi', 'bolna'],
    smartrecruiters: ['Freshworks', 'BoschGroup'],
    workday: ['salesforce.wd12.myworkdayjobs.com/salesforce/External_Career_Site'],
    careers: [
      'https://razorpay.com/careers/',
      'https://www.freshworks.com/company/careers/',
      'https://paytm.com/careers/',
      'https://www.phonepe.com/careers/job-openings/',
    ],
    adzuna: { enabled: false, appId: '', appKey: '', country: 'in', what: '', where: '' },
  },
  ai: { enabled: false, baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini' },
  onboardingComplete: true,
};
saveSettings(settings);

/* ----------------------------------- runs ---------------------------------- */

function insertRun(
  trigger: string,
  status: string,
  startedAgo: number,
  durationMs: number,
  stats: RunStats,
  summary: string,
  error = '',
): number {
  const startedAt = isoAgo(startedAgo);
  const finishedAt = isoAgo(Math.max(0, startedAgo - durationMs));
  const res = db
    .prepare(
      `INSERT INTO runs (trigger, status, started_at, finished_at, stats, summary, error) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(trigger, status, startedAt, finishedAt, JSON.stringify(stats), summary, error);
  return Number(res.lastInsertRowid);
}

function insertLogs(runId: number | null, entries: [number, 'info' | 'success' | 'warn' | 'error', string][]) {
  const stmt = db.prepare('INSERT INTO run_logs (run_id, ts, level, message) VALUES (?, ?, ?, ?)');
  for (const [ago, level, message] of entries) stmt.run(runId, isoAgo(ago), level, message);
}

const run1Stats: RunStats = {
  fetched: 196,
  newJobs: 7,
  scored: 7,
  shortlisted: 5,
  queued: 0,
  applied: 0,
  needsReview: 3,
  failed: 0,
  skipped: 176,
  sources: [
    { name: 'Remotive', fetched: 34, fresh: 1, ms: 2100 },
    { name: 'Arbeitnow', fetched: 48, fresh: 2, ms: 1800 },
    { name: 'Remote OK', fetched: 61, fresh: 1, ms: 1500 },
    { name: 'Jobicy', fetched: 21, fresh: 0, ms: 1200 },
    { name: 'Greenhouse (figma, stripe, vercel, supabase, postman)', fetched: 22, fresh: 2, ms: 2600 },
    { name: 'Ashby (linear, ramp, notion)', fetched: 8, fresh: 1, ms: 1900 },
    { name: 'Lever (deel)', fetched: 2, fresh: 0, ms: 1300 },
  ],
};
const run1 = insertRun(
  'scheduled',
  'completed',
  26 * H,
  96_000,
  run1Stats,
  'Found 7 relevant roles; 0 applications sent; 3 need your review.',
);
insertLogs(run1, [
  [26 * H, 'info', 'Scheduled daily run triggered.'],
  [26 * H - 800, 'info', 'Run started in Asia/Kolkata. Targets: Senior Frontend Engineer, Frontend Engineer, Full Stack Engineer, Product Engineer.'],
  [26 * H - 2500, 'info', 'Remotive: 34 open roles (2.1s).'],
  [26 * H - 4300, 'info', 'Arbeitnow: 48 open roles (1.8s).'],
  [26 * H - 5800, 'info', 'Remote OK: 61 open roles (1.5s).'],
  [26 * H - 7000, 'info', 'Jobicy: 21 open roles (1.2s).'],
  [26 * H - 9600, 'info', 'Greenhouse (figma, stripe, vercel, supabase, postman): 22 open roles (2.6s).'],
  [26 * H - 11500, 'info', 'Ashby (linear, ramp, notion): 8 open roles (1.9s).'],
  [26 * H - 12800, 'info', 'Lever (deel): 2 open roles (1.3s).'],
  [26 * H - 13000, 'info', '196 roles fetched. 9 pass title, location and exclusion filters; scoring resumes now.'],
  [26 * H - 17000, 'info', 'Scoring done: 7 relevant roles kept, 5 meet your 62+ bar, 176 filtered out.'],
  [26 * H - 20000, 'info', 'Ready for review: Senior Frontend Engineer at Freshworks (74% match).'],
  [26 * H - 23000, 'info', 'Ready for review: Frontend Engineer II at Postman (70% match).'],
  [26 * H - 26000, 'info', 'Ready for review: React Developer at Zoho (58% match).'],
  [26 * H - 28000, 'info', 'These roles use company sites outside Greenhouse, Lever or Ashby. Open them from Matches and mark them applied after you submit.'],
  [26 * H - 30000, 'warn', '2 relevant roles use a company site outside Greenhouse, Lever or Ashby. Open them from Matches and mark them applied after you submit.'],
  [26 * H - 95000, 'success', 'Run finished: Found 7 relevant roles; 0 applications sent; 3 need your review.'],
]);

const run2Stats: RunStats = {
  fetched: 256,
  newJobs: 4,
  scored: 11,
  shortlisted: 8,
  queued: 3,
  applied: 1,
  needsReview: 4,
  failed: 1,
  skipped: 226,
  sources: [
    { name: 'Remotive', fetched: 38, fresh: 1, ms: 2300 },
    { name: 'Arbeitnow', fetched: 54, fresh: 1, ms: 2000 },
    { name: 'Remote OK', fetched: 71, fresh: 1, ms: 1600 },
    { name: 'Jobicy', fetched: 25, fresh: 0, ms: 1400 },
    { name: 'Greenhouse (figma, stripe, vercel, supabase, postman)', fetched: 46, fresh: 1, ms: 2900 },
    { name: 'Ashby (linear, ramp, notion)', fetched: 22, fresh: 0, ms: 2100 },
    { name: 'Lever (deel)', fetched: 0, fresh: 0, error: 'Request timed out after 25s.', ms: 25000 },
  ],
};
const run2 = insertRun(
  'manual',
  'partial',
  2 * H,
  128_000,
  run2Stats,
  'Found 11 relevant roles; 1 application sent; 4 need your review.',
  '1 source(s) failed: Lever (deel). 1 application(s) failed',
);
insertLogs(run2, [
  [2 * H, 'info', 'Run started in Asia/Kolkata. Targets: Senior Frontend Engineer, Frontend Engineer, Full Stack Engineer, Product Engineer.'],
  [2 * H - 2500, 'info', 'Remotive: 38 open roles (2.3s).'],
  [2 * H - 4700, 'info', 'Arbeitnow: 54 open roles (2.0s).'],
  [2 * H - 6500, 'info', 'Remote OK: 71 open roles (1.6s).'],
  [2 * H - 8000, 'info', 'Jobicy: 25 open roles (1.4s).'],
  [2 * H - 11000, 'info', 'Greenhouse (figma, stripe, vercel, supabase, postman): 46 open roles (2.9s).'],
  [2 * H - 13200, 'info', 'Ashby (linear, ramp, notion): 22 open roles (2.1s).'],
  [2 * H - 38500, 'warn', 'Lever (deel): Request timed out after 25s.'],
  [2 * H - 40000, 'info', '256 roles fetched. 14 pass title, location and exclusion filters; scoring resumes now.'],
  [2 * H - 46000, 'info', 'Scoring done: 11 relevant roles kept, 8 meet your 62+ bar, 226 filtered out.'],
  [2 * H - 50000, 'info', 'Ready for review: Senior Product Engineer (Frontend) at Linear (89% match).'],
  [2 * H - 52000, 'info', 'Ready for review: Frontend Engineer, Design Systems at Figma (86% match).'],
  [2 * H - 54000, 'info', 'Ready for review: Senior React Developer at Deel (81% match).'],
  [2 * H - 56000, 'info', 'Ready for review: Full Stack Engineer at Vercel (79% match).'],
  [2 * H - 58000, 'info', 'Applying: Senior Frontend Engineer at Supabase via Greenhouse…'],
  [2 * H - 86000, 'success', 'Applied: Senior Frontend Engineer at Supabase. Confirmation: Thank you for applying to Supabase!'],
  [2 * H - 88000, 'info', 'Applying: Full Stack Engineer at Vercel via Greenhouse…'],
  [2 * H - 116000, 'warn', 'Temporary error for Vercel. Retrying once…'],
  [2 * H - 120000, 'info', 'Applying: Full Stack Engineer at Vercel via Greenhouse…'],
  [2 * H - 126500, 'error', 'Failed: Full Stack Engineer at Vercel — Timed out waiting for the confirmation page after clicking Submit.'],
  [2 * H - 128000, 'warn', 'Run finished: Found 11 relevant roles; 1 application sent; 4 need your review.'],
]);
insertLogs(null, [
  [30 * H, 'info', 'Daily run scheduled for 09:00 (Asia/Kolkata).'],
  [2 * H - 128500, 'info', 'Scheduled daily run triggered.'],
]);

/* ----------------------------------- jobs ---------------------------------- */

interface DemoJobDef {
  title: string;
  company: string;
  location: string;
  workplace: string;
  salary: string;
  source: string;
  ats: 'greenhouse' | 'lever' | 'ashby' | 'external';
  url: string;
  tags: string[];
  description: string;
  postedAgo: number;
  score: number;
  recommendation: 'strong' | 'good' | 'stretch' | 'skip';
  matched: string[];
  missing: string[];
  reasons: string[];
  gaps: string[];
  excludedReason?: string;
  aiSummary?: string;
  firstRun?: number;
}

function insertJob(def: DemoJobDef): number {
  const slug = `${def.company}-${def.title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const externalId = `demo-${slug}`;
  const res = upsertJob(
    {
      fingerprint: newFingerprint(def.source, externalId),
      source: def.source,
      externalId,
      url: def.url,
      applyUrl: def.url,
      ats: def.ats,
      title: def.title,
      company: def.company,
      location: def.location,
      workplace: def.workplace,
      employmentType: 'Full-time',
      salary: def.salary,
      description: def.description,
      tags: def.tags,
      postedAt: isoAgo(def.postedAgo),
    },
    {
      score: def.score,
      scoreSource: 'local',
      matchedSkills: def.matched,
      missingSkills: def.missing,
      reasons: def.reasons,
      gaps: def.gaps,
      recommendation: def.recommendation,
      excludedReason: def.excludedReason ?? null,
      aiSummary: def.aiSummary ?? null,
    },
    run2,
  );
  const firstRun = def.firstRun ?? run2;
  db.prepare('UPDATE jobs SET first_run_id = ?, last_run_id = ?, discovered_at = ? WHERE id = ?').run(
    firstRun,
    run2,
    isoAgo(firstRun === run1 ? 25 * H : 2 * H),
    res.job.id,
  );
  return res.job.id;
}

const jSupabase = insertJob({
  title: 'Senior Frontend Engineer',
  company: 'Supabase',
  location: 'Remote (Global)',
  workplace: 'remote',
  salary: '$130,000 – $170,000',
  source: 'greenhouse',
  ats: 'greenhouse',
  url: 'https://job-boards.greenhouse.io/supabase/jobs/5412345001',
  tags: ['React', 'TypeScript', 'Next.js', 'Design Systems', 'Remote'],
  description: `About Supabase
Supabase is the open source Firebase alternative. We are looking for a Senior Frontend Engineer to build the dashboard and developer tools used by millions of developers.

What you will do
• Build fast, accessible interfaces with React, TypeScript and Next.js
• Own and evolve our design system and component library
• Work with product and design to ship features end to end
• Improve performance, testing and CI/CD workflows

What we look for
• 4+ years of frontend engineering experience
• Strong React and TypeScript skills
• Experience with design systems, GraphQL and PostgreSQL is a plus
• Comfortable working remotely with a distributed team`,
  postedAgo: 2 * D,
  score: 93,
  recommendation: 'strong',
  matched: ['React', 'TypeScript', 'Next.js', 'Design Systems', 'GraphQL', 'PostgreSQL', 'CI/CD', 'SQL'],
  missing: ['Go'],
  reasons: [
    'Title is a close match for Senior Frontend Engineer.',
    '8 of 9 listed skills appear in your resume: React, TypeScript, Next.js, Design Systems, GraphQL…',
    'Seniority looks aligned (senior).',
    'Remote role fits your location preferences.',
    'Posted in the last two days.',
  ],
  gaps: ['Go is mentioned in the posting but does not appear in your resume.'],
  aiSummary: 'Strong fit: the role centres on React, TypeScript and design systems, which fill most of your resume.',
});

const jLinear = insertJob({
  title: 'Senior Product Engineer (Frontend)',
  company: 'Linear',
  location: 'Remote (Global)',
  workplace: 'remote',
  salary: '$150,000 – $190,000',
  source: 'ashby',
  ats: 'ashby',
  url: 'https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff/application',
  tags: ['React', 'TypeScript', 'GraphQL', 'Design Systems', 'Remote'],
  description: `Linear builds the issue tracker teams love. As a Senior Product Engineer on the frontend team, you will own features from idea to launch, work closely with design, and keep the app fast and polished.

Our stack is React, TypeScript, GraphQL and Node.js. You will care about craft, performance and design systems.

What we look for
• 4+ years of product engineering experience
• Deep React and TypeScript knowledge
• A sharp eye for design and interaction detail
• Great written communication in a remote team`,
  postedAgo: 1 * D,
  score: 89,
  recommendation: 'strong',
  matched: ['React', 'TypeScript', 'GraphQL', 'Node.js', 'Design Systems', 'Next.js', 'CI/CD'],
  missing: ['Vue.js'],
  reasons: [
    'Title is a close match for Product Engineer.',
    '7 of 8 listed skills appear in your resume: React, TypeScript, GraphQL, Node.js, Design Systems…',
    'Seniority looks aligned (senior).',
    'Remote role fits your location preferences.',
    'Posted 1 day ago.',
  ],
  gaps: ['Some internal tools use Vue.js. Your resume shows React only.'],
});

const jFigma = insertJob({
  title: 'Frontend Engineer, Design Systems',
  company: 'Figma',
  location: 'San Francisco, CA or Remote (US)',
  workplace: 'hybrid',
  salary: '$165,000 – $205,000',
  source: 'greenhouse',
  ats: 'greenhouse',
  url: 'https://job-boards.greenhouse.io/figma/jobs/5426468004',
  tags: ['React', 'TypeScript', 'Design Systems', 'Accessibility', 'Figma'],
  description: `Figma is looking for a Frontend Engineer to join the Design Systems team. You will build the React and TypeScript components that power Figma's product surfaces, improve accessibility and documentation, and partner with designers who use Figma every day.

What you will do
• Build and maintain component libraries in React and TypeScript
• Improve accessibility, documentation and design tokens
• Partner with designers and product teams on system adoption

What we look for
• 4+ years of frontend engineering experience
• Experience with design systems, component libraries, CSS architecture and testing
• Available to work from our San Francisco office or remotely within the US`,
  postedAgo: 3 * D,
  score: 86,
  recommendation: 'strong',
  matched: ['React', 'TypeScript', 'Design Systems', 'Figma', 'CSS', 'CI/CD', 'Tailwind CSS'],
  missing: ['Swift', 'Kotlin'],
  reasons: [
    'Title is a close match for Frontend Engineer.',
    '7 of 9 listed skills appear in your resume: React, TypeScript, Design Systems, Figma, CSS…',
    'Seniority looks aligned (senior).',
  ],
  gaps: ['Role is limited to candidates based in the US; you are in India.', 'Resume does not show Swift or Kotlin.'],
});

const jDeel = insertJob({
  title: 'Senior React Developer',
  company: 'Deel',
  location: 'Remote (Worldwide)',
  workplace: 'remote',
  salary: 'Not disclosed',
  source: 'lever',
  ats: 'lever',
  url: 'https://jobs.lever.co/deel/2f51b0d4-0c0c-4f39-9a37-7e6f0d8c1a11/apply',
  tags: ['React', 'TypeScript', 'GraphQL', 'Remote'],
  description: `Deel is hiring a Senior React Developer to build the products that help companies hire anyone, anywhere.

You will work in React, TypeScript and GraphQL, ship customer-facing features every week and improve frontend performance across the product. Our shared services use Ruby on Rails, so you will partner closely with backend engineers.

5+ years of experience with React. Fully remote.`,
  postedAgo: 5 * H,
  score: 81,
  recommendation: 'strong',
  matched: ['React', 'TypeScript', 'GraphQL', 'Next.js', 'Node.js'],
  missing: ['Ruby'],
  reasons: [
    'Title is a close match for Senior Frontend Engineer.',
    '5 of 6 listed skills appear in your resume: React, TypeScript, GraphQL, Next.js, Node.js.',
    'Seniority looks aligned (senior).',
    'Remote role fits your location preferences.',
    'Posted in the last two days.',
  ],
  gaps: ['The posting mentions Ruby on Rails for shared services.'],
});

const jVercel = insertJob({
  title: 'Full Stack Engineer',
  company: 'Vercel',
  location: 'Remote (US / Europe)',
  workplace: 'remote',
  salary: '$140,000 – $180,000',
  source: 'greenhouse',
  ats: 'greenhouse',
  url: 'https://job-boards.greenhouse.io/vercel/jobs/5123456002',
  tags: ['Next.js', 'React', 'TypeScript', 'Node.js', 'PostgreSQL'],
  description: `Vercel is looking for a Full Stack Engineer to work on the dashboard and account platform.

You will build with Next.js, React, TypeScript and Node.js, design APIs backed by PostgreSQL, and ship improvements across the stack. Some internal tooling is written in Rust.

3+ years of full stack experience. Remote within US or Europe time zones.`,
  postedAgo: 4 * D,
  score: 79,
  recommendation: 'good',
  matched: ['Next.js', 'React', 'TypeScript', 'Node.js', 'PostgreSQL', 'AWS', 'Docker', 'CI/CD'],
  missing: ['Rust'],
  reasons: [
    'Title is a close match for Full Stack Engineer.',
    '8 of 9 listed skills appear in your resume: Next.js, React, TypeScript, Node.js, PostgreSQL…',
    'Seniority looks aligned (mid level).',
    'Remote role fits your location preferences.',
  ],
  gaps: ['Resume does not show Rust.', 'Role asks for candidates in US or Europe time zones.'],
});

const jFreshworks = insertJob({
  title: 'Senior Frontend Engineer',
  company: 'Freshworks',
  location: 'Bengaluru, India',
  workplace: 'hybrid',
  salary: '₹35,00,000 – ₹45,00,000',
  source: 'adzuna',
  ats: 'external',
  url: 'https://careers.freshworks.com/jobs/senior-frontend-engineer',
  tags: ['React', 'TypeScript', 'Bengaluru', 'Hybrid'],
  description: `Freshworks is hiring a Senior Frontend Engineer in Bengaluru to build the next generation of customer experience software.

You will work with React, TypeScript, Node.js and GraphQL in a hybrid team, and partner with Java engineers who build the backend services. 4+ years of experience.`,
  postedAgo: 2 * D,
  firstRun: run1,
  score: 74,
  recommendation: 'good',
  matched: ['React', 'TypeScript', 'Node.js', 'GraphQL', 'CSS', 'CI/CD'],
  missing: ['Java'],
  reasons: [
    'Title is a close match for Senior Frontend Engineer.',
    '6 of 7 listed skills appear in your resume: React, TypeScript, Node.js, GraphQL, CSS…',
    'Seniority looks aligned (senior).',
    'Location fits: Bengaluru, India.',
  ],
  gaps: ['The backend uses Java services.'],
});

const jStripe = insertJob({
  title: 'Senior Frontend Engineer',
  company: 'Stripe',
  location: 'Bengaluru, India',
  workplace: 'hybrid',
  salary: 'Not disclosed',
  source: 'greenhouse',
  ats: 'greenhouse',
  url: 'https://job-boards.greenhouse.io/stripe/jobs/5987654001',
  tags: ['React', 'TypeScript', 'Design Systems', 'Bengaluru'],
  description: `Stripe is hiring a Senior Frontend Engineer for the Bengaluru office.

You will build merchant-facing products with React and TypeScript, contribute to shared design systems and improve web performance. You will work with Ruby services on the backend and ship in a hybrid setup in Bengaluru.

5+ years of frontend experience.`,
  postedAgo: 1 * D,
  score: 84,
  recommendation: 'strong',
  matched: ['React', 'TypeScript', 'Design Systems', 'Next.js', 'CSS', 'CI/CD', 'GraphQL'],
  missing: ['Ruby'],
  reasons: [
    'Title is a close match for Senior Frontend Engineer.',
    '7 of 8 listed skills appear in your resume: React, TypeScript, Design Systems, Next.js, CSS…',
    'Seniority looks aligned (senior).',
    'Location fits: Bengaluru, India.',
    'Posted 1 day ago.',
  ],
  gaps: ['Resume does not show Ruby.'],
});

const jRamp = insertJob({
  title: 'Product Engineer',
  company: 'Ramp',
  location: 'Remote (US)',
  workplace: 'remote',
  salary: '$150,000 – $190,000',
  source: 'ashby',
  ats: 'ashby',
  url: 'https://jobs.ashbyhq.com/ramp/8a7f3c2e-1234-4a5b-9c6d-7e8f9a0b1c2d/application',
  tags: ['React', 'TypeScript', 'Node.js', 'PostgreSQL'],
  description: `Ramp is looking for a Product Engineer to build finance automation products. You will work across React, TypeScript, Node.js and PostgreSQL, talk to users and ship end to end. Some data tooling is written in Python.

4+ years of experience. Remote in the US.`,
  postedAgo: 6 * H,
  score: 77,
  recommendation: 'good',
  matched: ['React', 'TypeScript', 'Node.js', 'PostgreSQL', 'Next.js', 'GraphQL'],
  missing: ['Python'],
  reasons: [
    'Title is a close match for Product Engineer.',
    '6 of 7 listed skills appear in your resume: React, TypeScript, Node.js, PostgreSQL, Next.js…',
    'Seniority looks aligned (mid level).',
    'Remote role fits your location preferences.',
  ],
  gaps: ['Role is limited to US-based candidates.', 'Resume does not show Python.'],
});

const jPostman = insertJob({
  title: 'Frontend Engineer II',
  company: 'Postman',
  location: 'Bengaluru, India',
  workplace: 'hybrid',
  salary: 'Not disclosed',
  source: 'greenhouse',
  ats: 'greenhouse',
  url: 'https://job-boards.greenhouse.io/postman/jobs/5234567003',
  tags: ['React', 'TypeScript', 'JavaScript', 'Bengaluru'],
  description: `Postman is hiring a Frontend Engineer II in Bengaluru to build the API platform used by 30 million developers.

You will work with React, TypeScript and JavaScript, improve design systems and collaborate closely with product and design. The team also maintains Angular views that are being migrated. 3+ years of experience.`,
  postedAgo: 3 * D,
  firstRun: run1,
  score: 70,
  recommendation: 'good',
  matched: ['React', 'TypeScript', 'JavaScript', 'Design Systems', 'CSS', 'GraphQL', 'HTML'],
  missing: ['Angular'],
  reasons: [
    'Title is a close match for Frontend Engineer.',
    '7 of 8 listed skills appear in your resume: React, TypeScript, JavaScript, Design Systems, CSS…',
    'Location fits: Bengaluru, India.',
  ],
  gaps: ['The team also maintains Angular views that are being migrated.'],
});

const jZoho = insertJob({
  title: 'React Developer',
  company: 'Zoho',
  location: 'Chennai, India',
  workplace: 'onsite',
  salary: '₹12,00,000 – ₹18,00,000',
  source: 'adzuna',
  ats: 'external',
  url: 'https://careers.zoho.com/jobs/react-developer',
  tags: ['React', 'JavaScript', 'Chennai', 'On-site'],
  description: `Zoho is hiring a React Developer to build web applications for its workplace products.

You will use React, JavaScript, HTML and CSS and work on-site in Chennai. 2+ years of experience.`,
  postedAgo: 5 * D,
  firstRun: run1,
  score: 58,
  recommendation: 'stretch',
  matched: ['React', 'JavaScript', 'HTML', 'CSS', 'TypeScript'],
  missing: ['Angular'],
  reasons: ['Title is a close match for Frontend Engineer.', '5 of 6 listed skills appear in your resume.'],
  gaps: ['On-site role in Chennai; you preferred Bengaluru or remote.', 'Mid-level role may be below your experience.'],
});

const jPixel = insertJob({
  title: 'Junior Web Developer',
  company: 'PixelWorks Studio',
  location: 'Remote',
  workplace: 'remote',
  salary: '₹4,00,000 – ₹6,00,000',
  source: 'arbeitnow',
  ats: 'external',
  url: 'https://pixelworks.example/jobs/junior-web-developer',
  tags: ['WordPress', 'PHP', 'JavaScript'],
  description: 'PixelWorks Studio needs a Junior Web Developer to build WordPress sites with PHP, JavaScript, HTML and CSS. Entry level. Remote.',
  postedAgo: 6 * D,
  score: 28,
  recommendation: 'skip',
  matched: ['JavaScript', 'HTML', 'CSS'],
  missing: ['PHP', 'WordPress'],
  reasons: ['Adjacent role to Frontend Engineer.'],
  gaps: ['Role is entry level; you have 5 years of experience.', 'Pay is well below your expectation.'],
  excludedReason: 'Entry-level role far below your seniority and salary target.',
  firstRun: run1,
});

/* ------------------------------- applications ------------------------------ */

type JobLite = { title: string; company: string; matchedSkills: string[] };

function letterFor(job: JobLite): string {
  return localCoverLetter({ title: job.title, company: job.company, matchedSkills: job.matchedSkills }, settings.profile, job.matchedSkills);
}

interface DemoAppDef {
  jobId: number;
  status: ApplicationStatus;
  stage?: ApplicationStage;
  holdReason?: HoldReason;
  mode?: 'auto' | 'approved';
  coverLetter?: string;
  confirmation?: string;
  confirmationUrl?: string;
  failureReason?: string;
  pendingQuestions?: string[];
  answersUsed?: { question: string; answer: string }[];
  attempts?: number;
  createdAgo: number;
  lastAttemptAgo?: number;
  submittedAgo?: number;
  runId?: number;
}

function insertApp(d: DemoAppDef): number {
  const created = isoAgo(d.createdAgo);
  const updated = isoAgo(Math.min(d.createdAgo, d.submittedAgo ?? d.lastAttemptAgo ?? d.createdAgo));
  const res = db
    .prepare(
      `INSERT INTO applications (job_id, status, stage, hold_reason, mode, created_at, updated_at, submitted_at, last_attempt_at, attempts, resume_id, cover_letter, confirmation, confirmation_url, failure_reason, pending_questions, answers_used, screenshot_file, run_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`,
    )
    .run(
      d.jobId,
      d.status,
      d.stage ?? 'pending',
      d.holdReason ?? null,
      d.mode ?? 'auto',
      created,
      updated,
      d.submittedAgo !== undefined ? isoAgo(d.submittedAgo) : null,
      d.lastAttemptAgo !== undefined ? isoAgo(d.lastAttemptAgo) : null,
      d.attempts ?? 0,
      resume.id,
      d.coverLetter ?? '',
      d.confirmation ?? '',
      d.confirmationUrl ?? '',
      d.failureReason ?? '',
      JSON.stringify(d.pendingQuestions ?? []),
      JSON.stringify(d.answersUsed ?? []),
      d.runId ?? run2,
    );
  return Number(res.lastInsertRowid);
}

// 1. Supabase — submitted and confirmed.
insertApp({
  jobId: jSupabase,
  status: 'submitted',
  stage: 'applied',
  mode: 'approved',
  coverLetter: letterFor({ title: 'Senior Frontend Engineer', company: 'Supabase', matchedSkills: ['React', 'TypeScript', 'Next.js', 'Design Systems'] }),
  confirmation: 'Thank you for applying to Supabase! We received your application and will be in touch.',
  confirmationUrl: 'https://job-boards.greenhouse.io/supabase/jobs/5412345001',
  answersUsed: [
    { question: 'Are you authorised to work in the location of this role?', answer: 'Yes, I am authorised to work in India without sponsorship.' },
    { question: 'How did you hear about Supabase?', answer: 'LinkedIn' },
  ],
  attempts: 1,
  createdAgo: 2 * H - 62000,
  lastAttemptAgo: 2 * H - 62000,
  submittedAgo: 2 * H - 86000,
});

// 2. Linear — waiting for approval.
insertApp({
  jobId: jLinear,
  status: 'needs_review',
  holdReason: 'approval',
  mode: 'auto',
  coverLetter: letterFor({ title: 'Senior Product Engineer (Frontend)', company: 'Linear', matchedSkills: ['React', 'TypeScript', 'GraphQL', 'Design Systems'] }),
  attempts: 0,
  createdAgo: 2 * H - 50000,
});

// 3. Figma — needs answers to two questions.
insertApp({
  jobId: jFigma,
  status: 'needs_review',
  holdReason: 'unknown_questions',
  mode: 'auto',
  coverLetter: letterFor({ title: 'Frontend Engineer, Design Systems', company: 'Figma', matchedSkills: ['React', 'TypeScript', 'Design Systems', 'Figma'] }),
  pendingQuestions: [
    'What is your expected annual salary in USD?',
    'Have you previously worked with Figma as a contractor or employee?',
  ],
  answersUsed: [{ question: 'Are you authorised to work in the country of this role?', answer: 'Yes, I am authorised to work in India.' }],
  attempts: 1,
  createdAgo: 2 * H - 52000,
  lastAttemptAgo: 2 * H - 54000,
});

// 4. Deel — paused on a security check.
insertApp({
  jobId: jDeel,
  status: 'needs_review',
  holdReason: 'captcha',
  mode: 'auto',
  coverLetter: letterFor({ title: 'Senior React Developer', company: 'Deel', matchedSkills: ['React', 'TypeScript', 'GraphQL'] }),
  failureReason: 'The job site showed a security check (CAPTCHA) before the application could be submitted.',
  attempts: 1,
  createdAgo: 2 * H - 52000,
  lastAttemptAgo: 2 * H - 53000,
});

// 5. Vercel — failed after one retry.
insertApp({
  jobId: jVercel,
  status: 'failed',
  mode: 'auto',
  coverLetter: letterFor({ title: 'Full Stack Engineer', company: 'Vercel', matchedSkills: ['Next.js', 'React', 'TypeScript', 'Node.js'] }),
  failureReason: 'Timed out waiting for the confirmation page after clicking Submit. Check the job page before retrying.',
  attempts: 2,
  createdAgo: 2 * H - 56000,
  lastAttemptAgo: 2 * H - 126000,
});

// 6. Freshworks — company site, manual apply.
insertApp({
  jobId: jFreshworks,
  status: 'manual_required',
  mode: 'auto',
  coverLetter: letterFor({ title: 'Senior Frontend Engineer', company: 'Freshworks', matchedSkills: ['React', 'TypeScript', 'Node.js', 'GraphQL'] }),
  failureReason: 'This employer uses a company application page. Open the job and apply there.',
  attempts: 0,
  createdAgo: 25 * H,
  runId: run1,
});

/* ------------------------------ job statuses ------------------------------- */

setJobStatus(jSupabase, 'applied');
setJobStatus(jLinear, 'needs_review');
setJobStatus(jFigma, 'needs_review');
setJobStatus(jDeel, 'needs_review');
setJobStatus(jVercel, 'failed');
setJobStatus(jFreshworks, 'manual_required');
setJobStatus(jPixel, 'skipped');

/* ------------------------------- answer bank ------------------------------- */

const bank: [string, string][] = [
  ['Are you authorised to work in the location of this role?', 'Yes, I am authorised to work in India without sponsorship.'],
  ['How did you hear about us?', 'LinkedIn'],
  ['What is your notice period?', '2 weeks'],
];
for (const [q, a] of bank) dbm.addAnswer(q, a);

console.log('Demo data ready:');
console.log(`  Profile: Ananya Sharma (Senior Frontend Engineer, Bengaluru)`);
console.log(`  Jobs: 11 · Applications: 6 · Runs: 2 · Resume: ${resume.originalName}`);
console.log(`  Start the demo server with:  JOBLOOP_DATA_DIR=./data-demo JOBLOOP_DEMO=1 npm start`);
