import { useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, FileText, Upload } from 'lucide-react';
import type {
  AutomationSettings,
  Preferences,
  Profile,
  PublicSettings,
  ResumeRecord,
  Settings,
} from '../../shared/types';
import { api, errText } from '../api';
import { Field, OptionsSelect, Spinner, TIMEZONES, TagInput, Toggle } from '../ui';

const STEPS = ['Resume', 'About you', 'Job search', 'Automation'];

interface Props {
  settings: PublicSettings;
  onDone: () => Promise<void>;
}

function suggestTitles(skills: string[]): string[] {
  const s = new Set(skills);
  const out: string[] = [];
  if (s.has('React') || s.has('JavaScript') || s.has('Vue.js') || s.has('Angular')) {
    out.push('Senior Frontend Engineer', 'Frontend Engineer', 'Full Stack Engineer', 'React Developer');
  }
  if (s.has('Node.js') || s.has('Python') || s.has('Java') || s.has('Go') || s.has('Rust')) {
    out.push('Backend Engineer', 'Software Engineer', 'Platform Engineer');
  }
  if (s.has('Machine Learning') || s.has('PyTorch') || s.has('TensorFlow') || s.has('NLP') || s.has('LLMs')) {
    out.push('Machine Learning Engineer', 'AI Engineer', 'Data Scientist');
  }
  if (s.has('AWS') || s.has('Kubernetes') || s.has('Docker') || s.has('Terraform')) {
    out.push('DevOps Engineer', 'Site Reliability Engineer', 'Cloud Engineer');
  }
  if (s.has('Figma') || s.has('Design Systems') || s.has('UI Design')) {
    out.push('Design Engineer', 'Product Designer', 'UX Engineer');
  }
  if (s.has('Product Management')) out.push('Product Manager');
  if (s.has('Salesforce') || s.has('HubSpot') || s.has('Sales')) out.push('Account Executive', 'Sales Manager');
  if (s.has('SEO') || s.has('Content Marketing') || s.has('Copywriting')) {
    out.push('Content Marketing Manager', 'SEO Specialist');
  }
  return Array.from(new Set(out)).slice(0, 8);
}

const CITY_SUGGESTIONS = ['Bengaluru', 'Mumbai', 'Hyderabad', 'Pune', 'Chennai', 'Delhi NCR', 'Noida', 'Gurugram', 'Kolkata', 'Ahmedabad', 'Remote (India)'];

const REMOTE_OPTIONS: { value: Preferences['remote']; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'remote', label: 'Remote only' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'On-site' },
];

export default function Onboarding({ settings, onDone }: Props) {
  const [form, setForm] = useState<Settings>(settings);
  const [step, setStep] = useState(0);
  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const activeResume = resumes.find((r) => r.active) ?? null;

  const setProfile = (patch: Partial<Profile>) => setForm((f) => ({ ...f, profile: { ...f.profile, ...patch } }));
  const setPrefs = (patch: Partial<Preferences>) => setForm((f) => ({ ...f, preferences: { ...f.preferences, ...patch } }));
  const setAuto = (patch: Partial<AutomationSettings>) => setForm((f) => ({ ...f, automation: { ...f.automation, ...patch } }));

  const upload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const res = await api.uploadResume(file);
      setResumes(res.resumes);
      setForm((f) => ({
        ...f,
        profile: {
          ...f.profile,
          email: f.profile.email || res.settings.profile.email,
          phone: f.profile.phone || res.settings.profile.phone,
          yearsExperience: f.profile.yearsExperience || res.settings.profile.yearsExperience,
        },
      }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setUploading(false);
    }
  };

  const validate = (s: number): string => {
    if (s === 0 && !activeResume) return 'Upload your resume to continue.';
    if (s === 1) {
      if (!form.profile.firstName.trim() || !form.profile.lastName.trim()) return 'Add your first and last name.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.profile.email.trim())) return 'Add a valid email address.';
      if (!form.profile.phone.trim()) return 'Add a phone number. Most application forms require one.';
      if (!form.profile.location.trim()) return 'Add your city.';
      if (!form.profile.yearsExperience.trim()) return 'Add your total years of experience.';
      if (!form.profile.relevantYears.trim()) return 'Add your relevant experience. Enter 0 if you are switching fields.';
    }
    if (s === 2 && !form.preferences.titles.length) return 'Add at least one target role.';
    if (s === 3) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: form.automation.timezone });
      } catch {
        return 'Choose a valid time zone.';
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.automation.scheduleTime)) return 'Run time must look like 09:00.';
      if (form.automation.applyMode === 'auto' && !form.profile.consentToTerms) {
        return 'Tick the consent box to turn on auto-submit, or pick Review first.';
      }
    }
    return '';
  };

  const next = () => {
    const problem = validate(step);
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
    window.scrollTo({ top: 0 });
  };

  const back = () => {
    setError('');
    setStep((s) => Math.max(0, s - 1));
  };

  const finish = async () => {
    const problem = validate(0) || validate(1) || validate(2) || validate(3);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.saveSettings({ ...form, onboardingComplete: true });
      await onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const titleSuggestions = (() => {
    const fromResume = suggestTitles(activeResume?.skills ?? []);
    const base = fromResume.length ? fromResume : ['Senior Frontend Engineer', 'Software Engineer', 'Full Stack Engineer', 'Backend Engineer'];
    return Array.from(new Set([...form.preferences.titles, ...base])).slice(0, 12);
  })();

  const citySuggestions = Array.from(
    new Set([form.profile.location.split(',')[0]?.trim(), ...CITY_SUGGESTIONS].filter(Boolean) as string[]),
  );

  const tzOptions = TIMEZONES.includes(form.automation.timezone) ? TIMEZONES : [form.automation.timezone, ...TIMEZONES];

  return (
    <div className="onboarding">
      <div className="onb-wrap">
        <div className="onb-top">
          <span className="brand-mark brand-mark-dark">JobLoop</span>
          <span className="onb-step-label">
            Step {step + 1} of {STEPS.length} · {STEPS[step]}
          </span>
        </div>
        <div className="onb-progress" aria-hidden>
          {STEPS.map((s, i) => (
            <span key={s} className={`onb-seg${i <= step ? ' done' : ''}`} />
          ))}
        </div>

        <div className="card onb-card">
          {step === 0 ? (
            <>
              <div className="onb-hero">
                <h1 className="onb-title">Your daily job agent for India.</h1>
                <p className="onb-lede">
                  JobLoop finds roles in India that fit your resume, prepares applications, and keeps a record you can
                  review. It runs every day at the time you choose.
                </p>
              </div>
              <div className="section-label">Upload your resume</div>
              <label className={`upload-zone${uploading ? ' busy' : ''}`}>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt,.md"
                  disabled={uploading}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    e.currentTarget.value = '';
                    void upload(f);
                  }}
                />
                {uploading ? (
                  <>
                    <Spinner size={20} /> Reading your resume…
                  </>
                ) : (
                  <>
                    <Upload size={20} /> <span>{activeResume ? 'Replace with another file' : 'Choose a PDF, DOCX or TXT file'}</span>
                  </>
                )}
              </label>
              {activeResume ? (
                <div className="resume-result">
                  <div className="row">
                    <FileText size={16} />
                    <strong>{activeResume.originalName}</strong>
                    <span className="muted small">
                      {Math.max(1, Math.round(activeResume.size / 1024))} KB · {activeResume.skills.length} skills found
                    </span>
                  </div>
                  {activeResume.skills.length ? (
                    <div className="chips resume-skills">
                      {activeResume.skills.slice(0, 18).map((s) => (
                        <span className="chip chip-green" key={s}>
                          {s}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <details className="fold">
                    <summary>Check the text JobLoop read from your resume</summary>
                    <pre className="letter resume-text">{activeResume.text}</pre>
                  </details>
                </div>
              ) : (
                <p className="hint">
                  Use a text-based PDF, DOCX or TXT file. Scanned image resumes cannot be read. The file stays on this
                  computer.
                </p>
              )}
            </>
          ) : null}

          {step === 1 ? (
            <>
              <h2 className="onb-h2">Tell us about you.</h2>
              <p className="onb-lede">
                JobLoop uses these details to fill application forms. Keep them exact, because employers will see them.
              </p>
              <div className="form-grid">
                <Field label="First name">
                  <input className="input" value={form.profile.firstName} onChange={(e) => setProfile({ firstName: e.target.value })} />
                </Field>
                <Field label="Last name">
                  <input className="input" value={form.profile.lastName} onChange={(e) => setProfile({ lastName: e.target.value })} />
                </Field>
                <Field label="Email">
                  <input className="input" type="email" value={form.profile.email} onChange={(e) => setProfile({ email: e.target.value })} />
                </Field>
                <Field label="Phone" hint="Include +91.">
                  <input className="input" value={form.profile.phone} onChange={(e) => setProfile({ phone: e.target.value })} placeholder="+91 98765 43210" />
                </Field>
                <Field label="City" hint="India only. JobLoop looks for jobs in India and remote roles open to India.">
                  <input className="input" value={form.profile.location} onChange={(e) => setProfile({ location: e.target.value })} placeholder="Bengaluru, India" />
                </Field>
                <Field label="Total experience (years)" hint="All work experience. JobLoop reads this from your resume when it can.">
                  <input className="input" value={form.profile.yearsExperience} onChange={(e) => setProfile({ yearsExperience: e.target.value })} inputMode="decimal" placeholder="e.g. 3" />
                </Field>
                <Field
                  label="Relevant experience (years)"
                  hint="Paid experience in the role you are targeting. Enter 0 if you are switching fields. JobLoop uses this number for role-specific experience questions."
                >
                  <input className="input" value={form.profile.relevantYears} onChange={(e) => setProfile({ relevantYears: e.target.value })} inputMode="decimal" placeholder="e.g. 0" />
                </Field>
                <Field label="LinkedIn URL">
                  <input className="input" value={form.profile.linkedin} onChange={(e) => setProfile({ linkedin: e.target.value })} placeholder="https://linkedin.com/in/…" />
                </Field>
                <Field label="GitHub or portfolio">
                  <input className="input" value={form.profile.github} onChange={(e) => setProfile({ github: e.target.value })} placeholder="https://github.com/…" />
                </Field>
                <Field label="Notice period">
                  <OptionsSelect value={form.profile.noticePeriod} onChange={(v) => setProfile({ noticePeriod: v })} options={['Immediately', '2 weeks', '1 month', '2 months', '3 months']} />
                </Field>
                <Field label="Expected salary">
                  <input className="input" value={form.profile.expectedSalary} onChange={(e) => setProfile({ expectedSalary: e.target.value })} placeholder="Optional" />
                </Field>
              </div>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <h2 className="onb-h2">What roles should we look for?</h2>
              <p className="onb-lede">
                JobLoop fetches live roles in India, drops the ones that do not fit, and scores the rest against your
                resume.
              </p>
              <div className="form-grid">
                <Field label="Target roles" hint="Press Enter or comma after each role. Tap a suggestion to add it." wide>
                  <TagInput value={form.preferences.titles} onChange={(v) => setPrefs({ titles: v })} placeholder="e.g. Frontend Engineer" suggestions={titleSuggestions} />
                </Field>
                <Field label="Preferred cities (optional)" hint="Leave empty for all of India. Remote roles open to India are always included." wide>
                  <TagInput value={form.preferences.locations} onChange={(v) => setPrefs({ locations: v })} placeholder="e.g. Bengaluru" suggestions={citySuggestions} />
                </Field>
              </div>
              <div className="field">
                <span className="field-label">Work arrangement</span>
                <div className="segmented">
                  {REMOTE_OPTIONS.map((o) => (
                    <button key={o.value} type="button" className={`seg${form.preferences.remote === o.value ? ' active' : ''}`} onClick={() => setPrefs({ remote: o.value })}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span className="field-label">Minimum match score: {form.preferences.minScore}%</span>
                <input className="range" type="range" min={30} max={95} step={1} value={form.preferences.minScore} onChange={(e) => setPrefs({ minScore: Number(e.target.value) })} />
                <span className="hint">Roles below this score are hidden and never queued. You can change this later.</span>
              </div>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <h2 className="onb-h2">How should applications be sent?</h2>
              <p className="onb-lede">You can change this at any time in Settings.</p>
              <div className="mode-grid">
                <label className={`mode-option${form.automation.applyMode === 'review' ? ' active' : ''}`}>
                  <input type="radio" name="onbApplyMode" checked={form.automation.applyMode === 'review'} onChange={() => setAuto({ applyMode: 'review' })} />
                  <div>
                    <div className="mode-title">Review first</div>
                    <div className="mode-text">JobLoop prepares each application. Nothing is sent until you approve it. Recommended for the first days.</div>
                  </div>
                </label>
                <label className={`mode-option${form.automation.applyMode === 'auto' ? ' active' : ''}`}>
                  <input type="radio" name="onbApplyMode" checked={form.automation.applyMode === 'auto'} onChange={() => setAuto({ applyMode: 'auto' })} />
                  <div>
                    <div className="mode-title">Apply automatically</div>
                    <div className="mode-text">Each run submits matching roles on Greenhouse, Lever and Ashby, up to your daily limit. Pauses on CAPTCHAs and unusual questions.</div>
                  </div>
                </label>
              </div>
              <label className="check-row">
                <input type="checkbox" checked={form.profile.consentToTerms} onChange={(e) => setProfile({ consentToTerms: e.target.checked })} />
                <span>
                  I allow JobLoop to submit applications on my behalf with the details and resume in this profile. I will
                  review the applications page and follow up on employers myself.
                </span>
              </label>

              <div className="form-grid onb-schedule">
                <Field label="Daily run time" hint="The agent runs once a day at this time.">
                  <input className="input" type="time" value={form.automation.scheduleTime} onChange={(e) => setAuto({ scheduleTime: e.target.value })} />
                </Field>
                <Field label="Time zone">
                  <select className="select" value={form.automation.timezone} onChange={(e) => setAuto({ timezone: e.target.value })}>
                    {tzOptions.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="switch-row">
                <div>
                  <div className="switch-title">Run every day automatically</div>
                  <div className="switch-text">If the app is closed at that time, the run starts shortly after it opens.</div>
                </div>
                <Toggle checked={form.automation.scheduleEnabled} onChange={(v) => setAuto({ scheduleEnabled: v })} label="Run every day automatically" />
              </div>
              <div className="form-grid form-grid-3">
                <Field label="Max applications per run">
                  <input className="input" type="number" min={1} max={40} value={form.preferences.maxPerRun} onChange={(e) => setPrefs({ maxPerRun: Number(e.target.value) })} />
                </Field>
                <Field label="Daily auto-submit limit">
                  <input className="input" type="number" min={0} max={40} value={form.preferences.dailyLimit} onChange={(e) => setPrefs({ dailyLimit: Number(e.target.value) })} />
                </Field>
                <Field label="Ignore jobs older than (days)">
                  <input className="input" type="number" min={1} max={365} value={form.preferences.maxAgeDays} onChange={(e) => setPrefs({ maxAgeDays: Number(e.target.value) })} />
                </Field>
              </div>
              <div className="review-list">
                <div>
                  <span>Name</span>
                  <strong>
                    {form.profile.firstName} {form.profile.lastName}
                  </strong>
                </div>
                <div>
                  <span>Target roles</span>
                  <strong>{form.preferences.titles.join(', ')}</strong>
                </div>
                <div>
                  <span>Applying</span>
                  <strong>{form.automation.applyMode === 'auto' ? 'Apply automatically' : 'Review first'}</strong>
                </div>
                <div>
                  <span>Schedule</span>
                  <strong>
                    {form.automation.scheduleEnabled
                      ? `Daily at ${form.automation.scheduleTime} (${form.automation.timezone})`
                      : 'Manual runs only'}
                  </strong>
                </div>
              </div>
            </>
          ) : null}

          {error ? (
            <div className="form-error">
              <AlertCircle size={15} /> {error}
            </div>
          ) : null}

          <div className="onb-nav">
            {step > 0 ? (
              <button className="btn btn-ghost" onClick={back} disabled={saving}>
                Back
              </button>
            ) : (
              <span />
            )}
            {step < STEPS.length - 1 ? (
              <button className="btn btn-primary btn-lg" onClick={next}>
                Continue <ArrowRight size={16} />
              </button>
            ) : (
              <button className="btn btn-primary btn-lg" onClick={() => void finish()} disabled={saving}>
                {saving ? (
                  <>
                    <Spinner size={16} /> Saving…
                  </>
                ) : (
                  <>
                    Finish setup <CheckCircle2 size={16} />
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
