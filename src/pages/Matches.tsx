import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MapPin,
  RotateCcw,
  Search,
  Send,
  SkipForward,
} from 'lucide-react';
import type { ApplicationRecord, JobRecord } from '../../shared/types';
import { ATS_LABELS, SOURCE_LABELS, formatDate, relativeTime, salaryText } from '../../shared/format';
import { STATIC_MODE, api, errText, type JobQueryParams } from '../api';
import { JobCheckChips, JobCheckList } from '../jobChecks';
import {
  Badge,
  Empty,
  JOB_STATUS_LABELS,
  ScoreRing,
  Spinner,
  appStatusTone,
  applicationStatusLabel,
  holdDescription,
  jobStatusTone,
  recLabel,
  recTone,
  type ToastFn,
} from '../ui';

type Tab = 'all' | 'strong' | 'good' | 'stretch' | 'manual' | 'skipped';

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'strong', label: 'Strong' },
  { id: 'good', label: 'Good' },
  { id: 'stretch', label: 'Stretch' },
  { id: 'manual', label: 'Company site' },
  { id: 'skipped', label: 'Skipped' },
];

const LIVE_STATUSES = 'new,queued,applying,needs_review,applied,failed,manual_required';

interface Props {
  tick: number;
  selectedJobId: number | null;
  onSelect: (id: number | null) => void;
  openApp: (id: number) => void;
  onChanged: () => Promise<void>;
  toast: ToastFn;
}

function titleCase(value: string): string {
  if (!value) return '';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export default function Matches({ tick, selectedJobId, onSelect, openApp, onChanged, toast }: Props) {
  const [tab, setTab] = useState<Tab>('all');
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'score' | 'date' | 'company'>('score');
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<{ job: JobRecord; application: ApplicationRecord | null } | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [showFullDesc, setShowFullDesc] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(searchInput), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadList = useCallback(async () => {
    const params: JobQueryParams = {
      status: tab === 'skipped' ? 'skipped' : LIVE_STATUSES,
      sort,
      limit: 200,
    };
    if (tab === 'strong' || tab === 'good' || tab === 'stretch') params.recommendation = tab;
    if (tab === 'manual') params.ats = 'manual';
    if (query.trim()) params.search = query.trim();
    try {
      const res = await api.jobs(params);
      setJobs(res.jobs);
      setTotal(res.total);
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [tab, sort, query, toast]);

  useEffect(() => {
    setLoading(true);
    void loadList();
  }, [loadList, tick]);

  useEffect(() => {
    if (selectedJobId === null && jobs.length > 0) onSelect(jobs[0].id);
  }, [jobs, selectedJobId, onSelect]);

  const loadDetail = useCallback(async () => {
    if (selectedJobId === null) {
      setDetail(null);
      return;
    }
    try {
      const res = await api.job(selectedJobId);
      setDetail(res);
    } catch {
      // The job may have been removed while refreshing. Keep the last view.
    }
  }, [selectedJobId]);

  useEffect(() => {
    setShowFullDesc(false);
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

  const job = detail?.job ?? null;
  const app = detail?.application ?? null;

  const renderActions = () => {
    if (!job) return null;
    const openLink = job.applyUrl || job.url;
    const linkBtn = (
      <a className="btn btn-outline btn-sm" href={openLink} target="_blank" rel="noreferrer">
        Open job page <ExternalLink size={13} />
      </a>
    );

    if (STATIC_MODE) {
      return (
        <div className="action-box box-neutral">
          <div className="action-title">Read-only showcase</div>
          <div className="action-text">
            JobLoop matched this role on the hosted demo. Open the job page to apply.
            {app ? ' JobLoop has also prepared an application entry for it on the Applications page.' : ''}
          </div>
          <div className="action-row">
            <a className="btn btn-primary btn-sm" href={openLink} target="_blank" rel="noreferrer">
              Open job page <ArrowUpRight size={14} />
            </a>
          </div>
        </div>
      );
    }

    if (app && app.status === 'submitted') {
      return (
        <div className="action-box box-green">
          <div className="action-title">
            <CheckCircle2 size={18} /> Applied {app.submittedAt ? formatDate(app.submittedAt, true) : ''}
          </div>
          <div className="action-text">{app.confirmation || 'Application submitted.'}</div>
          <div className="action-row">
            <button className="btn btn-outline btn-sm" onClick={() => openApp(app.id)}>
              Open in applications
            </button>
            {app.confirmationUrl ? (
              <a className="btn btn-ghost btn-sm" href={app.confirmationUrl} target="_blank" rel="noreferrer">
                Confirmation page <ExternalLink size={13} />
              </a>
            ) : null}
          </div>
        </div>
      );
    }

    if (app && (app.status === 'queued' || app.status === 'in_progress')) {
      return (
        <div className="action-box box-blue">
          <div className="action-title">
            <Spinner size={16} /> Applying now…
          </div>
          <div className="action-text">JobLoop is filling this application. This page updates by itself.</div>
          <div className="action-row">
            <button className="btn btn-outline btn-sm" onClick={() => openApp(app.id)}>
              Follow in applications
            </button>
          </div>
        </div>
      );
    }

    if (app && app.status === 'needs_review' && app.holdReason === 'approval') {
      return (
        <div className="action-box box-amber">
          <div className="action-title">Ready to apply</div>
          <div className="action-text">
            Check the cover letter below, then approve. JobLoop fills the form and submits it for you.
          </div>
          <div className="action-row">
            <button
              className="btn btn-primary btn-sm"
              disabled={acting !== null}
              onClick={() => void act('approve', () => api.approveApplication(app.id), 'Approved. Applying now.')}
            >
              {acting === 'approve' ? <Spinner size={14} /> : <Send size={14} />} Approve &amp; apply
            </button>
            {linkBtn}
          </div>
        </div>
      );
    }

    if (app && app.status === 'needs_review' && app.holdReason === 'unknown_questions') {
      const n = app.pendingQuestions.length;
      return (
        <div className="action-box box-amber">
          <div className="action-title">Needs your answers</div>
          <div className="action-text">
            The form asks {n} question{n === 1 ? '' : 's'} JobLoop could not answer with confidence. Answer
            {n === 1 ? ' it' : ' them'} on the Applications page and JobLoop will finish the application.
          </div>
          <div className="action-row">
            <button className="btn btn-primary btn-sm" onClick={() => openApp(app.id)}>
              Answer questions
            </button>
            {linkBtn}
          </div>
        </div>
      );
    }

    if (app && (app.status === 'needs_review' || app.status === 'failed')) {
      const failed = app.status === 'failed';
      return (
        <div className={`action-box ${failed ? 'box-red' : 'box-amber'}`}>
          <div className="action-title">
            {failed ? 'Application failed' : holdDescription(app.holdReason) || 'Needs review'}
          </div>
          <div className="action-text">
            {app.failureReason || 'The form did not submit. Check the job page, then retry.'}
          </div>
          <div className="action-row">
            <button
              className="btn btn-primary btn-sm"
              disabled={acting !== null}
              onClick={() =>
                void act(
                  'retry',
                  () => (failed ? api.retryApplication(app.id) : api.approveApplication(app.id)),
                  'Retrying the application now.',
                )
              }
            >
              {acting === 'retry' ? <Spinner size={14} /> : <RotateCcw size={14} />} Retry application
            </button>
            {linkBtn}
          </div>
        </div>
      );
    }

    if (app && app.status === 'manual_required') {
      return (
        <div className="action-box box-neutral">
          <div className="action-title">Apply on the company site</div>
          <div className="action-text">
            {app.failureReason || 'This employer uses its own application page.'} Open the job, submit there, then mark it
            applied here.
          </div>
          <div className="action-row">
            <a className="btn btn-primary btn-sm" href={openLink} target="_blank" rel="noreferrer">
              Open job page <ArrowUpRight size={14} />
            </a>
            <button
              className="btn btn-outline btn-sm"
              disabled={acting !== null}
              onClick={() =>
                void act('mark', () => api.markApplied(job.id), 'Marked as applied. Added to your applications.')
              }
            >
              Mark applied
            </button>
          </div>
        </div>
      );
    }

    if (job.status === 'skipped' && !app) {
      return (
        <div className="action-box box-neutral">
          <div className="action-title">You skipped this role</div>
          <div className="action-text">Restore it to see it in your matches again and apply.</div>
          <div className="action-row">
            <button
              className="btn btn-outline btn-sm"
              disabled={acting !== null}
              onClick={() => void act('restore', () => api.restoreJob(job.id), 'Role restored.')}
            >
              <RotateCcw size={14} /> Restore
            </button>
          </div>
        </div>
      );
    }

    if (job.ats === 'external') {
      return (
        <div className="action-box box-neutral">
          <div className="action-title">Apply on {SOURCE_LABELS[job.source] ?? 'the company site'}</div>
          <div className="action-text">
            This job is not on a form JobLoop can submit. Open it, finish your application on the site, then mark it
            applied so it is tracked on your Applications page.
          </div>
          <div className="action-row">
            <a className="btn btn-primary btn-sm" href={openLink} target="_blank" rel="noreferrer">
              Open job page <ArrowUpRight size={14} />
            </a>
            <button
              className="btn btn-outline btn-sm"
              disabled={acting !== null}
              onClick={() => void act('mark', () => api.markApplied(job.id), 'Marked as applied. Added to your applications.')}
            >
              {acting === 'mark' ? <Spinner size={14} /> : <CheckCircle2 size={14} />} Mark applied
            </button>
            <button
              className="btn btn-ghost btn-sm"
              disabled={acting !== null}
              onClick={() => void act('skip', () => api.skipJob(job.id), 'Skipped.')}
            >
              <SkipForward size={14} /> Skip
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="action-box box-plain">
        <div className="action-title">Ready when you are</div>
        <div className="action-text">
          JobLoop opens the {ATS_LABELS[job.ats] ?? job.ats} form, fills it with your profile and resume, answers the
          standard questions and submits it. A CAPTCHA or an unusual question pauses the application for your review.
        </div>
        <div className="action-row">
          <button
            className="btn btn-primary btn-sm"
            disabled={acting !== null}
            onClick={() =>
              void act('apply', () => api.applyJob(job.id), 'Queued. JobLoop is applying now. Follow it on the Applications page.')
            }
          >
            {acting === 'apply' ? <Spinner size={14} /> : <Send size={14} />} Apply now
          </button>
          {linkBtn}
          <button
            className="btn btn-ghost btn-sm"
            disabled={acting !== null}
            onClick={() => void act('skip', () => api.skipJob(job.id), 'Skipped.')}
          >
            <SkipForward size={14} /> Skip
          </button>
        </div>
      </div>
    );
  };

  const emptyText =
    tab === 'skipped'
      ? 'Roles you skip land here. You can restore them at any time.'
      : tab === 'manual'
        ? 'No company-site roles right now. Those are roles JobLoop cannot fill automatically, so you apply by hand.'
        : query.trim()
          ? 'No roles match this search. Try a different word or clear the search.'
          : 'No matches yet. Run the agent from the top bar to fetch and score live roles.';

  return (
    <div className="page">
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`tab${tab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search title, company or location"
            aria-label="Search matches"
          />
        </div>
        <select className="select select-sm sort-select" value={sort} onChange={(e) => setSort(e.target.value as 'score' | 'date' | 'company')}>
          <option value="score">Best match</option>
          <option value="date">Newest first</option>
          <option value="company">Company A–Z</option>
        </select>
        <span className="muted small toolbar-count">
          {total} role{total === 1 ? '' : 's'}
        </span>
      </div>

      <div className="split">
        <div className="list-col">
          {loading && jobs.length === 0 ? (
            <div className="card">
              <Empty title="Loading matches…" />
            </div>
          ) : jobs.length === 0 ? (
            <div className="card">
              <Empty title="Nothing here yet" text={emptyText} />
            </div>
          ) : (
            <div className="job-list">
              {jobs.map((j) => (
                <button
                  key={j.id}
                  className={`job-item${selectedJobId === j.id ? ' active' : ''}`}
                  onClick={() => onSelect(j.id)}
                >
                  <ScoreRing score={j.score} size={42} />
                  <div className="job-item-main">
                    <div className="job-item-title">{j.title}</div>
                    <div className="job-item-meta">
                      {j.company} · {j.location || j.workplace || 'Location not listed'}
                    </div>
                    <JobCheckChips job={j} />
                    <div className="job-item-foot">
                      <Badge tone={recTone(j.recommendation)}>{recLabel(j.recommendation)}</Badge>
                      {j.status !== 'new' ? (
                        <Badge tone={jobStatusTone(j.status)}>{JOB_STATUS_LABELS[j.status]}</Badge>
                      ) : null}
                      <span className="muted small">
                        {[ATS_LABELS[j.ats] ?? j.ats, SOURCE_LABELS[j.source] ?? j.source]
                          .filter((v, i, arr) => arr.indexOf(v) === i)
                          .join(' · ')}{' '}
                        · {relativeTime(j.postedAt || j.discoveredAt)}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <aside className="panel card">
          {!job ? (
            <Empty title="Select a role" text="Pick a role from the list to see why it matches and to apply." />
          ) : (
            <div className="detail">
              <div className="detail-head">
                <ScoreRing score={job.score} size={56} />
                <div className="detail-head-main">
                  <div className="eyebrow">
                    {job.company} · {SOURCE_LABELS[job.source] ?? job.source}
                  </div>
                  <h2 className="detail-title">{job.title}</h2>
                  <div className="detail-meta">
                    <span>
                      <MapPin size={13} /> {job.location || 'Location not listed'}
                    </span>
                    {job.workplace ? <span>{titleCase(job.workplace)}</span> : null}
                    {job.salary ? <span>{salaryText(job.salary)}</span> : null}
                    <span>Posted {relativeTime(job.postedAt || job.discoveredAt)}</span>
                  </div>
                  <div className="chips detail-badges">
                    <Badge tone={recTone(job.recommendation)}>
                      {recLabel(job.recommendation)} · {job.score}%
                    </Badge>
                    <Badge tone="neutral">{ATS_LABELS[job.ats] ?? job.ats}</Badge>
                    {app ? <Badge tone={appStatusTone(app.status)}>{applicationStatusLabel(app)}</Badge> : null}
                  </div>
                </div>
              </div>

              {renderActions()}

              <JobCheckList job={job} />

              {job.aiSummary ? <p className="ai-summary">{job.aiSummary}</p> : null}

              {job.reasons.length > 0 || job.gaps.length > 0 ? (
                <div className="detail-section">
                  <div className="section-label">Why this matches</div>
                  <ul className="reason-list">
                    {job.reasons.map((r, i) => (
                      <li key={`r-${i}`} className="reason-good">
                        <CheckCircle2 size={15} />
                        <span>{r}</span>
                      </li>
                    ))}
                    {job.gaps.map((g, i) => (
                      <li key={`g-${i}`} className="reason-gap">
                        <AlertTriangle size={15} />
                        <span>{g}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {job.matchedSkills.length > 0 || job.missingSkills.length > 0 ? (
                <div className="detail-section">
                  <div className="section-label">Skills</div>
                  <div className="chips">
                    {job.matchedSkills.slice(0, 12).map((s) => (
                      <span className="chip chip-green" key={s}>
                        {s}
                      </span>
                    ))}
                    {job.missingSkills.slice(0, 8).map((s) => (
                      <span className="chip chip-dashed" key={s}>
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="detail-section">
                <div className="section-label">Cover letter</div>
                {app?.coverLetter || job.coverLetter ? (
                  <details className="fold">
                    <summary>Preview the drafted cover letter</summary>
                    <pre className="letter">{app?.coverLetter || job.coverLetter}</pre>
                  </details>
                ) : (
                  <p className="muted small">JobLoop writes a cover letter when you apply, using only facts from your resume.</p>
                )}
              </div>

              <div className="detail-section">
                <div className="section-label">Job description</div>
                <div className={`desc${showFullDesc ? '' : ' clamped'}`}>
                  {job.description || 'No description was provided by this source.'}
                </div>
                {job.description.length > 700 ? (
                  <button className="link-btn" onClick={() => setShowFullDesc((v) => !v)}>
                    {showFullDesc ? (
                      <>
                        Show less <ChevronUp size={13} />
                      </>
                    ) : (
                      <>
                        Show full description <ChevronDown size={13} />
                      </>
                    )}
                  </button>
                ) : null}
              </div>

              <div className="detail-foot">
                <a className="link" href={job.url || job.applyUrl} target="_blank" rel="noreferrer">
                  View original posting <ExternalLink size={12} />
                </a>
                {job.excludedReason ? <span className="muted small">Filtered: {job.excludedReason}</span> : null}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
