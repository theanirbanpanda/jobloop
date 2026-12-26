import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  RotateCcw,
  Search,
  Send,
} from 'lucide-react';
import type { ApplicationRecord, ApplicationStage, DashboardData } from '../../shared/types';
import { ATS_LABELS, SOURCE_LABELS, STAGE_LABELS, formatDate, relativeTime } from '../../shared/format';
import { STATIC_MODE, api, errText, showcase } from '../api';
import {
  Badge,
  Empty,
  ScoreRing,
  Spinner,
  appStatusTone,
  applicationStatusLabel,
  holdDescription,
  type ToastFn,
} from '../ui';

const STAGES: ApplicationStage[] = ['pending', 'applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn'];

type Tab = 'all' | 'review' | 'submitted' | 'failed' | 'manual';

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'review', label: 'Needs review' },
  { id: 'submitted', label: 'Submitted' },
  { id: 'failed', label: 'Failed' },
  { id: 'manual', label: 'Manual' },
];

const TAB_STATUS: Record<Tab, string | undefined> = {
  all: undefined,
  review: 'needs_review',
  submitted: 'submitted',
  failed: 'failed',
  manual: 'manual_required',
};

interface Props {
  dashboard: DashboardData;
  tick: number;
  selectedAppId: number | null;
  onSelect: (id: number | null) => void;
  openJob: (id: number) => void;
  onChanged: () => Promise<void>;
  toast: ToastFn;
}

function Shot({ app }: { app: ApplicationRecord }) {
  const [failed, setFailed] = useState(false);
  if (!app.screenshotFile || failed) return null;
  const src = STATIC_MODE
    ? `${showcase.dataBase}screenshots/${encodeURIComponent(app.screenshotFile)}`
    : `/api/applications/${app.id}/screenshot?t=${encodeURIComponent(app.updatedAt)}`;
  return (
    <a className="shot-link" href={src} target="_blank" rel="noreferrer" title="Open screenshot in a new tab">
      <img className="shot" src={src} alt="Screenshot of the application page" onError={() => setFailed(true)} />
    </a>
  );
}

export default function Ledger({ dashboard, tick, selectedAppId, onSelect, openJob, onChanged, toast }: Props) {
  const [tab, setTab] = useState<Tab>('all');
  const [stage, setStage] = useState<'all' | ApplicationStage>('all');
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [apps, setApps] = useState<ApplicationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<ApplicationRecord | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [answerError, setAnswerError] = useState('');
  const [acting, setActing] = useState<string | null>(null);

  const { stats } = dashboard;

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(searchInput), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadList = useCallback(async () => {
    try {
      const res = await api.applications({
        status: TAB_STATUS[tab],
        stage: stage === 'all' ? undefined : stage,
        search: query.trim() || undefined,
      });
      setApps(res.applications);
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [tab, stage, query, toast]);

  useEffect(() => {
    setLoading(true);
    void loadList();
  }, [loadList, tick]);

  useEffect(() => {
    if (selectedAppId === null && apps.length > 0 && window.innerWidth >= 1100) onSelect(apps[0].id);
  }, [apps, selectedAppId, onSelect]);

  const loadDetail = useCallback(async () => {
    if (selectedAppId === null) {
      setDetail(null);
      return;
    }
    try {
      const res = await api.application(selectedAppId);
      setDetail(res.application);
    } catch {
      // Application no longer available. Keep the last view until another is selected.
    }
  }, [selectedAppId]);

  useEffect(() => {
    setAnswerError('');
    void loadDetail();
  }, [loadDetail, tick]);

  const act = async (name: string, fn: () => Promise<unknown>, okMessage?: string) => {
    setActing(name);
    try {
      await fn();
      if (okMessage) toast(okMessage, 'success');
      await onChanged();
      await Promise.all([loadDetail(), loadList()]);
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setActing(null);
    }
  };

  const draftKey = (appId: number, q: string) => `${appId}:${q}`;

  const submitAnswers = async () => {
    if (!detail) return;
    const answers = detail.pendingQuestions.map((q) => ({
      question: q,
      answer: (drafts[draftKey(detail.id, q)] ?? '').trim(),
    }));
    if (answers.some((a) => !a.answer)) {
      setAnswerError('Answer every question before retrying.');
      return;
    }
    setAnswerError('');
    setActing('answers');
    try {
      await api.saveAnswers(detail.id, answers);
      toast('Answers saved to your answer bank. Retrying now.', 'success');
      await onChanged();
      await Promise.all([loadDetail(), loadList()]);
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setActing(null);
    }
  };

  const statCards = [
    { label: 'Applied', value: stats.applied, sub: `${stats.appliedToday} today · ${stats.appliedThisWeek} this week` },
    {
      label: 'Interviews',
      value: stats.interviews,
      sub: stats.offers ? `${stats.offers} offer${stats.offers === 1 ? '' : 's'} so far` : 'Update stages as you hear back',
    },
    { label: 'Response rate', value: `${stats.responseRate}%`, sub: 'Screening, interview or offer' },
    { label: 'Needs review', value: stats.needsReview, sub: `${stats.failed} failed to retry` },
  ];

  const renderDetail = (a: ApplicationRecord) => {
    const job = a.job;
    const openLink = job ? job.applyUrl || job.url : '';
    const linkBtn = openLink ? (
      <a className="btn btn-outline btn-sm" href={openLink} target="_blank" rel="noreferrer">
        Open job page <ExternalLink size={13} />
      </a>
    ) : null;

    let box: React.ReactNode = null;

    if (a.status === 'submitted') {
      box = (
        <div className="action-box box-green">
          <div className="action-title">
            <CheckCircle2 size={18} /> Applied {a.submittedAt ? formatDate(a.submittedAt, true) : ''}
          </div>
          <div className="action-text">{a.confirmation || 'Application submitted.'}</div>
          <div className="action-row">
            {a.confirmationUrl ? (
              <a className="btn btn-outline btn-sm" href={a.confirmationUrl} target="_blank" rel="noreferrer">
                Confirmation page <ExternalLink size={13} />
              </a>
            ) : null}
            {openLink ? (
              <a className="btn btn-ghost btn-sm" href={openLink} target="_blank" rel="noreferrer">
                Job posting
              </a>
            ) : null}
          </div>
          <Shot app={a} />
        </div>
      );
    } else if (a.status === 'queued' || a.status === 'in_progress') {
      box = (
        <div className="action-box box-blue">
          <div className="action-title">
            <Spinner size={16} /> Applying now…
          </div>
          <div className="action-text">
            JobLoop is filling this application in a browser. You can close this page — the result will be saved here
            either way.
          </div>
        </div>
      );
    } else if (a.status === 'needs_review' && a.holdReason === 'approval') {
      box = (
        <div className="action-box box-amber">
          <div className="action-title">Ready for your review</div>
          <div className="action-text">
            {STATIC_MODE
              ? 'JobLoop prepared this application and wrote a cover letter. Sending is turned off in the public showcase.'
              : 'Check the cover letter below, then approve. JobLoop fills the form with your profile and resume and submits it for you.'}
          </div>
          <div className="action-row">
            {!STATIC_MODE ? (
              <button
                className="btn btn-primary btn-sm"
                disabled={acting !== null}
                onClick={() => void act('approve', () => api.approveApplication(a.id), 'Approved. Applying now.')}
              >
                {acting === 'approve' ? <Spinner size={14} /> : <Send size={14} />} Approve &amp; apply
              </button>
            ) : null}
            {linkBtn}
          </div>
          <Shot app={a} />
        </div>
      );
    } else if (a.status === 'needs_review' && a.holdReason === 'unknown_questions') {
      box = (
        <div className="action-box box-amber">
          <div className="action-title">Needs your answers</div>
          <div className="action-text">
            The application form asks questions JobLoop could not answer with confidence. Your answers are saved to the
            answer bank and reused next time.
          </div>
          <div className="answer-list">
            {STATIC_MODE ? (
              a.pendingQuestions.map((q, i) => (
                <div className="qa-q" key={q}>
                  Question {i + 1}: {q}
                </div>
              ))
            ) : (
              a.pendingQuestions.map((q, i) => (
                <label className="field" key={q}>
                  <span className="field-label">
                    Question {i + 1}: {q}
                  </span>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={drafts[draftKey(a.id, q)] ?? ''}
                    onChange={(e) => setDrafts((d) => ({ ...d, [draftKey(a.id, q)]: e.target.value }))}
                    placeholder="Type your answer"
                  />
                </label>
              ))
            )}
          </div>
          {answerError && !STATIC_MODE ? (
            <div className="form-error">
              <AlertCircle size={15} /> {answerError}
            </div>
          ) : null}
          <div className="action-row">
            {!STATIC_MODE ? (
              <button className="btn btn-primary btn-sm" disabled={acting !== null} onClick={() => void submitAnswers()}>
                {acting === 'answers' ? <Spinner size={14} /> : <Send size={14} />} Save answers &amp; retry
              </button>
            ) : null}
            {linkBtn}
          </div>
          <Shot app={a} />
        </div>
      );
    } else if (a.status === 'needs_review' || a.status === 'failed') {
      const failed = a.status === 'failed';
      box = (
        <div className={`action-box ${failed ? 'box-red' : 'box-amber'}`}>
          <div className="action-title">
            {failed ? 'Application failed' : holdDescription(a.holdReason) || 'Needs review'}
          </div>
          <div className="action-text">
            {a.failureReason || 'The form did not submit.'}
            {a.attempts > 0
              ? ' Check the job page before retrying so you do not send two applications.'
              : ''}
          </div>
          <div className="action-row">
            {!STATIC_MODE ? (
              <button
                className="btn btn-primary btn-sm"
                disabled={acting !== null}
                onClick={() =>
                  void act(
                    'retry',
                    () => (failed ? api.retryApplication(a.id) : api.approveApplication(a.id)),
                    'Retrying the application now.',
                  )
                }
              >
                {acting === 'retry' ? <Spinner size={14} /> : <RotateCcw size={14} />} Retry application
              </button>
            ) : null}
            {linkBtn}
          </div>
          <Shot app={a} />
        </div>
      );
    } else if (a.status === 'manual_required') {
      box = (
        <div className="action-box box-neutral">
          <div className="action-title">Apply on the company site</div>
          <div className="action-text">
            {a.failureReason || 'This employer uses its own application page.'} Submit there, then mark it applied so
            this list stays up to date.
          </div>
          <div className="action-row">
            {openLink ? (
              <a className="btn btn-primary btn-sm" href={openLink} target="_blank" rel="noreferrer">
                Open job page <ArrowUpRight size={14} />
              </a>
            ) : null}
            {!STATIC_MODE ? (
              <button
                className="btn btn-outline btn-sm"
                disabled={acting !== null}
                onClick={() =>
                  void act('mark', () => api.markApplied(a.jobId), 'Marked as applied. Stage set to Applied.')
                }
              >
                Mark applied
              </button>
            ) : null}
          </div>
          <Shot app={a} />
        </div>
      );
    }

    return (
      <div className="detail">
        <div className="detail-head">
          {job ? <ScoreRing score={job.score} size={50} /> : null}
          <div className="detail-head-main">
            <div className="eyebrow">
              {job?.company} {job ? `· ${SOURCE_LABELS[job.source] ?? job.source}` : ''}
            </div>
            <h2 className="detail-title">{job?.title ?? 'Application'}</h2>
            <div className="detail-meta">
              {job?.location ? <span>{job.location}</span> : null}
              {job?.ats ? <span>{ATS_LABELS[job.ats] ?? job.ats}</span> : null}
              <span>Added {relativeTime(a.createdAt)}</span>
              {a.attempts > 0 ? <span>{a.attempts} attempt{a.attempts === 1 ? '' : 's'}</span> : null}
            </div>
            <div className="chips detail-badges">
              <Badge tone={appStatusTone(a.status)}>{applicationStatusLabel(a)}</Badge>
              {a.status === 'submitted' ? <Badge tone="ink">{STAGE_LABELS[a.stage] ?? a.stage}</Badge> : null}
              <Badge tone="neutral">{a.mode === 'approved' ? 'Approved by you' : 'Prepared for review'}</Badge>
            </div>
          </div>
        </div>

        {box}

        {a.status === 'submitted' && !STATIC_MODE ? (
          <div className="stage-row">
            <label className="field">
              <span className="field-label">Hiring stage</span>
              <select
                className="select"
                value={a.stage}
                onChange={(e) =>
                  void act(`stage-${a.id}`, () => api.setStage(a.id, e.target.value as ApplicationStage), 'Stage updated.')
                }
              >
                {STAGES.map((s) => (
                  <option key={s} value={s}>
                    {STAGE_LABELS[s] ?? s}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}

        {a.answersUsed.length > 0 ? (
          <div className="detail-section">
            <div className="section-label">Answers used</div>
            <ul className="qa-list">
              {a.answersUsed.map((qa, i) => (
                <li key={i}>
                  <div className="qa-q">{qa.question}</div>
                  <div className="qa-a">{qa.answer}</div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="detail-section">
          <div className="section-label">Cover letter</div>
          {a.coverLetter ? (
            <details className="fold">
              <summary>Preview the cover letter used</summary>
              <pre className="letter">{a.coverLetter}</pre>
            </details>
          ) : (
            <p className="muted small">No cover letter was attached to this application.</p>
          )}
        </div>

        <div className="detail-foot">
          {job ? <span className="muted small">Match score {job.score}%</span> : null}
          {job ? (
            <button className="link-btn" onClick={() => openJob(job.id)}>
              View role details
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="page">
      <section className="stat-strip">
        {statCards.map((c) => (
          <div className="card stat-card" key={c.label}>
            <div className="eyebrow">{c.label}</div>
            <div className="stat-value">{c.value}</div>
            <div className="stat-sub">{c.sub}</div>
          </div>
        ))}
      </section>

      <div className="toolbar">
        <div className="tabs tabs-inline">
          {TABS.map((t) => (
            <button key={t.id} className={`tab${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="search-box">
          <Search size={15} />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search role, company or location"
            aria-label="Search applications"
          />
        </div>
        <select
          className="select select-sm"
          value={stage}
          onChange={(e) => setStage(e.target.value as 'all' | ApplicationStage)}
          aria-label="Filter by stage"
        >
          <option value="all">All stages</option>
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABELS[s] ?? s}
            </option>
          ))}
        </select>
        {!STATIC_MODE ? (
          <a className="btn btn-outline btn-sm toolbar-export" href="/api/export.csv" download>
            <Download size={14} /> Export CSV
          </a>
        ) : null}
      </div>

      <div className="split">
        <div className="list-col">
          {loading && apps.length === 0 ? (
            <div className="card">
              <Empty title="Loading applications…" />
            </div>
          ) : apps.length === 0 ? (
            <div className="card">
              <Empty
                title="No applications here"
                text={
                  tab === 'all'
                    ? 'When JobLoop prepares or sends an application, it appears here with its status, confirmation and screenshot.'
                    : 'Nothing in this view right now. Try another tab or clear the filters.'
                }
              />
            </div>
          ) : (
            <div className="card table-card">
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Role</th>
                      <th>Match</th>
                      <th>Status</th>
                      <th>Stage</th>
                      <th>Applied</th>
                      <th>Evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apps.map((a) => (
                      <tr
                        key={a.id}
                        className={`clickable${selectedAppId === a.id ? ' active' : ''}`}
                        onClick={() => onSelect(a.id)}
                      >
                        <td>
                          <div className="cell-title">{a.job?.title ?? 'Application'}</div>
                          <div className="cell-sub">
                            {a.job?.company} · {a.job?.location || a.job?.workplace || '—'}
                          </div>
                        </td>
                        <td>{a.job ? <ScoreRing score={a.job.score} size={34} /> : '—'}</td>
                        <td>
                          <Badge tone={appStatusTone(a.status)}>{applicationStatusLabel(a)}</Badge>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {STATIC_MODE ? (
                            <span>{STAGE_LABELS[a.stage] ?? a.stage}</span>
                          ) : (
                            <select
                              className="select select-sm"
                              value={a.stage}
                              aria-label={`Stage for ${a.job?.title ?? 'application'}`}
                              onChange={(e) =>
                                void act(
                                  `stage-${a.id}`,
                                  () => api.setStage(a.id, e.target.value as ApplicationStage),
                                  'Stage updated.',
                                )
                              }
                            >
                              {STAGES.map((s) => (
                                <option key={s} value={s}>
                                  {STAGE_LABELS[s] ?? s}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="nowrap">{a.submittedAt ? formatDate(a.submittedAt) : '—'}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {a.status === 'submitted' ? (
                            <button className="link-btn" onClick={() => onSelect(a.id)}>
                              {a.screenshotFile ? 'Screenshot' : 'Confirmation'}
                            </button>
                          ) : (
                            <span className="muted small">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <aside className="panel card">
          {!detail ? (
            <Empty
              title="Select an application"
              text="See its status, confirmation, screenshot, cover letter and anything JobLoop needs from you."
            />
          ) : (
            renderDetail(detail)
          )}
        </aside>
      </div>
    </div>
  );
}
