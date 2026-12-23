import type { ReactNode } from 'react';
import { Briefcase, CheckCircle2, GraduationCap, IndianRupee, Wrench } from 'lucide-react';
import type { JobRecord } from '../shared/types';
import { jobChecks } from '../shared/checks';

/**
 * A short row of facts from the posting: experience, education bar, salary and skill match.
 * A fact the posting does not state is left out (blank), never guessed.
 */
export function JobCheckChips({ job }: { job: JobRecord }) {
  const c = jobChecks(job);
  const rows: { key: string; tone: string; icon: ReactNode; text: string; title: string }[] = [];

  if (c.experience) {
    rows.push({
      key: 'exp',
      tone: '',
      icon: <Briefcase size={12} />,
      text: c.experience,
      title: 'Experience asked in the posting',
    });
  }
  if (c.education) {
    rows.push({
      key: 'edu',
      tone: ' check-warn',
      icon: <GraduationCap size={12} />,
      text: c.education,
      title: 'Degree or college the posting mentions',
    });
  }
  if (c.salary) {
    rows.push({
      key: 'sal',
      tone: '',
      icon: <IndianRupee size={12} />,
      text: c.salary,
      title: 'Salary stated in the posting',
    });
  }
  if (c.skills) {
    rows.push({
      key: 'skills',
      tone: c.skills.matched.length > 0 ? ' check-good' : ' check-warn',
      icon: c.skills.matched.length > 0 ? <CheckCircle2 size={12} /> : <Wrench size={12} />,
      text: `${c.skills.matched.length} of ${c.skills.total} skills match`,
      title: c.skills.matched.length
        ? `In your resume: ${c.skills.matched.join(', ')}`
        : `Not in your resume: ${c.skills.missing.join(', ')}`,
    });
  }
  if (!rows.length) return null;

  return (
    <div className="job-checks">
      {rows.map((r) => (
        <span key={r.key} className={`check${r.tone}`} title={r.title}>
          {r.icon}
          {r.text}
        </span>
      ))}
    </div>
  );
}

/** Detail view of the same checks. Rows with no data stay blank. */
export function JobCheckList({ job }: { job: JobRecord }) {
  const c = jobChecks(job);
  const items: { label: string; value: string }[] = [];
  if (c.experience) items.push({ label: 'Experience', value: c.experience });
  if (c.education) items.push({ label: 'Education', value: c.education });
  if (c.salary) items.push({ label: 'Salary', value: c.salary });
  if (c.skills) {
    items.push({
      label: 'Skills',
      value: `${c.skills.matched.length} of ${c.skills.total} match${
        c.skills.matched.length ? `: ${c.skills.matched.slice(0, 4).join(', ')}` : ''
      }`,
    });
  }
  if (!items.length) return null;

  return (
    <div className="detail-section">
      <div className="section-label">Quick checks</div>
      <div className="check-grid">
        {items.map((it) => (
          <div className="check-cell" key={it.label}>
            <span className="check-label">{it.label}</span>
            <span className="check-value">{it.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
