export type ApplyMode = 'review' | 'auto';
export type RemotePreference = 'any' | 'remote' | 'hybrid' | 'onsite';

export interface Profile {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  github: string;
  portfolio: string;
  currentCompany: string;
  workAuthorization: string;
  needsSponsorship: string;
  yearsExperience: string;
  relevantYears: string;
  noticePeriod: string;
  expectedSalary: string;
  startDate: string;
  pronouns: string;
  howDidYouHear: string;
  relocation: string;
  consentToTerms: boolean;
}

export interface Preferences {
  titles: string[];
  locations: string[];
  remote: RemotePreference;
  employmentTypes: string[];
  minScore: number;
  dailyLimit: number;
  maxPerRun: number;
  maxAgeDays: number;
  excludeCompanies: string[];
  excludeKeywords: string[];
  /** Keep roles that ask for at most this many years. Roles with no stated experience stay. null = no limit. */
  maxExperienceYears: number | null;
  /** Include internship and trainee roles. */
  includeInternships: boolean;
  /** Hide roles that pay less than this per month in INR. 0 = no pay filter. */
  minMonthlySalary: number;
  /** When a pay filter is set, also hide roles that do not list pay. */
  requireKnownSalary: boolean;
  /** How many top matches the Overview page shows. */
  topMatches: number;
}

export interface AutomationSettings {
  applyMode: ApplyMode;
  scheduleEnabled: boolean;
  scheduleTime: string;
  timezone: string;
  aiTailor: boolean;
  headless: boolean;
}

export interface SourceSettings {
  linkedin: boolean;
  instahyre: boolean;
  internshala: boolean;
  shine: boolean;
  naukri: boolean;
  indeed: boolean;
  foundit: boolean;
  cutshort: boolean;
  apna: boolean;
  workable: boolean;
  websearch: boolean;
  remotive: boolean;
  arbeitnow: boolean;
  remoteok: boolean;
  jobicy: boolean;
  greenhouse: string[];
  lever: string[];
  ashby: string[];
  smartrecruiters: string[];
  /** Workday boards as host/tenant/site, e.g. salesforce.wd12.myworkdayjobs.com/salesforce/External_Career_Site */
  workday: string[];
  /** Company career page URLs to scan for jobs and links to their applicant system. */
  careers: string[];
  adzuna: {
    enabled: boolean;
    appId: string;
    appKey: string;
    country: string;
    what: string;
    where: string;
  };
}

export interface AiSettings {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AnswerRule {
  id: number;
  question: string;
  answer: string;
  updatedAt: string;
}

export interface Settings {
  profile: Profile;
  preferences: Preferences;
  automation: AutomationSettings;
  sources: SourceSettings;
  ai: AiSettings;
  onboardingComplete: boolean;
}

export type JobStatus =
  | 'new'
  | 'queued'
  | 'applying'
  | 'needs_review'
  | 'applied'
  | 'failed'
  | 'manual_required'
  | 'skipped';

export type Recommendation = 'strong' | 'good' | 'stretch' | 'skip';

export interface JobRecord {
  id: number;
  fingerprint: string;
  source: string;
  externalId: string;
  url: string;
  applyUrl: string;
  ats: string;
  title: string;
  company: string;
  location: string;
  workplace: string;
  employmentType: string;
  salary: string;
  description: string;
  tags: string[];
  postedAt: string;
  discoveredAt: string;
  updatedAt: string;
  score: number;
  scoreSource: 'local' | 'ai' | 'hybrid';
  matchedSkills: string[];
  missingSkills: string[];
  reasons: string[];
  gaps: string[];
  recommendation: Recommendation;
  status: JobStatus;
  excludedReason: string | null;
  aiSummary: string | null;
  coverLetter: string | null;
  firstRunId: number | null;
  lastRunId: number | null;
}

export type ApplicationStatus =
  | 'queued'
  | 'in_progress'
  | 'needs_review'
  | 'submitted'
  | 'failed'
  | 'manual_required';

export type ApplicationStage =
  | 'pending'
  | 'applied'
  | 'screening'
  | 'interview'
  | 'offer'
  | 'rejected'
  | 'withdrawn';

export type HoldReason =
  | 'approval'
  | 'unknown_questions'
  | 'captcha'
  | 'interrupted'
  | 'submission_error'
  | null;

export interface ApplicationRecord {
  id: number;
  jobId: number;
  status: ApplicationStatus;
  stage: ApplicationStage;
  holdReason: HoldReason;
  mode: 'auto' | 'approved';
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  lastAttemptAt: string | null;
  attempts: number;
  resumeId: number | null;
  coverLetter: string;
  confirmation: string;
  confirmationUrl: string;
  failureReason: string;
  pendingQuestions: string[];
  answersUsed: { question: string; answer: string }[];
  screenshotFile: string;
  runId: number | null;
  job?: JobRecord;
}

export interface RunStats {
  fetched: number;
  newJobs: number;
  scored: number;
  shortlisted: number;
  queued: number;
  applied: number;
  needsReview: number;
  failed: number;
  skipped: number;
  sources: {
    name: string;
    fetched: number;
    fresh: number;
    error?: string;
    ms: number;
  }[];
}

export interface RunRecord {
  id: number;
  trigger: 'scheduled' | 'manual' | 'approval' | 'demo';
  status: 'running' | 'completed' | 'partial' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  stats: RunStats;
  error: string;
  summary: string;
}

export interface RunLog {
  id: number;
  runId: number | null;
  ts: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface ResumeRecord {
  id: number;
  filename: string;
  originalName: string;
  mime: string;
  size: number;
  text: string;
  skills: string[];
  createdAt: string;
  active: boolean;
}

export interface DashboardData {
  settings: PublicSettings;
  stats: {
    discovered: number;
    shortlisted: number;
    applied: number;
    interviews: number;
    offers: number;
    needsReview: number;
    failed: number;
    appliedThisWeek: number;
    appliedToday: number;
    responseRate: number;
    remainingToday: number;
  };
  currentRun: RunRecord | null;
  lastRun: RunRecord | null;
  nextRunAt: string | null;
  /** Hosted showcase only: true when scheduled runs are paused from the site. */
  paused?: boolean;
  activeResume: ResumeRecord | null;
  topMatches: JobRecord[];
  recentApplications: ApplicationRecord[];
  recentLogs: RunLog[];
  queueCount: number;
}

export interface PublicSettings extends Settings {
  aiKeyConfigured: boolean;
}

export const DEFAULT_PROFILE: Profile = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  location: '',
  linkedin: '',
  github: '',
  portfolio: '',
  currentCompany: '',
  workAuthorization: 'Yes',
  needsSponsorship: 'No',
  yearsExperience: '',
  relevantYears: '',
  noticePeriod: '2 weeks',
  expectedSalary: '',
  startDate: 'Immediately',
  pronouns: '',
  howDidYouHear: 'LinkedIn',
  relocation: 'Maybe',
  consentToTerms: false,
};

export const DEFAULT_PREFERENCES: Preferences = {
  titles: [],
  locations: [],
  remote: 'any',
  employmentTypes: [],
  minScore: 62,
  dailyLimit: 8,
  maxPerRun: 10,
  maxAgeDays: 45,
  excludeCompanies: [],
  excludeKeywords: [],
  maxExperienceYears: null,
  includeInternships: true,
  minMonthlySalary: 0,
  requireKnownSalary: true,
  topMatches: 6,
};

export const DEFAULT_AUTOMATION: AutomationSettings = {
  applyMode: 'review',
  scheduleEnabled: true,
  scheduleTime: '09:00',
  timezone: 'Asia/Kolkata',
  aiTailor: true,
  headless: true,
};

export const DEFAULT_SOURCES: SourceSettings = {
  linkedin: true,
  instahyre: true,
  internshala: true,
  shine: true,
  naukri: true,
  indeed: true,
  foundit: true,
  cutshort: true,
  apna: true,
  workable: true,
  websearch: true,
  remotive: false,
  arbeitnow: false,
  remoteok: false,
  jobicy: false,
  // Indian companies with public Greenhouse, Lever and Ashby boards. These forms can be auto-filled.
  greenhouse: ['groww', 'slice', 'razorpaysoftwareprivatelimited'],
  lever: ['meesho', 'zeta', 'cred', 'paytm'],
  ashby: ['atlan', 'navi', 'bolna'],
  smartrecruiters: ['Freshworks', 'BoschGroup'],
  workday: ['salesforce.wd12.myworkdayjobs.com/salesforce/External_Career_Site'],
  careers: [
    'https://razorpay.com/careers/',
    'https://www.freshworks.com/company/careers/',
    'https://paytm.com/careers/',
    'https://www.phonepe.com/careers/job-openings/',
  ],
  adzuna: {
    enabled: false,
    appId: '',
    appKey: '',
    country: 'in',
    what: '',
    where: '',
  },
};

export const DEFAULT_AI: AiSettings = {
  enabled: false,
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
};

export const DEFAULT_SETTINGS: Settings = {
  profile: { ...DEFAULT_PROFILE },
  preferences: { ...DEFAULT_PREFERENCES },
  automation: { ...DEFAULT_AUTOMATION },
  sources: {
    ...DEFAULT_SOURCES,
    adzuna: { ...DEFAULT_SOURCES.adzuna },
  },
  ai: { ...DEFAULT_AI },
  onboardingComplete: false,
};

export const EMPTY_RUN_STATS: RunStats = {
  fetched: 0,
  newJobs: 0,
  scored: 0,
  shortlisted: 0,
  queued: 0,
  applied: 0,
  needsReview: 0,
  failed: 0,
  skipped: 0,
  sources: [],
};
