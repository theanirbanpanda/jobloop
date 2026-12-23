import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ApplicationStatus, HoldReason, JobStatus, RunLog } from '../shared/types';
import { APPLICATION_STATUS_LABELS } from '../shared/format';

export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'ink' | 'neutral';
export type ToastKind = 'success' | 'error' | 'info';
export type ToastFn = (message: string, kind?: ToastKind) => void;

export const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  new: 'New',
  queued: 'Queued',
  applying: 'Applying',
  needs_review: 'Needs review',
  applied: 'Applied',
  failed: 'Failed',
  manual_required: 'Manual apply',
  skipped: 'Skipped',
};

export function recTone(rec: string): Tone {
  if (rec === 'strong') return 'green';
  if (rec === 'good') return 'blue';
  if (rec === 'stretch') return 'amber';
  return 'neutral';
}

export function recLabel(rec: string): string {
  if (rec === 'strong') return 'Strong match';
  if (rec === 'good') return 'Good match';
  if (rec === 'stretch') return 'Stretch';
  return 'Not a fit';
}

export function jobStatusTone(status: JobStatus): Tone {
  switch (status) {
    case 'applied':
      return 'green';
    case 'needs_review':
      return 'amber';
    case 'failed':
      return 'red';
    case 'queued':
    case 'applying':
      return 'blue';
    default:
      return 'neutral';
  }
}

export function OptionsSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
}) {
  const opts = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
      {opts.map((o) => (
        <option key={o} value={o}>
          {o || 'Select…'}
        </option>
      ))}
    </select>
  );
}

export function appStatusTone(status: ApplicationStatus): Tone {
  switch (status) {
    case 'submitted':
      return 'green';
    case 'needs_review':
      return 'amber';
    case 'failed':
      return 'red';
    case 'queued':
    case 'in_progress':
      return 'blue';
    default:
      return 'neutral';
  }
}

export function applicationStatusLabel(app: { status: ApplicationStatus; holdReason: HoldReason }): string {
  if (app.status === 'needs_review') {
    switch (app.holdReason) {
      case 'approval':
        return 'Ready for review';
      case 'unknown_questions':
        return 'Needs answers';
      case 'captcha':
        return 'Security check';
      case 'interrupted':
        return 'Interrupted';
      default:
        return 'Needs review';
    }
  }
  return APPLICATION_STATUS_LABELS[app.status] ?? app.status;
}

export function holdDescription(reason: HoldReason): string {
  switch (reason) {
    case 'approval':
      return 'Waiting for your OK';
    case 'unknown_questions':
      return 'Needs your answers';
    case 'captcha':
      return 'Security check on the job site';
    case 'interrupted':
      return 'The app stopped while this was in progress';
    case 'submission_error':
      return 'The form did not submit';
    default:
      return '';
  }
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden />;
}

export function ScoreRing({ score, size = 46 }: { score: number; size?: number }) {
  const stroke = Math.max(3, Math.round(size / 11));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  const color =
    score >= 80 ? 'var(--green)' : score >= 68 ? 'var(--blue)' : score >= 55 ? 'var(--amber)' : 'var(--faint)';
  return (
    <div className="score-ring" style={{ width: size, height: size }} title={`${score}% match`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span style={{ fontSize: Math.round(size * 0.3) }}>{score}</span>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  );
}

export function Field({
  label,
  hint,
  children,
  wide,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={`field${wide ? ' wide' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

export function TagInput({
  value,
  onChange,
  placeholder,
  suggestions,
  id,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  suggestions?: string[];
  id?: string;
}) {
  const [draft, setDraft] = useState('');

  const add = (raw: string) => {
    const parts = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    for (const p of parts) {
      if (!next.some((v) => v.toLowerCase() === p.toLowerCase())) next.push(p.slice(0, 80));
    }
    onChange(next);
    setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && draft === '' && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  const unused = (suggestions ?? []).filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase())).slice(0, 8);

  return (
    <div className="tag-input-wrap">
      <div className="tag-input">
        {value.map((v) => (
          <span className="chip" key={v}>
            {v}
            <button type="button" className="chip-x" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}>
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => add(draft)}
          placeholder={value.length ? 'Add another…' : placeholder}
        />
      </div>
      {unused.length > 0 ? (
        <div className="tag-suggest">
          {unused.map((s) => (
            <button type="button" key={s} className="chip chip-suggest" onClick={() => add(s)}>
              + {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Empty({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {text ? <div className="empty-text">{text}</div> : null}
      {children}
    </div>
  );
}

export function LogBox({ logs, empty }: { logs: RunLog[]; empty?: string }) {
  return (
    <div className="logbox">
      {logs.length === 0 ? (
        <div className="log-empty">{empty ?? 'No log lines yet.'}</div>
      ) : (
        logs.map((l) => (
          <div key={l.id} className={`log-line lv-${l.level}`}>
            <span className="log-time">
              {new Date(l.ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
            <span className="log-msg">{l.message}</span>
          </div>
        ))
      )}
    </div>
  );
}

export function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
