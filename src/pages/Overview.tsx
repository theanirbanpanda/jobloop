import { ArrowRight, Play } from 'lucide-react';
import type { DashboardData } from '../../shared/types';
import { ATS_LABELS, STAGE_LABELS, formatDate, relativeTime } from '../../shared/format';
import { JobCheckChips } from '../jobChecks';
import {
  Badge,
  Empty,
  ScoreRing,
  Spinner,
  appStatusTone,
  applicationStatusLabel,
  holdDescription,
  recLabel,
  recTone,
} from '../ui';
import type { PageId } from '../App';

interface Props {
  dashboard: DashboardData;
  openJob: (id: number) => void;
  openApp: (id: number) => void;
  go: (p: PageId) => void;
  onRun: () => void;
  runBusy: boolean;
}

export default function Overview({ dashboard, openJob, openApp, go, onRun, runBusy }: Props) {
  const { stats, currentRun, lastRun, nextRunAt, settings, topMatches, recentApplications } = dashboard;
  const firstName = settings.profile.firstName.trim();
  const mode = settings.automation.applyMode;
  const runForCard = currentRun ?? lastRun;

  const brief = currentRun
    ? 'The agent is working now. New matches and applications will appear here as it goes.'
    : !lastRun
      ? 'Your agent has not run yet. Start your first run to fetch live roles in India, score them against your resume and prepare applications.'
      : [
          `${stats.shortlisted} open role${stats.shortlisted === 1 ? '' : 's'} match your resume.`,
          stats.needsReview ? `${stats.needsReview} need${stats.needsReview === 1 ? 's' : ''} your review.` : '',
          nextRunAt && settings.automation.scheduleEnabled ? `Next run: ${formatDate(nextRunAt, true)}.` : '',
        ]
          .filter(Boolean)
          .join(' ');

  const cards = [
    { label: 'Matches ready', value: stats.shortlisted, sub: `${stats.discovered} roles found in India` },
    { label: 'Applications sent', value: stats.applied, sub: `${stats.appliedThisWeek} this week` },
    {
      label: 'Response rate',
      value: `${stats.responseRate}%`,
      sub: `${stats.interviews} interview${stats.interviews === 1 ? '' : 's'}${stats.offers ? ` · ${stats.offers} offer${stats.offers === 1 ? '' : 's'}` : ''}`,
    },
    {
      label: 'Left today',
      value: stats.remainingToday,
      sub: mode === 'auto' ? `auto-submit limit ${settings.preferences.dailyLimit}/day` : 'you approve each application',
    },
  ];

  const attention = recentApplications.filter(
    (a) => a.status === 'needs_review' || a.status === 'failed' || a.status === 'manual_required',
  );
  const attentionText = (a: (typeof recentApplications)[number]): string => {
    if (a.status === 'failed') return a.failureReason || 'The application failed before it was submitted.';
    if (a.status === 'manual_required') return 'This employer uses its own form. Apply there, then mark it applied.';
    if (a.holdReason === 'approval') return 'Cover letter is ready. Approve it and JobLoop sends it.';
    if (a.holdReason === 'unknown_questions') {
      const n = a.pendingQuestions.length;
      return `${n} question${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} your answer before JobLoop can continue.`;
    }
    if (a.holdReason === 'captcha') return 'The job site showed a security check. Finish this one by hand or retry.';
    return a.failureReason || holdDescription(a.holdReason);
  };

  return (
    <div className="page">
      <section className="brief-row">
        <p className="brief-text">
          {firstName ? <strong>{firstName}, </strong> : null}
          {brief}
        </p>
        <button className="btn btn-primary" onClick={onRun} disabled={runBusy}>
          {runBusy ? <Spinner size={15} /> : <Play size={15} />}
          {currentRun ? 'Running…' : lastRun ? 'Run now' : 'Start first run'}
        </button>
      </section>

      <section className="stat-strip">
        {cards.map((c) => (
          <div className="card stat-card" key={c.label}>
            <div className="eyebrow">{c.label}</div>
            <div className="stat-value">{c.value}</div>
            <div className="stat-sub">{c.sub}</div>
          </div>
        ))}
      </section>

      <div className="overview-grid">
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">Top matches</h3>
            <button className="link-btn" onClick={() => go('matches')}>
              All matches <ArrowRight size={14} />
            </button>
          </div>
          {topMatches.length === 0 ? (
            <Empty
              title="No matches yet"
              text="Run the agent to fetch live roles in India and score them against your resume."
            />
          ) : (
            <div className="match-list">
              {topMatches.map((j) => (
                <button key={j.id} className="match-row" onClick={() => openJob(j.id)}>
                  <ScoreRing score={j.score} />
                  <div className="match-main">
                    <div className="match-title">{j.title}</div>
                    <div className="match-meta">
                      {j.company} · {j.location || j.workplace || 'India'} · {relativeTime(j.postedAt || j.discoveredAt)}
                    </div>
                    <JobCheckChips job={j} />
                  </div>
                  <div className="match-right">
                    <Badge tone={recTone(j.recommendation)}>{recLabel(j.recommendation)}</Badge>
                    <span className="match-ats">{ATS_LABELS[j.ats] ?? j.ats}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <div className="overview-side">
          <section className="card">
            <div className="card-head">
              <h3 className="card-title">{currentRun ? 'Run in progress' : lastRun ? `Latest run` : 'No runs yet'}</h3>
              {currentRun ? (
                <span className="running-pill">
                  <Spinner size={13} /> Working
                </span>
              ) : lastRun ? (
                <Badge tone={lastRun.status === 'completed' ? 'green' : lastRun.status === 'partial' ? 'amber' : 'red'}>
                  {lastRun.status === 'completed' ? 'Completed' : lastRun.status === 'partial' ? 'Partial' : 'Failed'}
                </Badge>
              ) : null}
            </div>
            {runForCard ? (
              <>
                <p className="muted small run-when">
                  {formatDate(runForCard.startedAt, true)} · {runForCard.summary || 'Starting…'}
                </p>
                <div className="mini-stats">
                  <div>
                    <span className="mini-value">{runForCard.stats.fetched}</span>
                    <span className="mini-label">Fetched</span>
                  </div>
                  <div>
                    <span className="mini-value">{runForCard.stats.shortlisted}</span>
                    <span className="mini-label">Matches</span>
                  </div>
                  <div>
                    <span className="mini-value">{runForCard.stats.applied}</span>
                    <span className="mini-label">Applied</span>
                  </div>
                  <div>
                    <span className="mini-value">{runForCard.stats.needsReview}</span>
                    <span className="mini-label">Review</span>
                  </div>
                </div>
              </>
            ) : (
              <p className="muted small">Results will appear here after the first run.</p>
            )}
          </section>

          {attention.length > 0 ? (
            <section className="card">
              <div className="card-head">
                <h3 className="card-title">Needs your attention</h3>
              </div>
              <div className="attention-list">
                {attention.slice(0, 4).map((a) => (
                  <button key={a.id} className="attention-row" onClick={() => openApp(a.id)}>
                    <div className="attention-main">
                      <div className="match-title">{a.job?.title ?? 'Application'}</div>
                      <div className="match-meta">{a.job?.company}</div>
                      <div className="attention-text">{attentionText(a)}</div>
                    </div>
                    <div className="attention-right">
                      <Badge tone={appStatusTone(a.status)}>{applicationStatusLabel(a)}</Badge>
                      <ArrowRight size={15} />
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Recent applications</h3>
          <button className="link-btn" onClick={() => go('ledger')}>
            Open applications <ArrowRight size={14} />
          </button>
        </div>
        {recentApplications.length === 0 ? (
          <Empty
            title="No applications yet"
            text="Every application JobLoop prepares or sends is recorded here with its status and confirmation."
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Stage</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {recentApplications.slice(0, 6).map((a) => (
                  <tr key={a.id} className="clickable" onClick={() => openApp(a.id)}>
                    <td>
                      <div className="cell-title">{a.job?.title ?? 'Application'}</div>
                      <div className="cell-sub">
                        {a.job?.company} · {a.job?.location || a.job?.workplace || '—'}
                      </div>
                    </td>
                    <td>
                      <Badge tone={appStatusTone(a.status)}>{applicationStatusLabel(a)}</Badge>
                    </td>
                    <td>{a.status === 'submitted' ? STAGE_LABELS[a.stage] ?? a.stage : '—'}</td>
                    <td className="nowrap">{a.submittedAt ? formatDate(a.submittedAt) : formatDate(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
