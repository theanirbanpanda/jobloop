import fs from 'node:fs';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import type { AnswerRule, JobRecord, Profile, Settings } from '../../shared/types.js';
import { effectiveAi, aiDraftAnswer } from '../ai.js';
import { detectAts, fetchJson, parseGreenhouseUrl } from '../util.js';

export interface ApplyInput {
  job: JobRecord;
  profile: Profile;
  resumePath: string;
  resumeText: string;
  coverLetter: string;
  answerRules: AnswerRule[];
  settings: Settings;
  headless?: boolean;
  dryRun?: boolean;
  adapterOverride?: 'greenhouse' | 'lever' | 'ashby';
  applyUrlOverride?: string;
  screenshotPath?: string;
  log?: (message: string) => void;
}

export interface ApplyOutcome {
  status: 'submitted' | 'needs_review' | 'failed';
  holdReason?: 'unknown_questions' | 'captcha' | 'submission_error' | 'approval';
  pendingQuestions?: string[];
  answersUsed?: { question: string; answer: string }[];
  confirmation?: string;
  confirmationUrl?: string;
  error?: string;
}

interface FieldContext {
  job: JobRecord;
  profile: Profile;
  coverLetter: string;
  rules: AnswerRule[];
  settings: Settings;
  resumeText: string;
  answersUsed: { question: string; answer: string }[];
}

function cleanQuestion(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\s*[*✱]\s*/g, ' ')
    .replace(/\bSelect\.\.\.\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function yesNo(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (['yes', 'true', 'y'].includes(v)) return 'Yes';
  if (['no', 'false', 'n'].includes(v)) return 'No';
  return null;
}

function fullName(p: Profile): string {
  return `${p.firstName} ${p.lastName}`.trim();
}

function countryFromLocation(location: string): string {
  const parts = location.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : location;
}

function isDeclineOption(text: string): boolean {
  return /decline|prefer not|don'?t wish|do not wish|not to answer|not to identify|not to disclose|no answer|not to self|wish to answer/i.test(text);
}

function matchNumericOption(n: number, options: string[]): string | null {
  for (const o of options) {
    const t = norm(o);
    const less = t.match(/\bless than (\d+(?:\.\d+)?)\b/);
    if (less) {
      if (n < Number.parseFloat(less[1])) return o;
      continue;
    }
    const range = t.match(/\b(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\b/);
    if (range) {
      const lo = Number.parseFloat(range[1]);
      const hi = Number.parseFloat(range[2]);
      if (n >= lo && n <= hi) return o;
      continue;
    }
    const plus = t.match(/\b(\d+(?:\.\d+)?)\s*\+|\b(\d+(?:\.\d+)?) (?:or more|and above)|more than (\d+(?:\.\d+)?)|over (\d+(?:\.\d+)?)/);
    if (plus) {
      const v = Number.parseFloat(plus[1] ?? plus[2] ?? plus[3] ?? plus[4] ?? '');
      if (Number.isFinite(v)) {
        if (/more than|over/.test(t) ? n > v : n >= v) return o;
        continue;
      }
    }
    const exact = t.match(/^(\d+(?:\.\d+)?)(?: (?:years?|yrs?))?$/);
    if (exact && n === Number.parseFloat(exact[1])) return o;
  }
  return null;
}

function matchOption(answer: string, options: string[]): string | null {
  if (!answer || !options.length) return null;
  const a = norm(answer);
  const cleaned = options.map((o) => cleanQuestion(o)).filter(Boolean);
  if (a.startsWith('decline')) {
    const d = cleaned.find(isDeclineOption);
    if (d) return d;
  }
  let hit = cleaned.find((o) => norm(o) === a);
  if (hit) return hit;
  hit = cleaned.find((o) => norm(o).startsWith(a) || a.startsWith(norm(o)));
  if (hit) return hit;
  if (a.length >= 3) {
    hit = cleaned.find((o) => norm(o).includes(a) || a.includes(norm(o)));
    if (hit) return hit;
  }
  // Numeric answers (for example years of experience) matched against options like "0-1 years" or "3+ years".
  if (/^\d+(?:\.\d+)?$/.test(a)) {
    const range = matchNumericOption(Number.parseFloat(a), cleaned);
    if (range) return range;
  }
  return null;
}

function parseYears(value: string): number | null {
  const m = String(value ?? '').match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Answers experience questions honestly using two profile numbers:
 * - total years of work experience (yearsExperience)
 * - years of experience in the target role or field (relevantYears)
 * Questions about total/industry experience use the total. Questions about a specific skill, field or
 * "relevant" experience use the relevant number. "Do you have N+ years..." questions become Yes or No.
 */
export function answerExperienceQuestion(question: string, profile: Profile, options: string[] = []): string | null {
  const q = ` ${norm(question)} `;
  const yearsWord = /\b(years?|yrs?)\b/.test(q);
  const how = /\bhow (many|much|long)\b/.test(q);
  const experience = /\bexperience\b/.test(q);
  const workYears = /\bhow long (have|has|did)\b/.test(q) && /\b(work|worked|working|experience|been)\b/.test(q);
  if (!(experience && (yearsWord || how)) && !workYears && !(yearsWord && how)) return null;
  // Questions that are not about the candidate's own experience.
  if (/\b(salary|pay|notice|relocat|sponsor|visa)\b/.test(q)) return null;

  const total = parseYears(profile.yearsExperience);
  const relevant = profile.relevantYears.trim() !== '' ? parseYears(profile.relevantYears) : total;
  if (total === null && relevant === null) return null;

  const generic =
    /\b(total|overall|professional|industry|corporate|career|work|working|full time|fulltime|software development|software engineering|information technology|computer science|it|tech|technology)\b/.test(q);
  const specificExplicit = /\brelevant\b|\bspecific\b|\bparticular\b|\bdomain\b|\bthis (role|position|field|job|domain)\b|\bthe same (role|field|position|domain)\b|\bsimilar (role|position|field|domain)\b/.test(q);
  let specific = specificExplicit;
  if (!specific && !generic) {
    // "... with React", "... in frontend development", "... using Python": a specific skill or field.
    const m = q.match(/\b(?:with|in|using|on)\s+(.+)$/);
    if (m) {
      const target = m[1]
        .replace(/\b(experience|years?|yrs?|working|work|you|have|do|did|the|a|an|as|your|current|role|position|job)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (target && !/^(total|all|general|it|this|that|which|what)$/.test(target)) specific = true;
    }
  }

  const base = specific ? (relevant ?? total) : (total ?? relevant);
  if (base === null) return null;

  const threshold = q.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b/);
  const yesNoOptions = options.length > 0 && options.every((o) => /^(yes|no)$/i.test(o.trim()));
  const booleanish =
    yesNoOptions ||
    /\b(do you|have you|are you|would you|will you|did you|can you)\b/.test(q) ||
    /\bat least\b|\bminimum\b|\bmeet\b|\brequirement\b|\brequired\b/.test(q);
  if (threshold && booleanish) {
    const need = Number.parseFloat(threshold[1]);
    return base + 1e-9 >= need ? 'Yes' : 'No';
  }
  return String(Math.round(base * 10) / 10);
}

function ruleAnswer(question: string, rules: AnswerRule[]): string | null {
  const q = norm(question);
  for (const r of rules) {
    const key = norm(r.question);
    if (key && q.includes(key)) return r.answer;
  }
  return null;
}

function standardAnswer(question: string, profile: Profile, coverLetter: string): string | null {
  const q = ` ${norm(question)} `;
  const has = (re: RegExp) => re.test(q);

  // Voluntary self-identification: decline whenever offered.
  if (has(/\b(gender|race|ethnicity|ethnic|hispanic|latino|veteran|disability|disabled|protected veteran)\b/)) {
    return 'Decline to self-identify';
  }

  // India-only agent: location questions always point to India, and "based in India?" is always Yes.
  if (/\b(are you|do you|will you|have you|can you)\b/.test(q) && has(/\b(india|indian)\b/) && !has(/\b(relocat|sponsor|visa|salary|salary expectations)\b/)) {
    return 'Yes';
  }
  if (has(/\bwork authorization\b|\bauthorized to work\b|\bright to work\b|\beligible to work\b|\blegally (able|authorized|eligible) to work\b/)) {
    return yesNo(profile.workAuthorization) ?? 'Yes';
  }
  if (has(/\bsponsor(ship|ing)?\b|\bvisa sponsorship\b/)) {
    return yesNo(profile.needsSponsorship) ?? 'No';
  }
  if (has(/\brelocat(e|ion|ing)\b/)) {
    return yesNo(profile.relocation);
  }
  if (has(/\bcover letter\b/)) return coverLetter || null;
  if (has(/\bpreferred (first )?name\b|\bnickname\b/)) return profile.firstName || null;
  if (has(/\bfirst name\b|\bgiven name\b/)) return profile.firstName || null;
  if (has(/\blast name\b|\bfamily name\b|\bsurname\b/)) return profile.lastName || null;
  // Only answer with the candidate's own name. Questions about a recruiter, a referrer, a manager or a
  // company must never receive the candidate's name.
  if (
    has(/\b(full|legal|your) name\b|\bname\b/) &&
    !has(
      /\b(user|company|refer|refers|referred|referral|referring|manager|school|university|college|file|github|linkedin|portfolio|video|someone|recruiter|friend|employee|employer|contact|emergency|supervisor|professor|teacher|spouse|partner|relative|guardian|their)\b/,
    )
  ) {
    return fullName(profile) || null;
  }
  if (has(/\bemail\b/)) return profile.email || null;
  if (has(/\bphone\b|\bmobile\b|\bcontact number\b/)) return profile.phone || null;
  if (has(/\blinkedin\b/)) return profile.linkedin || null;
  if (has(/\bgithub\b/)) return profile.github || null;
  if (has(/\bportfolio\b|\bpersonal (web)?site\b|\bwebsite\b/) && !has(/\bvideo\b|\bx\.com\b|\btwitter\b/)) {
    return profile.portfolio || null;
  }
  if (has(/\bcurrent (company|employer|organisation|organization)\b|\bcurrent company\b|\bemployer\b/)) {
    return profile.currentCompany || null;
  }
  if (has(/\bcountry\b/) && has(/\b(based|resid|living|located|from)\b/)) return countryFromLocation(profile.location) || 'India';
  if (has(/\bwhere.*(work|based)\b|\bcurrent location\b|\blocation\b|\bcity\b|\btown\b/)) return profile.location || 'India';
  if (has(/\bpronouns?\b/)) return profile.pronouns || null;
  if (has(/\bsalary\b|\bcompensation\b|\bexpected pay\b|\bpay expectation\b/)) return profile.expectedSalary || null;
  if (has(/\bnotice period\b|\bnotice\b/)) return profile.noticePeriod || null;
  if (has(/\bstart date\b|\bwhen can you start\b|\bavailable to start\b|\bavailability\b/)) return profile.startDate || null;
  if (has(/\bhow did you hear\b|\bhear about (us|this|the role|this role|this job)\b|\bhow did you find\b|\breferral source\b/)) {
    return profile.howDidYouHear || null;
  }
  if (has(/\bconsent\b|\bprivacy\b|\bterms\b|\backnowledg/)) {
    return profile.consentToTerms ? 'Yes' : null;
  }
  return null;
}

async function resolveAnswer(
  ctx: FieldContext,
  question: string,
  kind: 'text' | 'choice' | 'file',
  options: string[],
  opts: { allowAi: boolean },
): Promise<string | null> {
  if (kind === 'file') return null;
  const q = cleanQuestion(question);
  const fromRule = ruleAnswer(q, ctx.rules);
  const fromExperience = fromRule ? null : answerExperienceQuestion(q, ctx.profile, options);
  let answer = fromRule ?? fromExperience ?? standardAnswer(q, ctx.profile, ctx.coverLetter);
  if (!answer && opts.allowAi && kind === 'text') {
    const sensitive =
      /\b(disability|disabled|veteran|gender|race|ethnic|hispanic|latino|lgbtq|transgender|conviction|felony|criminal|background check|drug test|security clearance|signature|date of birth|ssn|social security|passport|national id|bank account|citizenship|non[- ]compete|lawful|arrest|offense|offence)\b|\brefer(?:red|ral|ring)?\b/i.test(q);
    const ai = effectiveAi(ctx.settings);
    if (!sensitive && ai.enabled && ctx.settings.automation.aiTailor) {
      const drafted = await aiDraftAnswer(
        ai,
        q,
        { title: ctx.job.title, company: ctx.job.company, description: ctx.job.description },
        ctx.resumeText,
        ctx.profile,
      );
      if (drafted) answer = drafted;
    }
  }
  if (!answer) return null;
  if (options.length) {
    const picked = matchOption(answer, options);
    if (picked) {
      ctx.answersUsed.push({ question: q, answer: picked });
      return picked;
    }
    // Salary expectations often need a number for a numeric field. Keep the literal answer for text inputs,
    // but a select/radio answer that does not match an option is unresolved.
    if (kind === 'choice') return null;
  }
  ctx.answersUsed.push({ question: q, answer });
  return answer;
}

async function openPage(page: Page, url: string): Promise<void> {
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(50000);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 50000 });
  await page.waitForTimeout(1200);
}

async function dismissCookieBanner(page: Page): Promise<void> {
  const candidates = [
    page.locator('#onetrust-accept-btn-handler'),
    page.getByRole('button', { name: /^(accept|accept all|deny|deny all)$/i }).first(),
  ];
  for (const btn of candidates) {
    try {
      if ((await btn.count()) && (await btn.first().isVisible())) {
        await btn.first().click({ timeout: 2000 });
        await page.waitForTimeout(350);
        return;
      }
    } catch {
      // ignore
    }
  }
}

async function robustFill(loc: Locator, value: string): Promise<void> {
  await loc.click({ timeout: 5000 }).catch(() => {});
  await loc.fill('');
  await loc.fill(value);
  await loc.press('Tab').catch(() => {});
  const current = await loc.inputValue().catch(() => value);
  if (current !== value) {
    await loc.click({ timeout: 5000 }).catch(() => {});
    await loc.fill('');
    await loc.pressSequentially(value, { delay: 4 });
    await loc.press('Tab').catch(() => {});
  }
}

async function uploadResume(page: Page, locator: Locator, input: ApplyInput): Promise<boolean> {
  try {
    if (!(await locator.count())) return false;
    await locator.first().setInputFiles(input.resumePath);
    return true;
  } catch (err) {
    input.log?.(`Resume upload failed: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

function attrSelector(name: string, value: string): string {
  return `[${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

function fieldLocator(page: Page, id: string, name?: string | null): Locator {
  if (id) return page.locator(attrSelector('id', id)).first();
  return page.locator(attrSelector('name', name ?? '')).first();
}

interface DomField {
  id: string;
  name: string;
  tag: string;
  type: string;
  label: string;
  required: boolean;
  options: string[];
  visible: boolean;
}

async function scanDomFields(page: Page): Promise<DomField[]> {
  return await page.evaluate(() => {
    const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
    const skip = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'radio', 'checkbox']);
    const labelFor = (el: Element): string => {
      const aria = el.getAttribute('aria-label');
      if (aria) return aria;
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const t = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
        if (t.trim()) return t;
      }
      if (el.id) {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) return clean(l.textContent);
      }
      const l = el.closest('label');
      if (l) return clean(l.textContent);
      const entry = el.closest('.ashby-application-form-field-entry, [data-field-path], [class*="question"], [class*="field"]');
      if (entry) {
        const labelLike = entry.querySelector('label, legend, [class*="label"]');
        if (labelLike) return clean(labelLike.textContent);
        return clean(entry.textContent).slice(0, 180);
      }
      return '';
    };
    return Array.from(document.querySelectorAll('input, textarea, select'))
      .map((node) => {
        const el = node as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        const type = (el.getAttribute('type') || (el.tagName === 'TEXTAREA' ? 'textarea' : el.tagName === 'SELECT' ? 'select' : 'text')).toLowerCase();
        const rawLabel = labelFor(el);
        const explicitRequired = el.hasAttribute('required') || el.getAttribute('aria-required') === 'true';
        const labelRequired = /\*\s*$/.test(rawLabel) || /\*/.test(rawLabel) || el.closest('[class*="required"]') !== null;
        const options =
          el.tagName === 'SELECT'
            ? Array.from((el as HTMLSelectElement).options).map((o) => clean(o.textContent)).filter((t) => t && !/^select(\.\.\.| an option| one)?$/i.test(t))
            : [];
        return {
          id: el.id || '',
          name: el.getAttribute('name') || '',
          tag: el.tagName.toLowerCase(),
          type,
          label: clean(rawLabel.replace(/\s*[*✱]\s*/g, ' ')),
          required: explicitRequired || labelRequired,
          options,
          visible: Boolean(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && !skip.has(type),
        };
      })
      .filter((f) => f.visible && !f.id.startsWith('g-recaptcha') && !f.name.startsWith('g-recaptcha'));
  });
}

async function captchaVisible(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    const url = frame.url();
    if (!/hcaptcha|captcha|challenges\.cloudflare|turnstile/i.test(url)) continue;
    try {
      const title = await frame.title().catch(() => '');
      const challenge = await frame
        .locator('#challenge-stage, .challenge-container, #checkbox, input[type="checkbox"], textarea')
        .first()
        .isVisible({ timeout: 200 })
        .catch(() => false);
      if (challenge && !/checkbox for/i.test(title) && !/hcaptcha/i.test(title)) return true;
      // A visible challenge iframe is usually larger than the tiny checkbox widget (which stays hidden on most Lever forms).
      const el = await frame.frameElement();
      const box = await el.boundingBox().catch(() => null);
      const style = await el.evaluate((e) => {
        const s = getComputedStyle(e as Element);
        return { visibility: s.visibility, display: s.display, opacity: s.opacity };
      });
      if (box && box.width > 250 && box.height > 150 && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0') {
        return true;
      }
    } catch {
      // ignore cross-origin timing issues
    }
  }
  return false;
}

async function visibleErrorText(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => {
      const nodes = Array.from(
        document.querySelectorAll('[role="alert"], [class*="error" i], [aria-invalid="true"], [data-testid*="error" i]'),
      );
      const texts = nodes
        .filter((n) => (n as HTMLElement).offsetParent !== null)
        .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
        .filter((t) => t.length > 3 && t.length < 300);
      return Array.from(new Set(texts)).slice(0, 4).join(' | ');
    });
  } catch {
    return '';
  }
}

interface SubmitOutcome {
  status: 'submitted' | 'needs_review' | 'failed';
  holdReason?: ApplyOutcome['holdReason'];
  confirmation?: string;
  confirmationUrl?: string;
  error?: string;
}

async function clickAndWaitForSubmit(
  page: Page,
  submit: Locator,
  input: ApplyInput,
  formGoneCheck: () => Promise<boolean>,
): Promise<SubmitOutcome> {
  if (input.dryRun) {
    return { status: 'needs_review', holdReason: 'approval', error: 'Dry run: form was filled but not submitted.' };
  }
  const beforeUrl = page.url();
  const beforeText = await page.locator('body').innerText().catch(() => '');
  if (!(await submit.count())) return { status: 'failed', error: 'Submit button was not found on this form.' };
  await submit.first().scrollIntoViewIfNeeded().catch(() => {});
  await submit.first().click({ timeout: 10000 });
  input.log?.('Submit clicked. Waiting for confirmation…');

  for (let i = 0; i < 28; i++) {
    await page.waitForTimeout(1000);
    const url = page.url();
    const text = await page.locator('body').innerText().catch(() => '');
    if (await captchaVisible(page)) {
      return { status: 'needs_review', holdReason: 'captcha', error: 'A security check (CAPTCHA) appeared. Open the job page to finish this application yourself.' };
    }
    // Only treat a challenge as blocking when it was not already part of the job description.
    const lower = text.toLowerCase();
    const baseline = beforeText.toLowerCase();
    if (!/verify (that )?you are (a )?human|possible spam|i'?m not a robot|security check|complete the challenge/.test(baseline)) {
      if (/verify (that )?you are (a )?human|possible spam|flagged as possible spam|i'?m not a robot|complete the challenge/i.test(lower)) {
        return { status: 'needs_review', holdReason: 'captcha', error: 'A security check (CAPTCHA) appeared. Open the job page to finish this application yourself.' };
      }
    }
    const success =
      /application (has been |was )?submitted|thank you for applying|thanks for applying|thank you for your application|your application (has been |was )?(received|submitted)|application received|successfully submitted|we('| ha)ve received your application|application complete/i.test(
        text,
      );
    const urlChanged = url !== beforeUrl && /thanks|thank|confirmation|success|submitted/i.test(url);
    if (success && (urlChanged || (await formGoneCheck()) || /application (has been |was )?submitted|thank you for applying|thanks for applying|application received/i.test(text))) {
      const confirmLine =
        text
          .split('\n')
          .map((l) => l.trim())
          .find((l) => /thank|received|submitted|confirmation/i.test(l)) ?? 'Application submitted';
      return { status: 'submitted', confirmation: confirmLine.slice(0, 240), confirmationUrl: url };
    }
    const errors = await visibleErrorText(page);
    if (errors && i >= 2) {
      return { status: 'needs_review', holdReason: 'submission_error', error: `The form did not submit: ${errors}` };
    }
  }
  const errors = await visibleErrorText(page);
  return {
    status: 'needs_review',
    holdReason: 'submission_error',
    error: errors ? `The form did not submit: ${errors}` : 'No confirmation appeared after submitting. Open the job page to check the status.',
  };
}

/* -------------------------------- Greenhouse ------------------------------- */

interface GhQuestion {
  label?: string;
  required?: boolean;
  fields?: { name?: string; type?: string; values?: (string | { label?: string; value?: string })[] }[];
}

async function readGreenhouseQuestions(url: string): Promise<GhQuestion[] | null> {
  const parsed = parseGreenhouseUrl(url);
  if (!parsed) return null;
  try {
    const data = await fetchJson<{ questions?: GhQuestion[] }>(
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(parsed.board)}/jobs/${encodeURIComponent(parsed.jobId)}?questions=true`,
      { timeoutMs: 20000 },
    );
    return Array.isArray(data.questions) ? data.questions : [];
  } catch {
    return null;
  }
}

async function selectGreenhouseOption(page: Page, fieldName: string, optionLabel: string, typeToSearch = false): Promise<boolean> {
  const hidden = page.locator(attrSelector('id', fieldName)).first();
  if (!(await hidden.count())) return false;
  const control = hidden.locator('xpath=ancestor::div[contains(@class,"select__control")][1]');
  if (!(await control.count())) return false;
  await control.first().scrollIntoViewIfNeeded().catch(() => {});
  await control.first().click({ timeout: 5000 }).catch(() => {});
  if (typeToSearch) {
    // Type directly into the combobox input. Page-level keyboard typing can land elsewhere on the page.
    await hidden.click({ timeout: 5000 }).catch(() => {});
    const query = optionLabel.split(',')[0].trim() || optionLabel;
    await hidden.pressSequentially(query, { delay: 25 }).catch(() => {});
    await page.waitForTimeout(900);
  } else {
    await page.waitForTimeout(200);
  }
  // Only visible options: some forms keep hidden copies of their option lists in the DOM.
  const options = page.locator('[role="option"]:visible');
  for (let w = 0; w < 12; w++) {
    if ((await options.count()) > 0) break;
    await page.waitForTimeout(250);
  }
  const count = await options.count();
  const labels: string[] = [];
  for (let i = 0; i < Math.min(count, 80); i++) labels.push((await options.nth(i).innerText().catch(() => '')).trim());
  let idx = labels.findIndex((l) => norm(l) === norm(optionLabel));
  if (idx < 0) idx = labels.findIndex((l) => norm(l).includes(norm(optionLabel)) || norm(optionLabel).includes(norm(l)));
  if (idx < 0 && typeToSearch && labels.length) idx = 0;
  if (idx < 0) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }
  const clicked = await options
    .nth(idx)
    .click({ timeout: 4000 })
    .then(() => true)
    .catch(() => false);
  if (!clicked) {
    // Could not pick the option. Treat the field as unanswered so the application pauses for review.
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }
  await page.waitForTimeout(200);
  return true;
}

const DIAL_CODES: [string, string[]][] = [
  ['+1', ['United States', 'United States of America', 'USA']],
  ['+44', ['United Kingdom', 'UK']],
  ['+91', ['India']],
  ['+61', ['Australia']],
  ['+49', ['Germany']],
  ['+33', ['France']],
  ['+31', ['Netherlands']],
  ['+65', ['Singapore']],
  ['+971', ['United Arab Emirates', 'UAE']],
  ['+92', ['Pakistan']],
  ['+880', ['Bangladesh']],
  ['+94', ['Sri Lanka']],
  ['+81', ['Japan']],
  ['+82', ['South Korea', 'Korea']],
  ['+86', ['China']],
  ['+55', ['Brazil']],
  ['+27', ['South Africa']],
  ['+234', ['Nigeria']],
  ['+254', ['Kenya']],
  ['+353', ['Ireland']],
  ['+64', ['New Zealand']],
  ['+34', ['Spain']],
  ['+39', ['Italy']],
  ['+41', ['Switzerland']],
  ['+46', ['Sweden']],
  ['+48', ['Poland']],
  ['+351', ['Portugal']],
  ['+972', ['Israel']],
  ['+966', ['Saudi Arabia']],
  ['+62', ['Indonesia']],
  ['+60', ['Malaysia']],
  ['+63', ['Philippines']],
  ['+84', ['Vietnam']],
  ['+66', ['Thailand']],
  ['+90', ['Turkey']],
  ['+52', ['Mexico']],
  ['+54', ['Argentina']],
];

function phoneCountries(phone: string, location: string): string[] {
  const out: string[] = [];
  const digits = phone.replace(/[^\d+]/g, '');
  const sorted = [...DIAL_CODES].sort((a, b) => b[0].length - a[0].length);
  for (const [code, names] of sorted) {
    if (digits.startsWith(code)) out.push(...names);
  }
  const country = countryFromLocation(location);
  if (country) out.push(country);
  return Array.from(new Set(out));
}

async function fillGreenhouse(page: Page, ctx: FieldContext, input: ApplyInput): Promise<string[]> {
  const pending: string[] = [];
  const f = input.job;
  const p = input.profile;
  await page.waitForSelector('#first_name', { timeout: 8000 }).catch(() => {});
  if (!(await page.locator('#first_name').count())) {
    throw new Error('Greenhouse application form did not load at the job URL.');
  }
  await robustFill(page.locator('#first_name'), p.firstName);
  await robustFill(page.locator('#last_name'), p.lastName);
  await robustFill(page.locator('#email'), p.email);
  // Phone country selector (required on many Greenhouse boards).
  if (await page.locator('#country').count()) {
    let picked = false;
    for (const name of phoneCountries(p.phone, p.location)) {
      if (await selectGreenhouseOption(page, 'country', name)) {
        picked = true;
        break;
      }
    }
    if (!picked) {
      // Try once with the location's city/country name as a fallback.
      const fallback = countryFromLocation(p.location);
      if (fallback) await selectGreenhouseOption(page, 'country', fallback);
    }
  }
  if (await page.locator('#phone').count()) await robustFill(page.locator('#phone'), p.phone);
  if (await page.locator('#candidate-location').count()) {
    const locOk = await selectGreenhouseOption(page, 'candidate-location', p.location, true);
    if (!locOk) {
      const loc = page.locator('#candidate-location');
      await robustFill(loc, p.location).catch(() => {});
      pending.push('Location (City)');
    }
  }
  if (!(await uploadResume(page, page.locator('#resume'), input))) {
    pending.push('Resume/CV');
  }
  await page.waitForTimeout(600);

  const questions = await readGreenhouseQuestions(page.url());
  if (questions) {
    for (const q of questions) {
      const label = cleanQuestion(q.label ?? '');
      const fields = q.fields ?? [];
      if (!fields.length || !label) continue;
      const chosen = fields.find((x) => x.type !== 'textarea' || !fields.some((y) => y.type === 'input_file')) ?? fields[0];
      const name = chosen.name ?? '';
      const ftype = (chosen.type ?? 'input_text').toLowerCase();
      const isFile = ftype === 'input_file';
      const isSelect = ftype.includes('select');
      if (!name) continue;
      if (['first_name', 'last_name', 'email', 'phone', 'resume', 'resume_text'].includes(name)) continue;
      if (chosen.type === 'textarea' && fields.some((y) => y.type === 'input_file')) continue;
      if (isFile) {
        if (/resume|cv/i.test(label) || name === 'resume') continue;
        if (!q.required) continue;
        if (/cover/i.test(label)) {
          pending.push(label);
        } else {
          pending.push(label);
        }
        continue;
      }
      const options = (chosen.values ?? [])
        .map((v) => (typeof v === 'string' ? v : v.label ?? v.value ?? ''))
        .map((v) => cleanQuestion(v))
        .filter(Boolean);
      const kind = isSelect ? 'choice' : 'text';
      const answer = await resolveAnswer(ctx, label, kind, options, { allowAi: Boolean(q.required) });
      const loc = page.locator(attrSelector('id', name)).first();
      if (!answer || !(await loc.count())) {
        if (q.required) pending.push(label);
        continue;
      }
      if (isSelect) {
        const ok = await selectGreenhouseOption(page, name, answer);
        if (!ok && q.required) pending.push(label);
      } else {
        try {
          await loc.scrollIntoViewIfNeeded().catch(() => {});
          if (chosen.type === 'textarea') await loc.fill(answer);
          else await robustFill(loc, answer);
        } catch {
          if (q.required) pending.push(label);
        }
      }
    }
  } else {
    // Without the public question schema, only fill fields we can identify by label.
    const domFields = await scanDomFields(page);
    const skipIds = new Set(['first_name', 'last_name', 'email', 'phone', 'candidate-location', 'country']);
    for (const d of domFields) {
      if (!d.id || skipIds.has(d.id) || d.tag === 'select' && !d.options.length) continue;
      if (d.id === 'resume') continue;
      const kind = d.tag === 'select' ? 'choice' : 'text';
      const answer = await resolveAnswer(ctx, d.label, kind, d.options, { allowAi: d.required });
      if (!answer) {
        if (d.required) pending.push(d.label);
        continue;
      }
      const loc = fieldLocator(page, d.id, d.name);
      if (d.tag === 'select') {
        await loc.selectOption({ label: answer }).catch(() => {});
      } else {
        await robustFill(loc, answer).catch(() => {});
      }
    }
  }

  // Consent checkboxes (GDPR / privacy acknowledgements).
  const checkboxes = page.locator('form#application-form input[type="checkbox"]');
  const cbCount = await checkboxes.count();
  for (let i = 0; i < cbCount; i++) {
    const cb = checkboxes.nth(i);
    if (!(await cb.isVisible().catch(() => false))) continue;
    const labelText = cleanQuestion(
      await cb.evaluate((el) => {
        const id = el.id;
        const l = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : el.closest('label');
        return (l?.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      }),
    );
    const required = await cb.evaluate((el) => el.hasAttribute('required') || el.getAttribute('aria-required') === 'true');
    if (!required) continue;
    if (/consent|privacy|terms|acknowledg|agree/i.test(labelText)) {
      if (ctx.profile.consentToTerms) await cb.check().catch(() => {});
      else pending.push(labelText || 'Consent checkbox');
    } else {
      const ans = await resolveAnswer(ctx, labelText, 'choice', ['Yes', 'No'], { allowAi: false });
      if (ans === 'Yes') await cb.check().catch(() => {});
      else if (ans !== 'No' && required) pending.push(labelText || 'Required checkbox');
    }
  }
  return Array.from(new Set(pending));
}

async function applyGreenhouse(page: Page, ctx: FieldContext, input: ApplyInput): Promise<ApplyOutcome> {
  const pending = await fillGreenhouse(page, ctx, input);
  if (pending.length) {
    return { status: 'needs_review', holdReason: 'unknown_questions', pendingQuestions: pending, answersUsed: ctx.answersUsed };
  }
  const submit = page.locator('form#application-form button[type="submit"], form button:has-text("Submit application")').first();
  const outcome = await clickAndWaitForSubmit(page, submit, input, async () => {
    const form = page.locator('form#application-form');
    return !(await form.isVisible().catch(() => false));
  });
  return { ...outcome, answersUsed: ctx.answersUsed };
}

/* ----------------------------------- Lever --------------------------------- */

async function leverQuestionInfo(q: Locator): Promise<{ label: string; required: boolean }> {
  const label = cleanQuestion(await q.locator('.application-label').first().innerText().catch(() => ''));
  const required =
    (await q.locator('.required').count()) > 0 ||
    (await q.locator('[required]').count()) > 0;
  return { label, required };
}

async function fillLever(page: Page, ctx: FieldContext, input: ApplyInput): Promise<string[]> {
  const pending: string[] = [];
  const p = input.profile;
  if (!(await page.locator('#application-form, input[name="name"]').first().count())) {
    throw new Error('Lever application form did not load at the job URL.');
  }
  await dismissCookieBanner(page);
  if (await page.locator('input[name="resume"]').count()) {
    await uploadResume(page, page.locator('input[name="resume"]'), input);
    await page.waitForTimeout(4500);
  }
  if (await page.locator('input[name="name"]').count()) await robustFill(page.locator('input[name="name"]').first(), fullName(p));
  if (await page.locator('input[name="email"]').count()) await robustFill(page.locator('input[name="email"]').first(), p.email);
  if (await page.locator('input[name="phone"]').count()) await robustFill(page.locator('input[name="phone"]').first(), p.phone);
  if (await page.locator('input[name="org"]').count() && p.currentCompany) await robustFill(page.locator('input[name="org"]').first(), p.currentCompany);

  // Location typeahead: Lever only counts a picked suggestion.
  if (await page.locator('#location-input').count() && p.location) {
    const locInput = page.locator('#location-input');
    await locInput.click().catch(() => {});
    await locInput.fill('');
    await locInput.pressSequentially(p.location, { delay: 15 });
    await page.waitForTimeout(700);
    const suggestion = page.locator('.dropdown-results .dropdown-location, #location-0').first();
    if (await suggestion.isVisible().catch(() => false)) {
      await suggestion.click().catch(() => {});
      await page.waitForTimeout(250);
    } else {
      await locInput.press('Escape').catch(() => {});
    }
  }

  // Pronoun checkboxes (optional).
  if (p.pronouns) {
    const prons = page.locator('input[name="pronouns"]');
    const n = await prons.count();
    for (let i = 0; i < n; i++) {
      const box = prons.nth(i);
      const text = await box.evaluate((el) => {
        const l = el.closest('label') || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
        return (l?.textContent || '').replace(/\s+/g, ' ').trim();
      });
      if (norm(text) === norm(p.pronouns)) {
        await box.check({ force: true }).catch(() => {});
        break;
      }
    }
  }

  // Company link questions.
  const linkInputs = page.locator('input[name^="urls["]');
  const linkCount = await linkInputs.count();
  for (let i = 0; i < linkCount; i++) {
    const el = linkInputs.nth(i);
    const name = (await el.getAttribute('name')) ?? '';
    const label = cleanQuestion(name.replace(/^urls\[|\]$/g, ''));
    const answer = await resolveAnswer(ctx, label, 'text', [], { allowAi: false });
    if (answer) await robustFill(el, answer).catch(() => {});
  }

  // All question blocks (custom, EEO, consent). Standard fields are skipped by label.
  const skip = /^(resume(\/cv)?|full name|email|phone|current location|current company|linkedin url|github url|other website url|video link url)$/i;
  const qs = page.locator('.application-question');
  const qCount = await qs.count();
  for (let i = 0; i < qCount; i++) {
    const q = qs.nth(i);
    const { label, required } = await leverQuestionInfo(q);
    if (!label || skip.test(label)) continue;
    // Skip blocks hidden completely (e.g. EEO follow-ups).
    if (!(await q.isVisible().catch(() => false))) continue;

    // Files (resume handled above; cover letter files are not auto-generated).
    const fileInputs = q.locator('input[type="file"]');
    if (await fileInputs.count()) {
      const name = (await fileInputs.first().getAttribute('name')) ?? '';
      if (name === 'resume' || /resume|cv/i.test(label)) continue;
      if (required) pending.push(label);
      continue;
    }

    if (await q.locator('select').count()) {
      const sel = q.locator('select').first();
      const options = (await sel.locator('option').allInnerTexts())
        .map((t) => cleanQuestion(t))
        .filter((t) => t && !/^select(\.\.\.| an option| one)?$/i.test(t));
      const answer = await resolveAnswer(ctx, label, 'choice', options, { allowAi: false });
      if (!answer) {
        if (required) pending.push(label);
        continue;
      }
      const values = await sel.locator('option').evaluateAll((opts) => opts.map((o) => ({ value: (o as HTMLOptionElement).value, text: (o.textContent || '').trim() })));
      const match = values.find((o) => norm(o.text) === norm(answer)) ?? values.find((o) => norm(o.text).includes(norm(answer)));
      if (match) await sel.selectOption({ value: match.value }).catch(() => {});
      else if (required) pending.push(label);
      continue;
    }

    const radios = q.locator('input[type="radio"]');
    if (await radios.count()) {
      const n = await radios.count();
      const opts: { index: number; text: string }[] = [];
      for (let j = 0; j < n; j++) {
        const text = cleanQuestion(
          await radios.nth(j).evaluate((el) => {
            const l = el.closest('label') || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
            return (l?.textContent || '').replace(/\s+/g, ' ').trim();
          }),
        );
        opts.push({ index: j, text });
      }
      const answer = await resolveAnswer(ctx, label, 'choice', opts.map((o) => o.text), { allowAi: false });
      if (!answer) {
        if (required) pending.push(label);
        continue;
      }
      const picked = opts.find((o) => norm(o.text) === norm(answer)) ?? opts.find((o) => norm(o.text).includes(norm(answer)));
      if (picked) await radios.nth(picked.index).check({ force: true }).catch(async () => {
        await q.locator('label').filter({ hasText: picked.text }).first().click().catch(() => {});
      });
      else if (required) pending.push(label);
      continue;
    }

    const checkboxes = q.locator('input[type="checkbox"]');
    if (await checkboxes.count()) {
      const n = await checkboxes.count();
      const opts: { index: number; text: string }[] = [];
      for (let j = 0; j < n; j++) {
        const text = cleanQuestion(
          await checkboxes.nth(j).evaluate((el) => {
            const l = el.closest('label') || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
            return (l?.textContent || '').replace(/\s+/g, ' ').trim();
          }),
        );
        opts.push({ index: j, text });
      }
      const isConsent = /consent|privacy|terms|acknowledg|agree/i.test(label);
      if (isConsent && n === 1) {
        if (ctx.profile.consentToTerms) await checkboxes.first().check({ force: true }).catch(() => {});
        else if (required) pending.push(label);
        continue;
      }
      const distinct = Array.from(new Set(opts.map((o) => o.text)));
      const choices = distinct.length === 2 && distinct.every((t) => /^(yes|no)$/i.test(t)) ? distinct : null;
      const answer = await resolveAnswer(ctx, label, 'choice', choices ?? distinct, { allowAi: false });
      if (!answer) {
        if (required) pending.push(label);
        continue;
      }
      const picked = opts.find((o) => norm(o.text) === norm(answer)) ?? opts.find((o) => norm(o.text).includes(norm(answer)));
      if (picked) await checkboxes.nth(picked.index).check({ force: true }).catch(() => {});
      else if (required) pending.push(label);
      continue;
    }

    const textInputs = q.locator('textarea, input[type="text"], input[type="email"], input[type="url"], input[type="number"], input[type="date"], input:not([type])');
    const n = await textInputs.count();
    for (let j = 0; j < n; j++) {
      const el = textInputs.nth(j);
      if (!(await el.isVisible().catch(() => false))) continue;
      const type = (await el.getAttribute('type')) ?? '';
      const placeholder = (await el.getAttribute('placeholder')) ?? '';
      const qLabel = n > 1 && placeholder ? `${label} (${placeholder})` : label;
      const answer = await resolveAnswer(ctx, qLabel, 'text', [], { allowAi: required });
      if (!answer) {
        if (required) pending.push(label);
        continue;
      }
      if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(answer)) await el.fill(answer).catch(() => {});
      else if (type === 'number') await el.fill(answer.replace(/[^\d.]/g, '')).catch(() => {});
      else await robustFill(el, answer).catch(() => {});
    }
  }
  return Array.from(new Set(pending));
}

async function applyLever(page: Page, ctx: FieldContext, input: ApplyInput): Promise<ApplyOutcome> {
  const pending = await fillLever(page, ctx, input);
  if (pending.length) {
    return { status: 'needs_review', holdReason: 'unknown_questions', pendingQuestions: pending, answersUsed: ctx.answersUsed };
  }
  const submit = page.locator('#btn-submit, form#application-form button[type="submit"], form#application-form button:has-text("Submit application")').first();
  const outcome = await clickAndWaitForSubmit(page, submit, input, async () => {
    const form = page.locator('#application-form');
    const stillThere = await form.isVisible().catch(() => false);
    const thanks = /\/thanks?(\b|\/|$)/.test(page.url());
    return !stillThere || thanks;
  });
  return { ...outcome, answersUsed: ctx.answersUsed };
}

/* ----------------------------------- Ashby --------------------------------- */

interface AshbyEntry {
  index: number;
  label: string;
  required: boolean;
  kind: 'yesno' | 'radio' | 'text' | 'other';
  options: string[];
}

async function scanAshbyEntries(page: Page): Promise<AshbyEntry[]> {
  return await page.evaluate(() => {
    const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').replace(/\s*[*✱]\s*/g, ' ').trim();
    const entries = Array.from(document.querySelectorAll('.ashby-application-form-field-entry'));
    return entries.map((entry, index) => {
      const labelEl = entry.querySelector('label');
      const label = clean(labelEl?.textContent) || clean(entry.textContent).slice(0, 100);
      const required = entry.querySelector('[class*="required"]') !== null || /\*/.test(entry.textContent || '');
      const yesno = entry.querySelector('.ashby-application-form-input-yesno');
      if (yesno) return { index, label, required, kind: 'yesno', options: ['Yes', 'No'] };
      const radios = Array.from(entry.querySelectorAll('input[type="radio"]'));
      if (radios.length) {
        const options = radios
          .map((r) => {
            const l = r.id ? document.querySelector(`label[for="${CSS.escape(r.id)}"]`) : r.closest('label');
            return clean(l?.textContent || r.getAttribute('aria-label'));
          })
          .filter(Boolean);
        return { index, label, required, kind: 'radio', options };
      }
      return { index, label, required, kind: 'text', options: [] };
    });
  });
}

async function fillAshby(page: Page, ctx: FieldContext, input: ApplyInput): Promise<string[]> {
  const pending: string[] = [];
  const p = input.profile;
  await page.waitForSelector('[id="_systemfield_name"]', { timeout: 12000 }).catch(() => {});
  if (!(await page.locator('[id="_systemfield_name"]').count())) {
    throw new Error('Ashby application form did not load at the job URL.');
  }
  await page.waitForTimeout(1200);
  const resumeInput = page.locator('[id="_systemfield_resume"]');
  if (!(await uploadResume(page, resumeInput, input))) pending.push('Resume');
  await page.waitForTimeout(900);
  await robustFill(page.locator('[id="_systemfield_name"]'), fullName(p));
  await robustFill(page.locator('[id="_systemfield_email"]'), p.email);
  await page.waitForTimeout(400);

  // Text, textarea and native select fields (everything except system fields).
  const fields = await scanDomFields(page);
  for (const d of fields) {
    if (d.id === '_systemfield_name' || d.id === '_systemfield_email' || d.id === '_systemfield_resume') continue;
    if (d.id.startsWith('_systemfield_') && /consent/.test(d.id)) {
      if (d.required && !ctx.profile.consentToTerms) pending.push(d.label || 'Consent');
      else if (ctx.profile.consentToTerms) await fieldLocator(page, d.id, d.name).check().catch(() => {});
      continue;
    }
    if (!d.label) continue;
    const kind = d.tag === 'select' ? 'choice' : 'text';
    const answer = await resolveAnswer(ctx, d.label, kind, d.options, { allowAi: d.required });
    if (!answer) {
      if (d.required) pending.push(d.label);
      continue;
    }
    const loc = fieldLocator(page, d.id, d.name);
    if (d.tag === 'select') {
      const ok = await loc.selectOption({ label: answer }).then(() => true).catch(() => false);
      if (!ok && d.required) pending.push(d.label);
    } else {
      const type = d.type;
      if (type === 'number') {
        const num = answer.replace(/[^\d.]/g, '');
        if (!num) {
          if (d.required) pending.push(d.label);
          continue;
        }
        await robustFill(loc, num).catch(() => {});
      } else {
        const ok = await robustFill(loc, answer).then(() => true).catch(() => false);
        if (!ok && d.required) pending.push(d.label);
      }
    }
  }

  // Yes/No button groups and radio groups.
  const entries = await scanAshbyEntries(page);
  for (const e of entries) {
    const entry = page.locator('.ashby-application-form-field-entry').nth(e.index);
    if (e.kind === 'yesno') {
      const answer = await resolveAnswer(ctx, e.label, 'choice', ['Yes', 'No'], { allowAi: false });
      if (!answer) {
        if (e.required) pending.push(e.label);
        continue;
      }
      const opt = norm(answer).startsWith('y') ? 'yes' : 'no';
      const btn = entry.locator(`.ashby-application-form-input-yesno button[data-option="${opt}"]`);
      if (await btn.count()) await btn.first().click().catch(() => {});
      else if (e.required) pending.push(e.label);
      continue;
    }
    if (e.kind === 'radio') {
      const answer = await resolveAnswer(ctx, e.label, 'choice', e.options, { allowAi: false });
      if (!answer) {
        if (e.required) pending.push(e.label);
        continue;
      }
      const radios = entry.locator('input[type="radio"]');
      const n = await radios.count();
      let picked = false;
      for (let j = 0; j < n; j++) {
        const r = radios.nth(j);
        const text = cleanQuestion(
          await r.evaluate((el) => {
            const l = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : el.closest('label');
            return (l?.textContent || '').replace(/\s+/g, ' ').trim();
          }),
        );
        if (norm(text) === norm(answer) || norm(text).includes(norm(answer))) {
          await r.check({ force: true }).catch(async () => {
            await entry.locator('label').filter({ hasText: text }).first().click().catch(() => {});
          });
          picked = true;
          break;
        }
      }
      if (!picked && e.required) pending.push(e.label);
    }
  }
  return Array.from(new Set(pending));
}

async function applyAshby(page: Page, ctx: FieldContext, input: ApplyInput): Promise<ApplyOutcome> {
  const pending = await fillAshby(page, ctx, input);
  if (pending.length) {
    return { status: 'needs_review', holdReason: 'unknown_questions', pendingQuestions: pending, answersUsed: ctx.answersUsed };
  }
  const submit = page.getByRole('button', { name: /^submit application$/i }).first();
  const outcome = await clickAndWaitForSubmit(page, submit, input, async () => {
    const box = page.locator('.ashby-application-form-container');
    return !(await box.isVisible().catch(() => false));
  });
  return { ...outcome, answersUsed: ctx.answersUsed };
}

/* --------------------------------- entrypoint ------------------------------- */

export async function applyToJob(input: ApplyInput): Promise<ApplyOutcome> {
  const url = input.applyUrlOverride || input.job.applyUrl;
  const adapter = input.adapterOverride ?? detectAts(url);
  if (adapter === 'external') {
    return { status: 'failed', error: 'This job does not use a supported application system. Apply on the company site.' };
  }
  if (!fs.existsSync(input.resumePath)) {
    return { status: 'failed', error: 'The active resume file is missing. Upload your resume again.' };
  }
  const headless = process.env.APPLY_HEADLESS === 'false' ? false : input.headless ?? input.settings.automation.headless;
  let browser: Browser | null = null;
  let page: Page | null = null;
  let finalOutcome: ApplyOutcome | null = null;
  const ctx: FieldContext = {
    job: input.job,
    profile: input.profile,
    coverLetter: input.coverLetter,
    rules: input.answerRules,
    settings: input.settings,
    resumeText: input.resumeText,
    answersUsed: [],
  };
  try {
    if (headless) {
      try {
        browser = await chromium.launch({ headless: true, channel: 'chromium' });
      } catch {
        browser = await chromium.launch({ headless: true });
      }
    } else {
      browser = await chromium.launch({ headless: false });
    }
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'en-US',
    });
    // tsx compiles named functions with an esbuild `__name` helper. Code passed to page.evaluate
    // runs in the browser, where that helper does not exist, so provide a harmless version.
    await context.addInitScript('window.__name = window.__name || function (fn) { return fn; };');
    page = await context.newPage();
    input.log?.(`Opening ${url}`);
    await openPage(page, url);
    await page.waitForTimeout(1200);
    if (adapter === 'greenhouse') finalOutcome = await applyGreenhouse(page, ctx, input);
    else if (adapter === 'lever') finalOutcome = await applyLever(page, ctx, input);
    else finalOutcome = await applyAshby(page, ctx, input);
    return finalOutcome;
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    if (process.env.JOBLOOP_DEBUG_APPLY === '1') console.error('[apply] full error:', raw);
    const first = raw.split('\n')[0];
    const waiting = raw.match(/waiting for (?:locator|selector)\((.{1,120})\)/);
    const message = waiting ? `${first} (waiting for ${waiting[1].replace(/^\s+|\s+$/g, '')})` : first;
    input.log?.(`Application error: ${message}`);
    finalOutcome = { status: 'failed', error: message, answersUsed: ctx.answersUsed };
    return finalOutcome;
  } finally {
    if (page && input.screenshotPath) {
      await page.screenshot({ path: input.screenshotPath, fullPage: false }).catch(() => {});
    }
    await browser?.close().catch(() => {});
  }
}
