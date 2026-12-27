import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  LayoutDashboard,
  Play,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  X,
} from 'lucide-react';
import type { DashboardData } from '../shared/types';
import { formatDate } from '../shared/format';
import { STATIC_MODE, api, errText, showcase } from './api';
import { Spinner, type ToastKind } from './ui';
import Onboarding from './pages/Onboarding';
import Overview from './pages/Overview';
import Matches from './pages/Matches';
import Ledger from './pages/Ledger';
import Settings from './pages/Settings';
import Preferences from './pages/Preferences';
import { LogoMark } from './Logo';

export type PageId = 'overview' | 'matches' | 'ledger' | 'preferences' | 'settings';

const ALL_NAV: { id: PageId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'matches', label: 'Matches', icon: Sparkles },
  { id: 'ledger', label: 'Applications', icon: ClipboardList },
  { id: 'preferences', label: 'Preferences', icon: SettingsIcon },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

// Hosted mode: Preferences edits search preferences and resume through GitHub issues. Settings stay local.
const NAV = STATIC_MODE ? ALL_NAV.filter((n) => n.id !== 'settings') : ALL_NAV.filter((n) => n.id !== 'preferences');

const PAGE_TITLES: Record<PageId, string> = {
  overview: 'Overview',
  matches: 'Matches',
  ledger: 'Applications',
  preferences: 'Preferences',
  settings: 'Settings',
};

function pageFromHash(): PageId {
  const h = window.location.hash.replace(/^#\/?/, '');
  return (NAV.some((n) => n.id === h) ? h : 'overview') as PageId;
}

interface ToastState {
  id: number;
  message: string;
  kind: ToastKind;
}

export default function App() {
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [selectedAppId, setSelectedAppId] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [runStarting, setRunStarting] = useState(false);
  const activeRef = useRef(false);
  const hasDataRef = useRef(false);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((message: string, kind: ToastKind = 'info') => {
    setToast({ id: Date.now(), message, kind });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === 'error' ? 6500 : 3800);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const d = await api.dashboard();
      hasDataRef.current = true;
      setDashboard(d);
      setLoadError('');
      setTick((t) => t + 1);
      activeRef.current = Boolean(d.currentRun) || d.queueCount > 0;
    } catch (e) {
      if (!hasDataRef.current) setLoadError(errText(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    // The hosted showcase polls for a newer snapshot; the local app polls while the agent is busy.
    const timer = window.setInterval(
      () => {
        if (STATIC_MODE || activeRef.current) void refresh();
      },
      STATIC_MODE ? 15000 : 2200,
    );
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    activeRef.current = Boolean(dashboard?.currentRun) || (dashboard?.queueCount ?? 0) > 0;
  }, [dashboard]);

  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = useCallback((p: PageId) => {
    setPage(p);
    if (window.location.hash !== `#/${p}`) window.history.replaceState(null, '', `#/${p}`);
    window.scrollTo({ top: 0 });
  }, []);

  const openJob = useCallback(
    (id: number) => {
      setSelectedJobId(id);
      go('matches');
    },
    [go],
  );

  const openApp = useCallback(
    (id: number) => {
      setSelectedAppId(id);
      go('ledger');
    },
    [go],
  );

  const startRun = useCallback(async () => {
    if (STATIC_MODE) {
      if (!showcase.runUrl) {
        showToast('This hosted showcase is read-only.', 'info');
        return;
      }
      window.open(showcase.runUrl, '_blank', 'noopener');
      showToast('GitHub opened in a new tab. Click "Create new issue" to start a search. Results show here in about 5 minutes.', 'info');
      return;
    }
    if (runStarting) return;
    setRunStarting(true);
    try {
      await api.startRun();
      showToast('Run started. New matches and applications will appear as the agent works.', 'info');
      await refresh();
    } catch (e) {
      showToast(errText(e), 'error');
    } finally {
      setRunStarting(false);
    }
  }, [refresh, runStarting, showToast]);

  const openControlIssue = useCallback(
    (url: string, action: string) => {
      if (!url) return;
      window.open(url, '_blank', 'noopener');
      showToast(`GitHub opened in a new tab. Click "Create new issue" to ${action} automatic runs.`, 'info');
    },
    [showToast],
  );

  if (!dashboard) {
    if (loadError) {
      return (
        <div className="splash">
          <div className="card splash-card">
            <AlertCircle size={26} color="var(--red)" />
            <h2 className="card-title">JobLoop cannot reach its server</h2>
            <p className="muted">{loadError}</p>
            <button className="btn btn-primary" onClick={() => void refresh()}>
              Try again
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="splash">
        <div className="splash-brand">
          <LogoMark size={56} />
          <span className="display splash-logo">JobLoop</span>
          <Spinner size={18} />
        </div>
      </div>
    );
  }

  if (!dashboard.settings.onboardingComplete && !STATIC_MODE) {
    return (
      <Onboarding
        settings={dashboard.settings}
        onDone={async () => {
          await refresh();
        }}
      />
    );
  }

  const stats = dashboard.stats;
  const ledgerBadge = stats.needsReview + stats.failed;
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const running = Boolean(dashboard.currentRun);

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <LogoMark size={38} />
          <div className="brand-text">
            <span className="brand-mark">JobLoop</span>
            <span className="brand-sub">daily job agent</span>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((item) => {
            const Icon = item.icon;
            const count = item.id === 'matches' ? stats.shortlisted : item.id === 'ledger' ? ledgerBadge : 0;
            return (
              <button
                key={item.id}
                className={`nav-item${page === item.id ? ' active' : ''}`}
                onClick={() => go(item.id)}
              >
                <Icon size={18} />
                <span className="nav-label">{item.label}</span>
                {count > 0 ? (
                  <span className={`nav-count${item.id === 'ledger' && stats.needsReview > 0 ? ' amber' : ''}`}>{count}</span>
                ) : null}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <div className="foot-label">Next automatic run</div>
          <div className="foot-value">
            {dashboard.settings.automation.scheduleEnabled
              ? dashboard.nextRunAt
                ? formatDate(dashboard.nextRunAt, true)
                : 'Scheduled'
              : 'Schedule is off'}
          </div>
          <div className="foot-mode">
            <span className="dot" />
            Review before applying
          </div>
        </div>
      </aside>

      <main className="main">
        {STATIC_MODE ? (
          <div className="showcase-bar">
            <span>
              <strong>{dashboard.paused ? 'Automatic runs are paused.' : 'Live showcase.'}</strong>{' '}
              {dashboard.paused
                ? 'Scheduled searches are off. You can still search by hand.'
                : 'JobLoop runs on GitHub every day at 09:00 IST. If a run fails, it tries again at 11:00 and 13:00 IST. Edit search preferences and resume on the Preferences page.'}
            </span>
            {showcase.canControl ? (
              <button
                className="link-btn"
                onClick={() =>
                  openControlIssue(dashboard.paused ? showcase.resumeUrl : showcase.pauseUrl, dashboard.paused ? 'resume' : 'pause')
                }
              >
                {dashboard.paused ? 'Resume automatic runs' : 'Pause automatic runs'}
              </button>
            ) : null}
            {showcase.repoUrl ? (
              <a href={showcase.repoUrl} target="_blank" rel="noreferrer">
                Source on GitHub
              </a>
            ) : null}
          </div>
        ) : null}
        <header className="topbar">
          <div>
            <div className="eyebrow">{today}</div>
            <h1 className="page-title">{PAGE_TITLES[page]}</h1>
          </div>
          <div className="topbar-actions">
            {running ? (
              <span className="running-pill">
                <Spinner size={14} /> Working now
              </span>
            ) : null}
            <button className="btn btn-primary" onClick={() => void startRun()} disabled={running || runStarting}>
              {running || runStarting ? <Spinner size={15} /> : STATIC_MODE ? <Search size={15} /> : <Play size={15} />}
              {running ? 'Running…' : STATIC_MODE ? 'Search jobs now' : 'Run agent'}
            </button>
          </div>
        </header>

        {page === 'overview' ? (
          <Overview
            dashboard={dashboard}
            openJob={openJob}
            openApp={openApp}
            go={go}
            onRun={() => void startRun()}
            runBusy={running || runStarting}
          />
        ) : null}
        {page === 'matches' ? (
          <Matches
            tick={tick}
            selectedJobId={selectedJobId}
            onSelect={setSelectedJobId}
            openApp={openApp}
            onChanged={refresh}
            toast={showToast}
          />
        ) : null}
        {page === 'ledger' ? (
          <Ledger
            dashboard={dashboard}
            tick={tick}
            selectedAppId={selectedAppId}
            onSelect={setSelectedAppId}
            openJob={openJob}
            onChanged={refresh}
            toast={showToast}
          />
        ) : null}
        {page === 'preferences' && STATIC_MODE ? (
          <Preferences settings={dashboard.settings} toast={showToast} refresh={refresh} />
        ) : null}
        {page === 'settings' ? (
          <Settings
            settings={dashboard.settings}
            toast={showToast}
            refresh={refresh}
            onSaved={(saved) => {
              setDashboard((d) =>
                d
                  ? {
                      ...d,
                      settings: saved,
                    }
                  : d,
              );
              void refresh();
            }}
          />
        ) : null}
      </main>

      {toast ? (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.kind === 'success' ? <CheckCircle2 size={17} /> : toast.kind === 'error' ? <AlertCircle size={17} /> : null}
          <span>{toast.message}</span>
          <button className="toast-x" aria-label="Dismiss" onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
