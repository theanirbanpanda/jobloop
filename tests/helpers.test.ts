import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAts,
  escapeCsv,
  htmlToText,
  isValidEmail,
  localDate,
  parseGreenhouseUrl,
  splitList,
  validTime,
} from '../server/util.js';
import { extractSkills } from '../server/skills.js';
import { inferYearsExperience } from '../server/resume.js';
import { answerExperienceQuestion } from '../server/apply/browser.js';
import { scoreJob, type ScoreContext } from '../server/matcher.js';
import { educationBar, parseExperienceRequirement, parseMonthlySalary } from '../shared/checks.js';
import { extractJobLinks, humanizeSlug, parseAtsHints, postingsFromHtml } from '../server/jobpage.js';
import type { JobRecord, Preferences, Profile } from '../shared/types.js';
import { DEFAULT_PREFERENCES, DEFAULT_PROFILE } from '../shared/types.js';

test('htmlToText turns escaped HTML into clean text', () => {
  const raw = '&lt;p&gt;Build &amp;amp; ship &lt;b&gt;React&lt;/b&gt; apps&lt;/p&gt;&lt;ul&gt;&lt;li&gt;One&lt;/li&gt;&lt;li&gt;Two&lt;/li&gt;&lt;/ul&gt;';
  const text = htmlToText(raw);
  assert.match(text, /Build & ship React apps/);
  assert.match(text, /• One/);
  assert.match(text, /• Two/);
  assert.doesNotMatch(text, /<|&lt;|&amp;/);
});

test('detectAts recognises supported applicant tracking systems', () => {
  assert.equal(detectAts('https://job-boards.greenhouse.io/figma/jobs/123'), 'greenhouse');
  assert.equal(detectAts('https://boards.greenhouse.io/stripe'), 'greenhouse');
  assert.equal(detectAts('https://jobs.lever.co/deel/abc/apply'), 'lever');
  assert.equal(detectAts('https://jobs.ashbyhq.com/linear/abc/application'), 'ashby');
  assert.equal(detectAts('https://careers.example.com/jobs/1'), 'external');
  assert.equal(detectAts('not a url'), 'external');
});

test('parseGreenhouseUrl reads boards and job ids', () => {
  assert.deepEqual(parseGreenhouseUrl('https://job-boards.greenhouse.io/figma/jobs/5426468004'), {
    board: 'figma',
    jobId: '5426468004',
  });
  assert.deepEqual(parseGreenhouseUrl('https://boards.greenhouse.io/embed/job_app?for=stripe&token=12345'), {
    board: 'stripe',
    jobId: '12345',
  });
});

test('escapeCsv quotes commas, quotes and newlines', () => {
  assert.equal(escapeCsv('plain'), 'plain');
  assert.equal(escapeCsv('a, b'), '"a, b"');
  assert.equal(escapeCsv('say "hi"'), '"say ""hi"""');
  assert.equal(escapeCsv(null), '');
});

test('small validators behave', () => {
  assert.equal(validTime('09:00'), true);
  assert.equal(validTime('24:00'), false);
  assert.equal(validTime('9:00'), false);
  assert.equal(isValidEmail('a@b.co'), true);
  assert.equal(isValidEmail('a@b'), false);
  assert.deepEqual(splitList('React, TypeScript\nNode.js'), ['React', 'TypeScript', 'Node.js']);
});

test('localDate uses the chosen time zone', () => {
  const iso = '2026-01-01T20:00:00.000Z';
  assert.equal(localDate(iso, 'UTC'), '2026-01-01');
  assert.equal(localDate(iso, 'Asia/Kolkata'), '2026-01-02');
});

test('extractSkills finds known skills from a resume', () => {
  const skills = extractSkills('Senior engineer with React, TypeScript, Next.js, Node.js, GraphQL and AWS experience.');
  assert.ok(skills.includes('React'));
  assert.ok(skills.includes('TypeScript'));
  assert.ok(skills.includes('Next.js'));
  assert.ok(skills.includes('Node.js'));
  assert.ok(skills.includes('GraphQL'));
  assert.ok(skills.includes('AWS'));
  assert.ok(!skills.includes('Python'));
});

function job(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id: 1,
    fingerprint: 'test:1',
    source: 'greenhouse',
    externalId: '1',
    url: 'https://job-boards.greenhouse.io/acme/jobs/1',
    applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/1',
    ats: 'greenhouse',
    title: 'Senior Frontend Engineer',
    company: 'Acme',
    location: 'Remote',
    workplace: 'remote',
    employmentType: 'Full-time',
    salary: '',
    description:
      'We need a Senior Frontend Engineer with React, TypeScript, Next.js, Node.js, GraphQL, CSS and design systems experience. 4+ years required. CI/CD and AWS are a plus.',
    tags: [],
    postedAt: new Date().toISOString(),
    discoveredAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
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
    ...overrides,
  };
}

const profile: Profile = { ...DEFAULT_PROFILE, yearsExperience: '5', location: 'Bengaluru, India' };
const prefs: Preferences = {
  ...DEFAULT_PREFERENCES,
  titles: ['Senior Frontend Engineer', 'Frontend Engineer'],
  locations: ['Bengaluru', 'Remote'],
  minScore: 62,
};
const ctx: ScoreContext = {
  resumeText: 'Senior Frontend Engineer with 5 years of experience in React, TypeScript, Next.js, Node.js, GraphQL, AWS, Docker, CSS and CI/CD.',
  resumeSkills: ['React', 'TypeScript', 'Next.js', 'Node.js', 'GraphQL', 'AWS', 'Docker', 'CSS', 'CI/CD', 'Design Systems'],
  profile,
  preferences: prefs,
};

test('scoreJob gives a strong match for an aligned role', () => {
  const result = scoreJob(job(), ctx);
  assert.ok(result.score >= 80, `expected strong score, got ${result.score}`);
  assert.equal(result.recommendation, 'strong');
  assert.equal(result.excludedReason, null);
  assert.ok(result.matchedSkills.includes('React'));
  assert.ok(result.reasons.length > 0);
});

test('scoreJob skips an unrelated title', () => {
  const result = scoreJob(job({ title: 'Warehouse Operations Manager', description: 'Manage warehouse shifts and inventory.' }), ctx);
  assert.equal(result.recommendation, 'skip');
});

test('scoreJob respects excluded companies and keywords', () => {
  const excludedCompany = scoreJob(job(), { ...ctx, preferences: { ...prefs, excludeCompanies: ['Acme'] } });
  assert.equal(excludedCompany.recommendation, 'skip');
  assert.match(excludedCompany.excludedReason ?? '', /Excluded company/);

  const excludedKeyword = scoreJob(job({ description: `${job().description} This is an unpaid internship.` }), {
    ...ctx,
    preferences: { ...prefs, excludeKeywords: ['unpaid'] },
  });
  assert.equal(excludedKeyword.recommendation, 'skip');
  assert.match(excludedKeyword.excludedReason ?? '', /Excluded keyword/);
});

test('scoreJob drops on-site roles when the user asked for remote only', () => {
  const result = scoreJob(job({ location: 'New York, NY', workplace: 'onsite', source: 'greenhouse' }), {
    ...ctx,
    preferences: { ...prefs, remote: 'remote' },
  });
  assert.equal(result.recommendation, 'skip');
  assert.match(result.excludedReason ?? '', /remote/i);
});

test('scoreJob keeps a remote role when remote only is requested', () => {
  const result = scoreJob(job({ location: 'Remote (Global)', workplace: 'remote' }), {
    ...ctx,
    preferences: { ...prefs, remote: 'remote' },
  });
  assert.notEqual(result.recommendation, 'skip');
  assert.ok(result.score >= 62);
});

test('educationBar reads MBA and tier-1 college bars, not bare skill lists', () => {
  assert.equal(educationBar('Qualification: MBA from a reputable institute.'), 'MBA');
  assert.equal(educationBar('MBA preferred.'), 'MBA');
  assert.equal(educationBar("Education: Bachelor's degree from a Tier 1 institution."), 'tier-1 college');
  assert.equal(educationBar('Graduate from IIT or NIT preferred.'), 'IIT');
  assert.equal(educationBar('Skills: Market Research, Project Management, MBA, Data Science.'), null);
  assert.equal(educationBar('Product Manager role. 1-2 years of experience.'), null);
});

test('parseExperienceRequirement keeps a stated range over its upper single-year match', () => {
  assert.deepEqual(parseExperienceRequirement('Product Manager role. 2-5 years of experience.'), {
    min: 2,
    max: 5,
    text: '2-5 years',
  });
});

test('parseMonthlySalary reads Indian pay formats and does not guess', () => {
  assert.deepEqual(parseMonthlySalary('₹6L - ₹10L / yr'), { min: 50000, max: 83333 });
  assert.deepEqual(parseMonthlySalary('12 - 18 Lakh/Yr'), { min: 100000, max: 150000 });
  assert.deepEqual(parseMonthlySalary('₹40,000 - ₹60,000 per month'), { min: 40000, max: 60000 });
  assert.deepEqual(parseMonthlySalary('Stipend: ₹45,000 per month'), { min: 45000, max: 45000 });
  assert.deepEqual(parseMonthlySalary('Rs. 300,000 - Rs. 500,000'), { min: 25000, max: 41667 });
  assert.equal(parseMonthlySalary('Best in industry'), null);
  assert.equal(parseMonthlySalary('$130,000 – $170,000'), null);
  assert.equal(parseMonthlySalary('', 'We serve 20 lakh users across India.'), null);
  assert.deepEqual(parseMonthlySalary('', 'Salary: ₹8L - ₹15L per annum. 2-5 years of experience.'), {
    min: 66667,
    max: 125000,
  });
});

test('scoreJob applies experience, internship and pay filters', () => {
  const pmPrefs: Preferences = {
    ...prefs,
    titles: ['Product Manager', 'Product Management Intern'],
    locations: [],
    minScore: 62,
    maxExperienceYears: 2,
    includeInternships: true,
    minMonthlySalary: 40000,
    requireKnownSalary: true,
  };
  const base = job({
    title: 'Product Manager',
    salary: '₹8L - ₹15L / yr',
    description: 'Product Manager role. 2-5 years of experience. Salary ₹8L - ₹15L per year.',
  });
  const ok = scoreJob(base, { ...ctx, preferences: pmPrefs });
  assert.notEqual(ok.recommendation, 'skip');
  assert.equal(ok.excludedReason, null);

  const tooSenior = scoreJob(job({ ...base, description: 'Product Manager role. 4+ years of experience. Salary ₹8L - ₹15L per year.' }), {
    ...ctx,
    preferences: pmPrefs,
  });
  assert.match(tooSenior.excludedReason ?? '', /above your 2-year limit/);

  const lowPay = scoreJob(job({ ...base, salary: '₹3L - ₹5L / yr', description: 'Product Manager role. 1-2 years of experience. Salary ₹3L - ₹5L per year.' }), {
    ...ctx,
    preferences: pmPrefs,
  });
  assert.match(lowPay.excludedReason ?? '', /below your/);

  const noPay = scoreJob(job({ ...base, salary: '', description: 'Product Manager role. 1-2 years of experience.' }), {
    ...ctx,
    preferences: pmPrefs,
  });
  assert.match(noPay.excludedReason ?? '', /Pay is not listed/);

  const intern = scoreJob(
    job({
      ...base,
      title: 'Product Management Intern',
      salary: '₹45,000 / month',
      description: 'Internship for freshers. Stipend ₹45,000 per month.',
    }),
    { ...ctx, preferences: pmPrefs },
  );
  assert.equal(intern.excludedReason, null);
  assert.notEqual(intern.recommendation, 'skip');

  const noIntern = scoreJob(
    job({ ...base, title: 'Product Management Intern', salary: '₹45,000 / month', description: 'Internship for freshers. Stipend ₹45,000 per month.' }),
    { ...ctx, preferences: { ...pmPrefs, includeInternships: false } },
  );
  assert.match(noIntern.excludedReason ?? '', /Internship/);
});

test('inferYearsExperience reads explicit statements and dated roles', () => {
  assert.equal(inferYearsExperience('Software Engineer with 3 years of experience building web apps.'), '3');
  assert.equal(inferYearsExperience('Experience: 2.5 years in frontend development'), '2.5');
  assert.equal(inferYearsExperience('Frontend Engineer (2021 - 2023)\nBuilt React apps.'), '2');
  assert.equal(inferYearsExperience('No dates or numbers here.'), '');
});

test('answerExperienceQuestion uses total vs relevant years and threshold answers', () => {
  const p: Profile = { ...DEFAULT_PROFILE, yearsExperience: '3', relevantYears: '0' };
  assert.equal(answerExperienceQuestion('How many years of total industry experience do you have?', p), '3');
  assert.equal(answerExperienceQuestion('How many years of professional experience do you have?', p), '3');
  assert.equal(answerExperienceQuestion('How many years of experience do you have?', p), '3');
  assert.equal(answerExperienceQuestion('How many years of relevant experience do you have?', p), '0');
  assert.equal(answerExperienceQuestion('How many years of experience do you have with React?', p), '0');
  assert.equal(answerExperienceQuestion('Years of experience in frontend development?', p), '0');
  assert.equal(answerExperienceQuestion('Do you have at least 2 years of experience in a relevant domain?', p, ['Yes', 'No']), 'No');
  assert.equal(answerExperienceQuestion('Do you have 3+ years of total work experience?', p, ['Yes', 'No']), 'Yes');
  assert.equal(answerExperienceQuestion('What is your expected salary?', p), null);
  assert.equal(answerExperienceQuestion('Do you have experience with React?', p, ['Yes', 'No']), null);
});

test('scoreJob keeps India roles and fully remote roles from any country', () => {
  assert.notEqual(scoreJob(job({ location: 'Bengaluru, India', workplace: 'onsite' }), ctx).recommendation, 'skip');
  assert.notEqual(scoreJob(job({ location: 'Remote (India)', workplace: 'remote' }), ctx).recommendation, 'skip');
  assert.notEqual(scoreJob(job({ location: 'Remote (Global)', workplace: 'remote' }), ctx).recommendation, 'skip');
  const usOnly = scoreJob(job({ location: 'San Francisco, CA', workplace: 'onsite' }), ctx);
  assert.equal(usOnly.recommendation, 'skip');
  assert.match(usOnly.excludedReason ?? '', /India/);
  const usHybrid = scoreJob(job({ location: 'New York (Hybrid)', workplace: '' }), ctx);
  assert.equal(usHybrid.recommendation, 'skip');
  const euRemote = scoreJob(job({ location: 'Remote - Europe', workplace: 'remote' }), ctx);
  assert.notEqual(euRemote.recommendation, 'skip');
  assert.equal(euRemote.excludedReason, null);
  assert.ok(euRemote.gaps.some((g) => /accepts candidates in India/.test(g)));
  const remoteIntern = scoreJob(
    job({
      title: 'Product Management Intern',
      location: 'United States',
      workplace: 'Remote',
      source: 'remotive',
      description: 'Remote product internship. Work with product, design and engineering teams on user research, PRDs and roadmaps.',
    }),
    {
      ...ctx,
      preferences: {
        ...prefs,
        titles: ['Product Management Intern'],
        locations: [],
        maxExperienceYears: 2,
        includeInternships: true,
        minMonthlySalary: 40000,
        requireKnownSalary: false,
      },
    },
  );
  assert.equal(remoteIntern.excludedReason, null);
  assert.notEqual(remoteIntern.recommendation, 'skip');
  assert.ok(remoteIntern.gaps.some((g) => /accepts candidates in India/.test(g)));
});

test('scoreJob hides MBA and tier-1 college bars, boosts seed roles and demotes founder office roles', () => {
  const pmPrefs: Preferences = {
    ...prefs,
    titles: ['Product Manager', 'Associate Product Manager'],
    locations: [],
    minScore: 70,
    maxExperienceYears: 2,
    includeInternships: true,
    minMonthlySalary: 0,
    requireKnownSalary: true,
  };
  const base = job({
    title: 'Product Manager',
    location: 'Bengaluru, India',
    workplace: 'onsite',
    salary: '₹10L - ₹15L / yr',
    description:
      'Product Manager role. 1-3 years of experience. Work with React, TypeScript, Node.js and AWS on product strategy, roadmaps and metrics. Salary ₹10L - ₹15L per year.',
  });
  const ok = scoreJob(base, { ...ctx, preferences: pmPrefs });
  assert.notEqual(ok.recommendation, 'skip');

  const mba = scoreJob(job({ ...base, description: `${base.description} Qualification: MBA preferred.` }), { ...ctx, preferences: pmPrefs });
  assert.equal(mba.recommendation, 'skip');
  assert.match(mba.excludedReason ?? '', /MBA/);

  const tier1 = scoreJob(job({ ...base, description: `${base.description} Bachelor's degree from a Tier 1 college preferred.` }), { ...ctx, preferences: pmPrefs });
  assert.equal(tier1.recommendation, 'skip');
  assert.match(tier1.excludedReason ?? '', /tier-1 college/);

  const seed = scoreJob(job({ ...base, description: `${base.description} We are a seed-stage startup backed by top angels.` }), { ...ctx, preferences: pmPrefs });
  assert.notEqual(seed.recommendation, 'skip');
  assert.ok(seed.score >= ok.score);
  assert.ok(seed.reasons.some((r) => /seed or Series A/.test(r)));

  const founder = scoreJob(job({ ...base, title: "Founder's Office - Associate Product Manager" }), { ...ctx, preferences: pmPrefs });
  assert.notEqual(founder.recommendation, 'skip');
  assert.equal(founder.score, 70);
  assert.ok(founder.gaps.some((g) => /Ranked last/.test(g)));

  const d2c = scoreJob(job({ ...base, description: `${base.description} We are a D2C consumer brand.` }), { ...ctx, preferences: pmPrefs });
  assert.notEqual(d2c.recommendation, 'skip');
  assert.equal(d2c.score, 70);
  assert.ok(d2c.gaps.some((g) => /Ranked last/.test(g)));
});

test('postingsFromHtml reads schema.org JobPosting blocks, including @graph', () => {
  const html = `
    <html><head><script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[{"@type":"JobPosting","title":"Product Manager",
    "hiringOrganization":{"@type":"Organization","name":"Acme Labs"},
    "jobLocation":{"@type":"Place","address":{"addressLocality":"Pune","addressRegion":"Maharashtra","addressCountry":"IN"}},
    "employmentType":"FULL_TIME","datePosted":"2026-12-20","description":"<p>Build &amp; ship products.</p>",
    "skills":["Roadmaps","SQL"],"baseSalary":{"currency":"INR","value":{"minValue":2000000,"maxValue":3000000,"unitText":"YEAR"}}}]}
    </script></head><body></body></html>`;
  const postings = postingsFromHtml(html, 'https://acme.example/jobs/1', 'careers', 'Careers');
  assert.equal(postings.length, 1);
  assert.equal(postings[0].title, 'Product Manager');
  assert.equal(postings[0].company, 'Acme Labs');
  assert.match(postings[0].location, /Pune/);
  assert.match(postings[0].location, /India/);
  assert.equal(postings[0].salary, 'INR 2,000,000–3,000,000');
  assert.match(postings[0].description, /Build & ship products/);
  assert.ok(postings[0].tags.includes('Roadmaps'));
  assert.equal(postings[0].postedAt, '2026-12-20T00:00:00.000Z');
});

test('parseAtsHints finds applicant system boards linked from a career page', () => {
  const html = `
    <a href="https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited/jobs/1">Jobs</a>
    <a href="https://jobs.lever.co/paytm/abc">Lever</a>
    <a href="https://jobs.ashbyhq.com/bolna">Ashby</a>
    <a href="https://careers.smartrecruiters.com/Freshworks">SR</a>
    <a href="https://apply.workable.com/acme/">Workable</a>
    <a href="https://salesforce.wd12.myworkdayjobs.com/salesforce/External_Career_Site">Workday</a>`;
  const hints = parseAtsHints(html);
  assert.deepEqual(hints.greenhouse, ['razorpaysoftwareprivatelimited']);
  assert.deepEqual(hints.lever, ['paytm']);
  assert.deepEqual(hints.ashby, ['bolna']);
  assert.deepEqual(hints.smartrecruiters, ['Freshworks']);
  assert.deepEqual(hints.workable, ['acme']);
  assert.deepEqual(hints.workday, ['salesforce.wd12.myworkdayjobs.com/salesforce/External_Career_Site']);
});

test('extractJobLinks keeps same-site job pages and skips navigation links', () => {
  const html = `
    <a href="/careers/product-manager-pune-123">Product Manager</a>
    <a href="https://www.acme.example/jobs/software-engineer-456">Engineer</a>
    <a href="https://other.example/jobs/product-manager-789">Other site</a>
    <a href="/about">About</a>
    <a href="#top">Top</a>`;
  const links = extractJobLinks(html, 'https://acme.example/careers/');
  assert.deepEqual(links.sort(), [
    'https://acme.example/careers/product-manager-pune-123',
    'https://www.acme.example/jobs/software-engineer-456',
  ]);
});

test('humanizeSlug turns a job URL slug into a readable title', () => {
  assert.equal(humanizeSlug('associate-product-manager-flights'), 'Associate Product Manager Flights');
  assert.equal(humanizeSlug('ai-product-manager'), 'AI Product Manager');
});
