/** A practical skill vocabulary used for local, explainable resume-to-job matching. */
export interface SkillDef {
  name: string;
  re: RegExp;
}

const def = (name: string, pattern: string): SkillDef => ({ name, re: new RegExp(pattern, 'i') });

export const SKILLS: SkillDef[] = [
  def('JavaScript', '\\b(?:javascript|ecmascript|es6)\\b'),
  def('TypeScript', '\\btypescript\\b'),
  def('React', '\\breact(?:\\.js|js)?\\b'),
  def('Next.js', '\\bnext\\.?js\\b'),
  def('Vue.js', '\\bvue(?:\\.js|js)?\\b'),
  def('Angular', '\\bangular\\b'),
  def('Node.js', '\\bnode(?:\\.js|js)?\\b'),
  def('Express', '\\bexpress(?:\\.js|js)?\\b'),
  def('HTML', '\\bhtml5?\\b'),
  def('CSS', '\\bcss3?\\b'),
  def('Tailwind CSS', '\\btailwind\\b'),
  def('Python', '\\bpython\\b'),
  def('Django', '\\bdjango\\b'),
  def('Flask', '\\bflask\\b'),
  def('Java', '\\bjava\\b'),
  def('Spring Boot', '\\bspring\\s*boot\\b'),
  def('Go', '\\bgolang\\b'),
  def('Rust', '\\brust\\b'),
  def('C++', '\\bc\\+\\+\\b'),
  def('C#', '\\bc#\\b'),
  def('Ruby', '\\bruby(?:\\s+on\\s+rails)?\\b'),
  def('PHP', '\\bphp\\b'),
  def('Swift', '\\bswift\\b'),
  def('Kotlin', '\\bkotlin\\b'),
  def('SQL', '\\bsql\\b'),
  def('PostgreSQL', '\\bpostgres(?:ql)?\\b'),
  def('MySQL', '\\bmysql\\b'),
  def('MongoDB', '\\bmongo(?:db)?\\b'),
  def('Redis', '\\bredis\\b'),
  def('GraphQL', '\\bgraphql\\b'),
  def('REST APIs', '\\brest(?:ful)?\\s*(?:api|apis|services)?\\b'),
  def('AWS', '\\b(?:aws|amazon web services)\\b'),
  def('Azure', '\\bazure\\b'),
  def('Google Cloud', '\\b(?:gcp|google cloud)\\b'),
  def('Docker', '\\bdocker\\b'),
  def('Kubernetes', '\\b(?:kubernetes|k8s)\\b'),
  def('Terraform', '\\bterraform\\b'),
  def('CI/CD', '\\b(?:ci/cd|continuous integration|continuous delivery|github actions|jenkins)\\b'),
  def('Git', '\\bgit\\b'),
  def('Linux', '\\blinux\\b'),
  def('Kafka', '\\bkafka\\b'),
  def('Spark', '\\bapache spark\\b|\\bspark\\b'),
  def('Airflow', '\\bairflow\\b'),
  def('dbt', '\\bdbt\\b'),
  def('Machine Learning', '\\bmachine learning\\b|\\bml\\b'),
  def('Deep Learning', '\\bdeep learning\\b'),
  def('NLP', '\\b(?:nlp|natural language processing)\\b'),
  def('LLMs', '\\b(?:llms?|large language models?|generative ai|genai)\\b'),
  def('PyTorch', '\\bpytorch\\b'),
  def('TensorFlow', '\\btensorflow\\b'),
  def('Data Analysis', '\\bdata analysis\\b|\\bdata analytics\\b'),
  def('Data Engineering', '\\bdata engineering\\b|\\bdata pipelines?\\b|\\betl\\b'),
  def('Tableau', '\\btableau\\b'),
  def('Power BI', '\\bpower\\s*bi\\b'),
  def('Excel', '\\b(?:excel|spreadsheets?)\\b'),
  def('Figma', '\\bfigma\\b'),
  def('UI Design', '\\bui design\\b|\\binterface design\\b|\\bwireframes?\\b'),
  def('UX Research', '\\bux research\\b|\\buser research\\b|\\busability\\b'),
  def('Design Systems', '\\bdesign systems?\\b'),
  def('Product Management', '\\bproduct management\\b|\\bproduct strategy\\b|\\bproduct roadmap\\b|\\bproduct owner\\b'),
  def('Product Roadmap', '\\broadmap(?:ping|s)?\\b'),
  def('PRDs', '\\bprds?\\b|\\bproduct requirements?\\b'),
  def('Stakeholder Management', '\\bstakeholders?\\b'),
  def('User Research', '\\buser research\\b|\\buser interviews?\\b|\\bcustomer interviews?\\b|\\buser discovery\\b'),
  def('MVP Development', '\\bmvps?\\b'),
  def('Go-to-Market', '\\bgo[- ]to[- ]market\\b|\\bgtm\\b'),
  def('Product Metrics', '\\bkpis?\\b|\\bsuccess metrics\\b|\\bnorth star\\b|\\bproduct metrics\\b'),
  def('Prioritization', '\\bprioriti[sz]ation\\b'),
  def('RAG', '\\brag\\b|\\bretrieval[- ]augmented\\b'),
  def('AI Agents', '\\bagentic\\b|\\bai agents?\\b|\\bgenai\\b|\\bgenerative ai\\b'),
  def('Prompt Engineering', '\\bprompt engineering\\b|\\bcontext engineering\\b'),
  def('MCP', '\\bmcp\\b'),
  def('ServiceNow', '\\bservicenow\\b'),
  def('Project Management', '\\bproject management\\b|\\bprogram management\\b'),
  def('Agile / Scrum', '\\b(?:agile|scrum|kanban)\\b'),
  def('Jira', '\\bjira\\b'),
  def('Salesforce', '\\bsalesforce\\b'),
  def('HubSpot', '\\bhubspot\\b'),
  def('SEO', '\\bseo\\b|\\bsearch engine optimization\\b'),
  def('Content Marketing', '\\bcontent marketing\\b|\\bcontent strategy\\b'),
  def('Copywriting', '\\bcopywriting\\b|\\bcopywriter\\b'),
  def('Google Analytics', '\\bgoogle analytics\\b|\\bga4\\b'),
  def('Paid Ads', '\\b(?:google ads|meta ads|paid ads|paid media|ppc|sem)\\b'),
  def('Social Media', '\\bsocial media\\b'),
  def('Email Marketing', '\\bemail marketing\\b|\\blifecycle marketing\\b|\\bcrm marketing\\b'),
  def('Customer Success', '\\bcustomer success\\b'),
  def('Account Management', '\\baccount management\\b|\\baccount manager\\b'),
  def('Sales', '\\bsales\\b|\\bbusiness development\\b|\\blead generation\\b'),
  def('Recruiting', '\\brecruit(?:ing|ment|er)\\b|\\btalent acquisition\\b'),
  def('Operations', '\\boperations\\b|\\boperational excellence\\b'),
  def('Customer Support', '\\bcustomer support\\b|\\bcustomer service\\b|\\btechnical support\\b'),
  def('Financial Analysis', '\\bfinancial analysis\\b|\\bfinancial modeling\\b|\\bfp&a\\b'),
  def('Accounting', '\\baccounting\\b|\\bbookkeeping\\b|\\bgaap\\b'),
  def('Communication', '\\bcommunication skills\\b|\\bwritten and verbal communication\\b'),
  def('Leadership', '\\bleadership\\b|\\bpeople management\\b|\\bmentor(?:ing|ship)?\\b'),
  def('Experimentation', '\\ba/?b test(?:ing|s)?\\b|\\bexperimentation\\b'),
];

export function extractSkills(text: string | null | undefined): string[] {
  if (!text) return [];
  const found: string[] = [];
  for (const skill of SKILLS) {
    if (skill.re.test(text)) found.push(skill.name);
  }
  return found;
}

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'or', 'the', 'of', 'for', 'in', 'at', 'to', 'with', 'on', 'remote', 'us', 'uk', 'eu',
]);

const TITLE_ALIASES: Record<string, string> = {
  apm: 'Associate Product Manager',
  spm: 'Senior Product Manager',
  gpm: 'Group Product Manager',
  pm: 'Product Manager',
};

/** Expand short job-title acronyms ("APM") and fix common typos before matching or searching. */
export function expandTitle(title: string): string {
  const fixed = title.replace(/\bmanger\b/gi, 'Manager').replace(/\bmanagar\b/gi, 'Manager');
  return fixed
    .split(/(\s+|[/,&()-])/)
    .map((part) => {
      const key = part.toLowerCase();
      return TITLE_ALIASES[key] ?? part;
    })
    .join('');
}

export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export const ROLE_FAMILIES: { family: string; terms: string[] }[] = [
  {
    family: 'engineering',
    terms: [
      'engineer', 'developer', 'programmer', 'software', 'backend', 'frontend', 'fullstack', 'full-stack',
      'devops', 'sre', 'architect', 'mobile', 'ios', 'android', 'data engineer', 'qa', 'test', 'security',
    ],
  },
  {
    family: 'data',
    terms: ['data analyst', 'data scientist', 'analytics', 'machine learning', 'ml', 'bi', 'business intelligence', 'data science'],
  },
  {
    family: 'design',
    terms: ['designer', 'design', 'ux', 'ui', 'creative', 'brand designer', 'illustrator', 'researcher'],
  },
  {
    family: 'product',
    terms: ['product manager', 'product owner', 'product lead', 'product management', 'product analyst'],
  },
  {
    family: 'marketing',
    terms: ['marketing', 'growth', 'seo', 'content', 'copywriter', 'social media', 'demand generation', 'communications', 'community'],
  },
  {
    family: 'sales',
    terms: ['sales', 'account executive', 'business development', 'account manager', 'partnerships', 'revenue'],
  },
  {
    family: 'customer',
    terms: ['customer success', 'customer support', 'customer service', 'support', 'csm'],
  },
  {
    family: 'operations',
    terms: ['operations', 'project manager', 'program manager', 'chief of staff', 'logistics', 'supply chain', 'office manager'],
  },
  {
    family: 'people',
    terms: ['recruiter', 'recruiting', 'talent', 'people', 'human resources', 'hr'],
  },
  {
    family: 'finance',
    terms: ['finance', 'financial', 'accountant', 'accounting', 'controller', 'bookkeeper', 'fp&a', 'audit', 'tax'],
  },
];

export function roleFamilies(title: string): string[] {
  const t = ` ${title.toLowerCase().replace(/[^a-z0-9&+ ]+/g, ' ')} `;
  const families: string[] = [];
  for (const group of ROLE_FAMILIES) {
    if (group.terms.some((term) => t.includes(` ${term} `) || t.includes(` ${term}s `))) families.push(group.family);
  }
  return families;
}
