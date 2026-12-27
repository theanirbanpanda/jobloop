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

test('scoreJob keeps India roles and drops roles outside India', () => {
  assert.notEqual(scoreJob(job({ location: 'Bengaluru, India', workplace: 'onsite' }), ctx).recommendation, 'skip');
  assert.notEqual(scoreJob(job({ location: 'Remote (India)', workplace: 'remote' }), ctx).recommendation, 'skip');
  assert.notEqual(scoreJob(job({ location: 'Remote (Global)', workplace: 'remote' }), ctx).recommendation, 'skip');
  const usOnly = scoreJob(job({ location: 'San Francisco, CA', workplace: 'onsite' }), ctx);
  assert.equal(usOnly.recommendation, 'skip');
  assert.match(usOnly.excludedReason ?? '', /India/);
  const euRemote = scoreJob(job({ location: 'Remote - Europe', workplace: 'remote' }), ctx);
  assert.equal(euRemote.recommendation, 'skip');
  assert.match(euRemote.excludedReason ?? '', /India/);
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
