import { useEffect, useState } from 'react';
import { Check, FileText, Plus, Trash2, Upload } from 'lucide-react';
import type {
  AnswerRule,
  AutomationSettings,
  Preferences,
  Profile,
  PublicSettings,
  ResumeRecord,
} from '../../shared/types';
import { formatDate } from '../../shared/format';
import { api, errText } from '../api';
import { Empty, Field, OptionsSelect, Spinner, TIMEZONES, TagInput, Toggle, type ToastFn } from '../ui';

type SettingsTab = 'profile' | 'search' | 'automation' | 'answers';

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'search', label: 'Job search' },
  { id: 'automation', label: 'Automation' },
  { id: 'answers', label: 'Saved answers' },
];

const ROLE_SUGGESTIONS = [
  'Senior Frontend Engineer',
  'Frontend Engineer',
  'Full Stack Engineer',
  'Backend Engineer',
  'Software Engineer',
  'Product Engineer',
  'React Developer',
  'Platform Engineer',
  'DevOps Engineer',
  'Data Engineer',
];

const CITY_SUGGESTIONS = [
  'Bengaluru',
  'Mumbai',
  'Hyderabad',
  'Pune',
  'Chennai',
  'Delhi NCR',
  'Noida',
  'Gurugram',
  'Kolkata',
  'Ahmedabad',
  'Remote (India)',
];

const REMOTE_OPTIONS: { value: Preferences['remote']; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'remote', label: 'Remote only' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'On-site' },
];

interface Props {
  settings: PublicSettings;
  toast: ToastFn;
  refresh: () => Promise<void>;
  onSaved: (saved: PublicSettings) => void;
}

export default function Settings({ settings, toast, refresh, onSaved }: Props) {
  const [form, setForm] = useState<PublicSettings>(settings);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<SettingsTab>('profile');
  const [saving, setSaving] = useState(false);

  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [uploading, setUploading] = useState(false);

  const [answers, setAnswers] = useState<AnswerRule[]>([]);
  const [newQ, setNewQ] = useState('');
  const [newA, setNewA] = useState('');
  const [editing, setEditing] = useState<{ id: number; question: string; answer: string } | null>(null);
  const [answersBusy, setAnswersBusy] = useState(false);

  useEffect(() => {
    if (!dirty) setForm(settings);
  }, [settings, dirty]);

  useEffect(() => {
    api
      .resumes()
      .then((res) => setResumes(res.resumes))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (tab !== 'answers') return;
    api
      .answers()
      .then((res) => setAnswers(res.answers))
      .catch((e) => toast(errText(e), 'error'));
  }, [tab, toast]);

  const setProfile = (patch: Partial<Profile>) => {
    setForm((f) => ({ ...f, profile: { ...f.profile, ...patch } }));
    setDirty(true);
  };
  const setPrefs = (patch: Partial<Preferences>) => {
    setForm((f) => ({ ...f, preferences: { ...f.preferences, ...patch } }));
    setDirty(true);
  };
  const setAuto = (patch: Partial<AutomationSettings>) => {
    setForm((f) => ({ ...f, automation: { ...f.automation, ...patch } }));
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const saved = await api.saveSettings(form);
      setForm(saved);
      setDirty(false);
      onSaved(saved);
      toast('Settings saved.', 'success');
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setDirty(false);
    setForm(settings);
  };

  const onUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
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
      onSaved(res.settings);
      toast('Resume uploaded. It is now your active resume.', 'success');
      await refresh();
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setUploading(false);
    }
  };

  const activateResume = async (id: number) => {
    try {
      const res = await api.activateResume(id);
      setResumes(res.resumes);
      toast('Active resume changed.', 'success');
      await refresh();
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const removeResume = async (id: number) => {
    if (!window.confirm('Delete this resume? This cannot be undone.')) return;
    try {
      const res = await api.deleteResume(id);
      setResumes(res.resumes);
      toast('Resume deleted.', 'success');
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const addNewAnswer = async () => {
    if (!newQ.trim() || !newA.trim()) return;
    setAnswersBusy(true);
    try {
      const res = await api.addAnswer(newQ, newA);
      setAnswers(res.answers);
      setNewQ('');
      setNewA('');
      toast('Answer saved.', 'success');
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setAnswersBusy(false);
    }
  };

  const saveEditedAnswer = async () => {
    if (!editing) return;
    setAnswersBusy(true);
    try {
      const res = await api.updateAnswer(editing.id, editing.question, editing.answer);
      setAnswers(res.answers);
      setEditing(null);
      toast('Answer updated.', 'success');
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setAnswersBusy(false);
    }
  };

  const removeAnswer = async (id: number) => {
    setAnswersBusy(true);
    try {
      const res = await api.deleteAnswer(id);
      setAnswers(res.answers);
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setAnswersBusy(false);
    }
  };

  const activeResume = resumes.find((r) => r.active) ?? null;
  const otherResumes = resumes.filter((r) => !r.active);
  const tzOptions = TIMEZONES.includes(form.automation.timezone)
    ? TIMEZONES
    : [form.automation.timezone, ...TIMEZONES];

  const renderProfile = () => (
    <div className="settings-stack">
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Resume</h3>
          <label className={`btn btn-outline btn-sm upload-btn${uploading ? ' disabled' : ''}`}>
            {uploading ? <Spinner size={14} /> : <Upload size={14} />}
            {activeResume ? 'Upload new' : 'Upload resume'}
            <input
              type="file"
              accept=".pdf,.docx,.txt,.md"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                e.currentTarget.value = '';
                void onUpload(f);
              }}
            />
          </label>
        </div>
        {activeResume ? (
          <>
            <div className="resume-line">
              <FileText size={16} />
              <strong>{activeResume.originalName}</strong>
              <span className="muted small">
                Added {formatDate(activeResume.createdAt)} · {Math.max(1, Math.round(activeResume.size / 1024))} KB ·{' '}
                {activeResume.skills.length} skills found
              </span>
            </div>
            <div className="chips resume-skills">
              {activeResume.skills.slice(0, 24).map((s) => (
                <span className="chip chip-green" key={s}>
                  {s}
                </span>
              ))}
            </div>
            <details className="fold">
              <summary>Read the text JobLoop extracted</summary>
              <pre className="letter resume-text">{activeResume.text}</pre>
            </details>
          </>
        ) : (
          <p className="muted small">No resume yet. Upload a PDF, DOCX or TXT file.</p>
        )}
        {otherResumes.length > 0 ? (
          <div className="resume-others">
            <div className="section-label">Earlier versions</div>
            {otherResumes.map((r) => (
              <div className="row between resume-other" key={r.id}>
                <span className="row">
                  <FileText size={14} /> {r.originalName}{' '}
                  <span className="muted small">{formatDate(r.createdAt)}</span>
                </span>
                <span className="row">
                  <button className="btn btn-ghost btn-sm" onClick={() => void activateResume(r.id)}>
                    Use this
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    aria-label={`Delete ${r.originalName}`}
                    onClick={() => void removeResume(r.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Contact details</h3>
        </div>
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
            <input className="input" value={form.profile.phone} onChange={(e) => setProfile({ phone: e.target.value })} />
          </Field>
          <Field label="City" hint="India only. Add the city you live in.">
            <input className="input" value={form.profile.location} onChange={(e) => setProfile({ location: e.target.value })} placeholder="Bengaluru, India" />
          </Field>
          <Field label="LinkedIn URL">
            <input className="input" value={form.profile.linkedin} onChange={(e) => setProfile({ linkedin: e.target.value })} placeholder="https://linkedin.com/in/…" />
          </Field>
          <Field label="GitHub URL">
            <input className="input" value={form.profile.github} onChange={(e) => setProfile({ github: e.target.value })} placeholder="https://github.com/…" />
          </Field>
          <Field label="Portfolio website">
            <input className="input" value={form.profile.portfolio} onChange={(e) => setProfile({ portfolio: e.target.value })} placeholder="https://…" />
          </Field>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Experience and preferences</h3>
        </div>
        <div className="form-grid">
          <Field label="Total experience (years)" hint="All work experience. Read from your resume when possible.">
            <input
              className="input"
              value={form.profile.yearsExperience}
              onChange={(e) => setProfile({ yearsExperience: e.target.value })}
              inputMode="decimal"
              placeholder="e.g. 3"
            />
          </Field>
          <Field label="Relevant experience (years)" hint="Paid experience in the role you are targeting. Enter 0 if you are switching fields.">
            <input
              className="input"
              value={form.profile.relevantYears}
              onChange={(e) => setProfile({ relevantYears: e.target.value })}
              inputMode="decimal"
              placeholder="e.g. 0"
            />
          </Field>
          <Field label="Current or last company">
            <input className="input" value={form.profile.currentCompany} onChange={(e) => setProfile({ currentCompany: e.target.value })} />
          </Field>
          <Field label="Notice period">
            <OptionsSelect value={form.profile.noticePeriod} onChange={(v) => setProfile({ noticePeriod: v })} options={['Immediately', '2 weeks', '1 month', '2 months', '3 months']} />
          </Field>
          <Field label="Earliest start date">
            <OptionsSelect value={form.profile.startDate} onChange={(v) => setProfile({ startDate: v })} options={['Immediately', '2 weeks', '1 month', '2 months']} />
          </Field>
          <Field label="Expected salary">
            <input className="input" value={form.profile.expectedSalary} onChange={(e) => setProfile({ expectedSalary: e.target.value })} placeholder="e.g. ₹12,00,000" />
          </Field>
          <Field label="Open to relocation?">
            <OptionsSelect value={form.profile.relocation} onChange={(v) => setProfile({ relocation: v })} options={['Maybe', 'Yes', 'No']} />
          </Field>
          <Field label="Pronouns">
            <input className="input" value={form.profile.pronouns} onChange={(e) => setProfile({ pronouns: e.target.value })} placeholder="Optional" />
          </Field>
          <Field label="How did you hear about us?">
            <OptionsSelect value={form.profile.howDidYouHear} onChange={(v) => setProfile({ howDidYouHear: v })} options={['LinkedIn', 'Company website', 'Referral', 'Job board', 'Other']} />
          </Field>
        </div>
        <p className="hint">
          JobLoop is made for India. It always answers “based in India” and “authorised to work in India” for you, and only
          applies to roles located in India or remote roles open worldwide.
        </p>
      </section>
    </div>
  );

  const renderSearch = () => (
    <div className="settings-stack">
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Roles in India</h3>
        </div>
        <div className="form-grid">
          <Field label="Target roles" hint="Press Enter or comma after each role. Roles with none of these words in the title are filtered out." wide>
            <TagInput value={form.preferences.titles} onChange={(v) => setPrefs({ titles: v })} placeholder="e.g. Frontend Engineer" suggestions={ROLE_SUGGESTIONS} />
          </Field>
          <Field label="Preferred cities (optional)" hint="Leave empty for all of India. Remote roles open to India are always included." wide>
            <TagInput value={form.preferences.locations} onChange={(v) => setPrefs({ locations: v })} placeholder="e.g. Bengaluru" suggestions={CITY_SUGGESTIONS} />
          </Field>
        </div>
        <div className="field">
          <span className="field-label">Work arrangement</span>
          <div className="segmented">
            {REMOTE_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                className={`seg${form.preferences.remote === o.value ? ' active' : ''}`}
                onClick={() => setPrefs({ remote: o.value })}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Match score and limits</h3>
        </div>
        <div className="field">
          <span className="field-label">Minimum match score: {form.preferences.minScore}%</span>
          <input
            className="range"
            type="range"
            min={30}
            max={95}
            step={1}
            value={form.preferences.minScore}
            onChange={(e) => setPrefs({ minScore: Number(e.target.value) })}
          />
          <span className="hint">Roles below this score are hidden and never queued. Higher means fewer, closer-fit roles.</span>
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
      </section>

      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Exclusions</h3>
        </div>
        <div className="form-grid">
          <Field label="Skip these companies" wide>
            <TagInput value={form.preferences.excludeCompanies} onChange={(v) => setPrefs({ excludeCompanies: v })} placeholder="e.g. Current employer, Outsourcing firm" />
          </Field>
          <Field label="Skip roles mentioning these words" hint="Checked against the job title, description and tags." wide>
            <TagInput value={form.preferences.excludeKeywords} onChange={(v) => setPrefs({ excludeKeywords: v })} placeholder="e.g. unpaid, commission only, night shift" />
          </Field>
        </div>
      </section>
    </div>
  );

  const renderAutomation = () => (
    <div className="settings-stack">
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">How applications are sent</h3>
        </div>
        <div className="mode-grid">
          <label className={`mode-option${form.automation.applyMode === 'review' ? ' active' : ''}`}>
            <input type="radio" name="applyMode" checked={form.automation.applyMode === 'review'} onChange={() => setAuto({ applyMode: 'review' })} />
            <div>
              <div className="mode-title">Review first</div>
              <div className="mode-text">Nothing is sent until you approve each application. Best for your first days and for careful control.</div>
            </div>
          </label>
          <label className={`mode-option${form.automation.applyMode === 'auto' ? ' active' : ''}`}>
            <input type="radio" name="applyMode" checked={form.automation.applyMode === 'auto'} onChange={() => setAuto({ applyMode: 'auto' })} />
            <div>
              <div className="mode-title">Apply automatically</div>
              <div className="mode-text">Each run submits matching roles on Greenhouse, Lever and Ashby, up to your daily limit. Pauses on CAPTCHAs and unusual questions.</div>
            </div>
          </label>
        </div>
        <label className="check-row">
          <input type="checkbox" checked={form.profile.consentToTerms} onChange={(e) => setProfile({ consentToTerms: e.target.checked })} />
          <span>
            I allow JobLoop to submit applications on my behalf with the details and resume in this profile. I will review
            the applications page and follow up on employers myself.
          </span>
        </label>
        {form.automation.applyMode === 'auto' && !form.profile.consentToTerms ? (
          <div className="form-error">Tick the consent box to turn on auto-submit, or switch back to Review first.</div>
        ) : null}
      </section>

      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Daily run</h3>
        </div>
        <div className="switch-row">
          <div>
            <div className="switch-title">Run every day</div>
            <div className="switch-text">If the app was closed at that time, it runs shortly after it opens again.</div>
          </div>
          <Toggle checked={form.automation.scheduleEnabled} onChange={(v) => setAuto({ scheduleEnabled: v })} label="Run every day" />
        </div>
        <div className="form-grid">
          <Field label="Run time" hint="The agent runs once a day at this time, in India Standard Time by default.">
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
            <div className="switch-title">Hide the browser window</div>
            <div className="switch-text">Keep this on for daily use. Turn it off to watch each application get filled.</div>
          </div>
          <Toggle checked={form.automation.headless} onChange={(v) => setAuto({ headless: v })} label="Hide the browser window" />
        </div>
      </section>
    </div>
  );

  const renderAnswers = () => (
    <div className="settings-stack">
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Saved answers</h3>
        </div>
        <p className="muted small">
          JobLoop reuses these answers for matching questions on any application form. When JobLoop pauses an application
          for a question, the answer you type on the Applications page is saved here too.
        </p>
        <div className="answer-add">
          <Field label="Question" wide>
            <input className="input" value={newQ} onChange={(e) => setNewQ(e.target.value)} placeholder="e.g. Why do you want to work here?" />
          </Field>
          <Field label="Your standard answer" wide>
            <textarea className="textarea" rows={2} value={newA} onChange={(e) => setNewA(e.target.value)} placeholder="e.g. I am drawn to the team’s work on …" />
          </Field>
          <button className="btn btn-primary btn-sm" disabled={!newQ.trim() || !newA.trim() || answersBusy} onClick={() => void addNewAnswer()}>
            <Plus size={14} /> Add answer
          </button>
        </div>
        {answers.length === 0 ? (
          <Empty title="No saved answers yet" text="Add the questions employers ask you most. You can edit or delete them at any time." />
        ) : (
          <div className="answer-rules">
            {answers.map((a) =>
              editing && editing.id === a.id ? (
                <div className="answer-rule editing" key={a.id}>
                  <Field label="Question" wide>
                    <input className="input" value={editing.question} onChange={(e) => setEditing({ ...editing, question: e.target.value })} />
                  </Field>
                  <Field label="Answer" wide>
                    <textarea className="textarea" rows={2} value={editing.answer} onChange={(e) => setEditing({ ...editing, answer: e.target.value })} />
                  </Field>
                  <div className="row">
                    <button className="btn btn-primary btn-sm" disabled={answersBusy} onClick={() => void saveEditedAnswer()}>
                      Save
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="answer-rule" key={a.id}>
                  <div className="answer-rule-main">
                    <div className="qa-q">{a.question}</div>
                    <div className="qa-a">{a.answer}</div>
                  </div>
                  <div className="row">
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing({ id: a.id, question: a.question, answer: a.answer })}>
                      Edit
                    </button>
                    <button className="btn btn-ghost btn-sm" aria-label="Delete answer" onClick={() => void removeAnswer(a.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </section>
    </div>
  );

  return (
    <div className="page">
      <div className="settings-head">
        <div className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={`tab${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="settings-save">
          {dirty ? <span className="unsaved">Unsaved changes</span> : null}
          <button className="btn btn-ghost btn-sm" disabled={!dirty || saving} onClick={discard}>
            Discard
          </button>
          <button className="btn btn-primary btn-sm" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? <Spinner size={14} /> : <Check size={14} />} Save changes
          </button>
        </div>
      </div>
      {tab === 'profile' ? renderProfile() : null}
      {tab === 'search' ? renderSearch() : null}
      {tab === 'automation' ? renderAutomation() : null}
      {tab === 'answers' ? renderAnswers() : null}
    </div>
  );
}
