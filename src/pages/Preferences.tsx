import { useEffect, useState } from 'react';
import { Check, ExternalLink, FileText, Upload } from 'lucide-react';
import type { Preferences as Prefs, PublicSettings, ResumeRecord } from '../../shared/types';
import { formatDate } from '../../shared/format';
import { api, errText, showcase } from '../api';
import { Field, Spinner, TagInput, Toggle, type ToastFn } from '../ui';

const ROLE_SUGGESTIONS = [
  'Product Manager',
  'AI Product Manager',
  'Associate Product Manager',
  'Product Management Intern',
  'APM',
  'Frontend Engineer',
  'Software Engineer',
  'Data Analyst',
];

const CITY_SUGGESTIONS = [
  'Pune',
  'Bengaluru',
  'Mumbai',
  'Hyderabad',
  'Chennai',
  'Delhi NCR',
  'Kolkata',
  'Remote (India)',
];

const REMOTE_OPTIONS: { value: Prefs['remote']; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'remote', label: 'Remote only' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'On-site' },
];

const BOARD_LABELS: {
  key:
    | 'linkedin'
    | 'instahyre'
    | 'internshala'
    | 'shine'
    | 'naukri'
    | 'foundit'
    | 'cutshort'
    | 'apna'
    | 'workable'
    | 'indeed'
    | 'websearch';
  label: string;
}[] = [
  { key: 'linkedin', label: 'LinkedIn Jobs' },
  { key: 'naukri', label: 'Naukri' },
  { key: 'indeed', label: 'Indeed (via web search)' },
  { key: 'foundit', label: 'Foundit (Monster India)' },
  { key: 'instahyre', label: 'Instahyre' },
  { key: 'internshala', label: 'Internshala' },
  { key: 'shine', label: 'Shine' },
  { key: 'cutshort', label: 'Cutshort' },
  { key: 'apna', label: 'Apna' },
  { key: 'workable', label: 'Workable' },
  { key: 'websearch', label: 'Web search (company career sites)' },
];

interface Props {
  settings: PublicSettings;
  toast: ToastFn;
  refresh: () => Promise<void>;
}

export default function Preferences({ settings, toast, refresh }: Props) {
  const [form, setForm] = useState<PublicSettings>(settings);
  const [dirty, setDirty] = useState(false);
  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [loadingResumes, setLoadingResumes] = useState(true);
  const [jobUrl, setJobUrl] = useState('');

  useEffect(() => {
    if (!dirty) setForm(settings);
  }, [settings, dirty]);

  useEffect(() => {
    api
      .resumes()
      .then((res) => setResumes(res.resumes))
      .catch(() => {})
      .finally(() => setLoadingResumes(false));
  }, []);

  const setPrefs = (patch: Partial<Prefs>) => {
    setForm((f) => ({ ...f, preferences: { ...f.preferences, ...patch } }));
    setDirty(true);
  };
  const setProfile = (patch: Partial<PublicSettings['profile']>) => {
    setForm((f) => ({ ...f, profile: { ...f.profile, ...patch } }));
    setDirty(true);
  };
  const setSources = (patch: Partial<PublicSettings['sources']>) => {
    setForm((f) => ({ ...f, sources: { ...f.sources, ...patch } }));
    setDirty(true);
  };

  const save = () => {
    if (!form.preferences.titles.length) {
      toast('Add at least one target role.', 'error');
      return;
    }
    const payload = {
      profile: {
        firstName: form.profile.firstName,
        lastName: form.profile.lastName,
        location: form.profile.location,
        yearsExperience: form.profile.yearsExperience,
        relevantYears: form.profile.relevantYears,
      },
      preferences: form.preferences,
      sources: {
        smartrecruiters: form.sources.smartrecruiters,
        workday: form.sources.workday,
        careers: form.sources.careers,
      },
    };
    const url = showcase.preferencesUrl(payload);
    if (!url) {
      toast('This hosted page has no GitHub repository link. Save is not available.', 'error');
      return;
    }
    window.open(url, '_blank', 'noopener');
    toast('GitHub opened in a new tab. Click "Create new issue" to save. The site updates in about 2 minutes.', 'info');
  };

  const uploadResume = () => {
    if (!showcase.resumeUploadUrl) {
      toast('This hosted page has no GitHub repository link. Upload is not available.', 'error');
      return;
    }
    window.open(showcase.resumeUploadUrl, '_blank', 'noopener');
    toast('GitHub opened in a new tab. Drag your resume file into the description box, then click "Create new issue".', 'info');
  };

  const addJob = () => {
    const url = jobUrl.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url)) {
      toast('Paste a full job link starting with https://', 'error');
      return;
    }
    const target = showcase.jobUrlIssue(url);
    if (!target) {
      toast('This hosted page has no GitHub repository link. Adding a job is not available.', 'error');
      return;
    }
    window.open(target, '_blank', 'noopener');
    setJobUrl('');
    toast('GitHub opened in a new tab. Click "Create new issue". JobLoop fetches, scores and adds the job in about 2 minutes.', 'info');
  };

  const activeResume = resumes.find((r) => r.active) ?? null;
  const prefs = form.preferences;
  const p = form.profile;
  const boards = BOARD_LABELS.filter((b) => settings.sources[b.key]).map((b) => b.label);
  const companies = [
    ...settings.sources.greenhouse,
    ...settings.sources.lever,
    ...settings.sources.ashby,
    ...settings.sources.smartrecruiters,
    ...settings.sources.workday.map((w) => w.split('/')[1] || w),
  ];
  const careerPages = settings.sources.careers;

  return (
    <div className="page">
      <div className="settings-stack">
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">What JobLoop searches for now</h3>
          </div>
          <div className="review-list">
            <div>
              <span>Target roles</span>
              <strong>{prefs.titles.length ? prefs.titles.join(', ') : 'None set'}</strong>
            </div>
            <div>
              <span>Cities</span>
              <strong>{prefs.locations.length ? prefs.locations.join(', ') : 'All of India'}</strong>
            </div>
            <div>
              <span>Work arrangement</span>
              <strong>{REMOTE_OPTIONS.find((o) => o.value === prefs.remote)?.label ?? prefs.remote}</strong>
            </div>
            <div>
              <span>Minimum match score</span>
              <strong>{prefs.minScore}%</strong>
            </div>
            <div>
              <span>Drafts per run</span>
              <strong>{prefs.maxPerRun}</strong>
            </div>
            <div>
              <span>Max job age</span>
              <strong>{prefs.maxAgeDays} days</strong>
            </div>
            <div>
              <span>Max experience asked</span>
              <strong>
                {prefs.maxExperienceYears === null
                  ? 'No limit'
                  : `${prefs.maxExperienceYears} years or less (roles with no experience stated stay)`}
              </strong>
            </div>
            <div>
              <span>Internships</span>
              <strong>{prefs.includeInternships ? 'Included' : 'Hidden'}</strong>
            </div>
            <div>
              <span>Minimum pay</span>
              <strong>
                {prefs.minMonthlySalary > 0
                  ? `₹${prefs.minMonthlySalary.toLocaleString('en-IN')} per month${prefs.requireKnownSalary ? ' (roles with no pay listed are hidden)' : ' (roles with no pay listed stay)'}`
                  : 'No limit'}
              </strong>
            </div>
            <div>
              <span>Top matches shown</span>
              <strong>{prefs.topMatches} (sorted by score)</strong>
            </div>
            <div>
              <span>Hidden education bar</span>
              <strong>Roles that ask for MBA or a top-tier college</strong>
            </div>
            <div>
              <span>Ranking rules</span>
              <strong>Seed and Series A roles boosted. Founder's office and non-tech or consumer roles go last.</strong>
            </div>
            <div>
              <span>Skipped companies</span>
              <strong>{prefs.excludeCompanies.length ? prefs.excludeCompanies.join(', ') : 'None'}</strong>
            </div>
            <div>
              <span>Skipped words</span>
              <strong>{prefs.excludeKeywords.length ? prefs.excludeKeywords.join(', ') : 'None'}</strong>
            </div>
            <div>
              <span>Boards</span>
              <strong>{boards.join(', ') || 'None'}</strong>
            </div>
            <div>
              <span>Company boards</span>
              <strong>{companies.length ? companies.join(', ') : 'None'}</strong>
            </div>
            <div>
              <span>Company career pages watched</span>
              <strong>{careerPages.length ? careerPages.join(', ') : 'None'}</strong>
            </div>
            <div>
              <span>Experience used</span>
              <strong>
                {p.yearsExperience || '?'} years total · {p.relevantYears || '0'} relevant
              </strong>
            </div>
            <div>
              <span>Location</span>
              <strong>{p.location || 'Not set'}</strong>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h3 className="card-title">Resume</h3>
            <button className="btn btn-outline btn-sm" onClick={uploadResume}>
              <Upload size={14} /> {activeResume ? 'Upload new' : 'Upload resume'}
            </button>
          </div>
          {loadingResumes ? (
            <p className="muted small">
              <Spinner size={14} /> Loading resume…
            </p>
          ) : activeResume ? (
            <>
              <div className="resume-line">
                <FileText size={16} />
                <strong>{activeResume.originalName}</strong>
                <span className="muted small">
                  Added {formatDate(activeResume.createdAt)} · {activeResume.skills.length} skills found
                </span>
              </div>
              <div className="chips resume-skills">
                {activeResume.skills.slice(0, 24).map((s) => (
                  <span className="chip chip-green" key={s}>
                    {s}
                  </span>
                ))}
              </div>
              {activeResume.text ? (
                <details className="fold">
                  <summary>Read the text JobLoop extracted from your resume</summary>
                  <pre className="letter resume-text">{activeResume.text}</pre>
                </details>
              ) : null}
            </>
          ) : (
            <p className="muted small">No resume yet. Press Upload resume to add one.</p>
          )}
          <p className="hint">
            JobLoop scores every role against this resume and writes cover letters from it. The upload opens GitHub: drag
            your PDF, DOCX or TXT file into the issue box, then click Create new issue. Do not put private contact details
            in the issue; this repository is public.
          </p>
        </section>

        <section className="card">
          <div className="card-head">
            <h3 className="card-title">Edit your search preferences</h3>
          </div>
          <div className="form-grid">
            <Field label="Target roles" hint="Press Enter or comma after each role." wide>
              <TagInput value={prefs.titles} onChange={(v) => setPrefs({ titles: v })} placeholder="e.g. Product Manager" suggestions={ROLE_SUGGESTIONS} />
            </Field>
            <Field label="Preferred cities (optional)" hint="Leave empty for all of India. Remote roles open to India and fully remote roles from other countries are always included." wide>
              <TagInput value={prefs.locations} onChange={(v) => setPrefs({ locations: v })} placeholder="e.g. Pune" suggestions={CITY_SUGGESTIONS} />
            </Field>
          </div>
          <div className="field">
            <span className="field-label">Work arrangement</span>
            <div className="segmented">
              {REMOTE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={`seg${prefs.remote === o.value ? ' active' : ''}`}
                  onClick={() => setPrefs({ remote: o.value })}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">Minimum match score: {prefs.minScore}%</span>
            <input
              className="range"
              type="range"
              min={30}
              max={95}
              step={1}
              value={prefs.minScore}
              onChange={(e) => setPrefs({ minScore: Number(e.target.value) })}
            />
          </div>
          <div className="switch-row">
            <div>
              <div className="switch-title">Include internships</div>
              <div className="switch-text">Keep internship and trainee roles in the results.</div>
            </div>
            <Toggle
              checked={prefs.includeInternships}
              onChange={(v) => setPrefs({ includeInternships: v })}
              label="Include internships"
            />
          </div>
          <div className="switch-row">
            <div>
              <div className="switch-title">Hide roles with no pay listed</div>
              <div className="switch-text">When a minimum pay is set, drop roles that do not list pay so JobLoop does not guess.</div>
            </div>
            <Toggle
              checked={prefs.requireKnownSalary}
              onChange={(v) => setPrefs({ requireKnownSalary: v })}
              label="Hide roles with no pay listed"
            />
          </div>
          <div className="form-grid">
            <Field label="Max drafts per run">
              <input
                className="input"
                type="number"
                min={1}
                max={40}
                value={prefs.maxPerRun}
                onChange={(e) => setPrefs({ maxPerRun: Number(e.target.value) })}
              />
            </Field>
            <Field label="Ignore jobs older than (days)">
              <input
                className="input"
                type="number"
                min={1}
                max={365}
                value={prefs.maxAgeDays}
                onChange={(e) => setPrefs({ maxAgeDays: Number(e.target.value) })}
              />
            </Field>
            <Field
              label="Max experience a role may ask (years)"
              hint="Roles asking for more are hidden. Roles with no experience stated stay. Leave empty for no limit."
            >
              <input
                className="input"
                type="number"
                min={0}
                max={25}
                step={1}
                value={prefs.maxExperienceYears ?? ''}
                placeholder="No limit"
                onChange={(e) => setPrefs({ maxExperienceYears: e.target.value === '' ? null : Number(e.target.value) })}
              />
            </Field>
            <Field
              label="Minimum pay (₹ per month)"
              hint="Roles listed with lower pay are hidden. Enter 0 for no pay filter."
            >
              <input
                className="input"
                type="number"
                min={0}
                step={5000}
                value={prefs.minMonthlySalary}
                onChange={(e) => setPrefs({ minMonthlySalary: Number(e.target.value) })}
              />
            </Field>
            <Field label="Top matches to show" hint="Up to this many roles, sorted by match score. Roles below your minimum score are not shown. Max 30.">
              <input
                className="input"
                type="number"
                min={1}
                max={30}
                value={prefs.topMatches}
                onChange={(e) => setPrefs({ topMatches: Number(e.target.value) })}
              />
            </Field>
            <Field label="Skip these companies" wide>
              <TagInput value={prefs.excludeCompanies} onChange={(v) => setPrefs({ excludeCompanies: v })} placeholder="e.g. Current employer" />
            </Field>
            <Field label="Skip roles with these words" wide>
              <TagInput value={prefs.excludeKeywords} onChange={(v) => setPrefs({ excludeKeywords: v })} placeholder="e.g. unpaid, night shift" />
            </Field>
            <Field label="Your city">
              <input className="input" value={p.location} onChange={(e) => setProfile({ location: e.target.value })} placeholder="Pune, India" />
            </Field>
            <Field label="Total experience (years)">
              <input
                className="input"
                value={p.yearsExperience}
                onChange={(e) => setProfile({ yearsExperience: e.target.value })}
                inputMode="decimal"
              />
            </Field>
            <Field label="Relevant experience (years)" hint="Paid experience in the role you target. Enter 0 if switching fields.">
              <input
                className="input"
                value={p.relevantYears}
                onChange={(e) => setProfile({ relevantYears: e.target.value })}
                inputMode="decimal"
              />
            </Field>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" onClick={save} disabled={!dirty}>
              <Check size={15} /> Save preferences
            </button>
            <span className="muted small">
              Save opens GitHub with the new values. Click "Create new issue" there. The site updates in about 2 minutes.
            </span>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h3 className="card-title">More company sources</h3>
          </div>
          <p className="muted small">
            JobLoop scans these company career pages and follows the applicant system links it finds on them. Add a
            company page to watch that employer even when it is not on a job board.
          </p>
          <div className="form-grid">
            <Field
              label="Company career pages to watch"
              hint="Full page links, e.g. https://company.com/careers. Press Enter after each link."
              wide
            >
              <TagInput
                value={form.sources.careers}
                onChange={(v) => setSources({ careers: v })}
                placeholder="https://company.com/careers"
              />
            </Field>
            <Field
              label="SmartRecruiters companies"
              hint="Company names from careers.smartrecruiters.com links, e.g. Freshworks."
              wide
            >
              <TagInput
                value={form.sources.smartrecruiters}
                onChange={(v) => setSources({ smartrecruiters: v })}
                placeholder="Freshworks"
              />
            </Field>
            <Field
              label="Workday boards"
              hint="Host/tenant/site, e.g. salesforce.wd12.myworkdayjobs.com/salesforce/External_Career_Site"
              wide
            >
              <TagInput
                value={form.sources.workday}
                onChange={(v) => setSources({ workday: v })}
                placeholder="company.wd1.myworkdayjobs.com/company/Careers"
              />
            </Field>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h3 className="card-title">Add a job link</h3>
          </div>
          <p className="muted small">
            Found a job on a Naukri, Indeed, company site or any other page? Paste the direct job link. JobLoop fetches
            the posting, scores it against your resume and adds it to Matches.
          </p>
          <div className="row">
            <input
              className="input"
              value={jobUrl}
              onChange={(e) => setJobUrl(e.target.value)}
              placeholder="https://... job posting link"
              style={{ maxWidth: 520 }}
            />
            <button className="btn btn-outline" onClick={addJob}>
              <ExternalLink size={14} /> Add job link
            </button>
          </div>
          <p className="hint">Opens GitHub with the link filled in. Click "Create new issue"; the site updates in about 2 minutes.</p>
        </section>

        {showcase.repoUrl ? (
          <p className="muted small">
            Want your own copy?{' '}
            <a href={`${showcase.repoUrl}#readme`} target="_blank" rel="noreferrer">
              Read the setup steps on GitHub <ExternalLink size={12} />
            </a>
          </p>
        ) : null}
      </div>
    </div>
  );
}
