import 'server-only';
import type { IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { COMPANY_DIRECTORY, type CompanyDirectoryEntry } from '@/lib/search/company-directory';
import {
  normalizePostingDate,
  normalizeUnixPostingDate,
  postingDateTimestamp,
} from '@/lib/search/result-normalization';

export type InternshipSource =
  | 'Adzuna'
  | 'Greenhouse'
  | 'Lever'
  | 'Ashby'
  | 'SmartRecruiters'
  | 'Company Site'
  | 'Google Jobs'
  | 'JSearch'
  | 'Bright Data'
  | 'TheirStack'
  | 'Social Web'
  | 'Web Search';

export interface InternshipSearchResult {
  id: string;
  title: string;
  company: string;
  location: string;
  salaryMin?: number;
  salaryMax?: number;
  modality?: 'remote' | 'hybrid' | 'on-site';
  applyUrl: string;
  postedAt: string | null;
  matchScore?: number;
  seasonMatch?: 'summer' | 'fall';
  fitReasons?: string[];
  description?: string;
  source: InternshipSource;
}

type ScoredInternshipSearchResult = InternshipSearchResult & { matchScore: number };

export interface SearchProfile {
  university?: string | null;
  graduationYear?: number | null;
  jobKeywords?: string | null;
  resumeText?: string | null;
  major?: string | null;
  gpa?: number | null;
  skills?: string | null;
  targetRoles?: string | null;
  targetLocations?: string | null;
  sponsorshipRequired?: boolean | null;
}

export interface SearchOptions {
  query: string;
  location?: string | null;
  company?: string | null;
  season?: 'summer' | 'fall' | null;
  profile?: SearchProfile | null;
  sort?: 'relevance' | 'newest';
  limit?: number | null;
  includeNonUs?: boolean;
}

interface AdzunaJob {
  id: string;
  title: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  salary_min?: number;
  salary_max?: number;
  redirect_url: string;
  created?: string;
  description?: string;
}

interface GreenhouseJob {
  id: number | string;
  title: string;
  absolute_url?: string;
  updated_at?: string;
  location?: { name?: string };
  departments?: Array<{ name?: string }>;
  content?: string;
}

interface LeverJob {
  id?: string;
  text?: string;
  hostedUrl?: string;
  createdAt?: number;
  categories?: {
    team?: string;
    location?: string;
    commitment?: string;
  };
  descriptionPlain?: string;
}

interface AshbyJob {
  id?: string;
  title?: string;
  location?: string;
  department?: string;
  jobUrl?: string;
  publishedAt?: string;
  descriptionPlain?: string;
}

interface AmazonJob {
  id?: string;
  id_icims?: string;
  title?: string;
  company_name?: string;
  location?: string;
  normalized_location?: string;
  city?: string;
  state?: string;
  country_code?: string;
  description?: string;
  description_short?: string;
  basic_qualifications?: string;
  job_path?: string;
  url_next_step?: string;
  posted_date?: string;
  updated_time?: string;
  business_category?: string;
  job_category?: string;
}

interface WorkdayJob {
  title?: string;
  externalPath?: string;
  locationsText?: string;
  postedOn?: string;
  bulletFields?: string[];
  timeType?: string;
}

interface WorkdayJobPostingInfo {
  title?: string;
  jobDescription?: string;
  location?: string;
  additionalLocations?: string[];
  startDate?: string;
  timeType?: string;
  jobReqId?: string;
}

interface EightfoldJob {
  id?: string | number;
  displayJobId?: string;
  name?: string;
  title?: string;
  locations?: string[];
  standardizedLocations?: string[];
  postedTs?: number;
  creationTs?: number;
  department?: string;
  positionUrl?: string;
  canonicalPositionUrl?: string;
  jobDescription?: string;
  workLocationOption?: string;
}

interface SerpApiJob {
  title?: string;
  company_name?: string;
  location?: string;
  via?: string;
  share_link?: string;
  related_links?: Array<{ link?: string; text?: string }>;
  detected_extensions?: {
    posted_at?: string;
    salary?: string;
  };
  description?: string;
  job_id?: string;
}

interface JSearchApplyOption {
  publisher?: string;
  apply_link?: string;
  is_direct?: boolean;
}

interface JSearchJob {
  job_id?: string;
  job_title?: string;
  employer_name?: string;
  employer_website?: string;
  job_publisher?: string;
  job_employment_type?: string;
  job_employment_types?: string[];
  job_apply_link?: string;
  apply_options?: JSearchApplyOption[];
  job_description?: string;
  job_is_remote?: boolean | null;
  job_posted_at?: string;
  job_posted_at_timestamp?: number;
  job_posted_at_datetime_utc?: string;
  job_location?: string;
  job_city?: string;
  job_state?: string;
  job_country?: string;
  job_min_salary?: number | null;
  job_max_salary?: number | null;
  work_arrangement?: string | null;
}

interface BrightDataJob {
  title?: string;
  job_title?: string;
  company?: string;
  company_name?: string;
  employer_name?: string;
  location?: string;
  job_location?: string;
  link?: string;
  url?: string;
  apply_link?: string;
  job_apply_link?: string;
  share_link?: string;
  apply_options?: Array<{ link?: string; apply_link?: string; title?: string; publisher?: string }>;
  description?: string;
  snippet?: string;
  date?: string;
  posted_at?: string;
  detected_extensions?: {
    posted_at?: string;
    salary?: string;
  };
  salary?: string;
  job_id?: string;
}

interface BrightDataSerpResponse {
  jobs?: BrightDataJob[];
  jobs_results?: BrightDataJob[];
  organic?: BrightDataJob[];
  organic_results?: BrightDataJob[];
}

interface SerpOrganicResult {
  title?: string;
  link?: string;
  snippet?: string;
  date?: string;
  source?: string;
  displayed_link?: string;
}

interface SocialOrganicResult {
  title?: string;
  link?: string;
  url?: string;
  snippet?: string;
  description?: string;
  date?: string;
  source?: string;
  displayed_link?: string;
}

interface TheirStackJob {
  id?: number | string;
  job_title?: string;
  company?: string;
  location?: string;
  long_location?: string;
  short_location?: string;
  locations?: Array<{ display_name?: string }>;
  description?: string;
  final_url?: string;
  url?: string;
  source_url?: string;
  date_posted?: string;
  min_annual_salary_usd?: number | null;
  max_annual_salary_usd?: number | null;
  remote?: boolean;
  hybrid?: boolean;
}

interface SmartRecruitersPosting {
  id?: string;
  uuid?: string;
  name?: string;
  releasedDate?: string;
  ref?: string;
  company?: { name?: string; identifier?: string };
  location?: {
    city?: string;
    region?: string;
    country?: string;
    remote?: boolean;
  };
  department?: { label?: string };
  function?: { label?: string };
  typeOfEmployment?: { label?: string };
  experienceLevel?: { label?: string };
}

interface SmartRecruitersPostingDetails extends SmartRecruitersPosting {
  applyUrl?: string;
  jobAd?: {
    sections?: Record<string, { title?: string; text?: string }>;
  };
}

interface ProfileSignal {
  term: string;
  label: string;
  kind: 'role' | 'skill' | 'major' | 'keyword';
  weight: number;
}

const SOURCE_TIMEOUT_MS = 6500;
const DAILY_REVALIDATE_SECONDS = 24 * 60 * 60;
const COMPANY_SITE_CRAWL_LIMIT = 24;
const COMPANY_SITE_SELECTED_LIMIT = 18;
const COMPANY_SITE_ROLE_DISCOVERY_LIMIT = 14;
const COMPANY_SITE_ROLE_DISCOVERY_SEED_LIMIT = 4;
const MAX_GENERAL_QUERY_VARIANTS = 8;
const FOCUSED_PROVIDER_QUERY_LIMIT = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_POSTING_MAX_AGE_DAYS = 180;

const NON_INTERNSHIP_TERMS = [
  'senior',
  'staff',
  'principal',
  'manager',
  'director',
  'lead ',
  'head of',
  'vp ',
  'vice president',
  'architect',
];

const HARD_NON_INTERNSHIP_TERMS = [
  'senior',
  'staff',
  'principal',
  'director',
  'head of',
  'vp ',
  'vice president',
  'architect',
];

const FULL_TIME_EXCLUSION_TERMS = [
  'full time',
  'full-time',
  'regular full time',
  'experienced',
  'experienced professional',
  'professional',
  'new grad',
  'new graduate',
  'graduate program',
  'graduate scheme',
  'university graduate',
  'rotational program',
  'leadership development program',
  'early career full time',
  'entry level',
];

const US_COUNTRY_ALIASES = [
  'united states',
  'united states of america',
  'usa',
  'us',
  'u s',
  'u s a',
];

const NON_US_COUNTRY_MARKERS = [
  'argentina',
  'australia',
  'austria',
  'belgium',
  'brazil',
  'canada',
  'chile',
  'china',
  'colombia',
  'costa rica',
  'czech republic',
  'denmark',
  'finland',
  'france',
  'germany',
  'hong kong',
  'hungary',
  'india',
  'indonesia',
  'ireland',
  'israel',
  'italy',
  'japan',
  'malaysia',
  'mexico',
  'netherlands',
  'new zealand',
  'norway',
  'philippines',
  'poland',
  'portugal',
  'romania',
  'singapore',
  'south africa',
  'south korea',
  'spain',
  'sweden',
  'switzerland',
  'taiwan',
  'thailand',
  'turkey',
  'united arab emirates',
  'united kingdom',
  'vietnam',
];

const NON_US_COUNTRY_CODES = new Set([
  'ae',
  'ar',
  'at',
  'au',
  'be',
  'br',
  'ca',
  'ch',
  'cl',
  'cn',
  'co',
  'cr',
  'cz',
  'de',
  'dk',
  'es',
  'fi',
  'fr',
  'gb',
  'hk',
  'hu',
  'id',
  'ie',
  'il',
  'in',
  'it',
  'jp',
  'kr',
  'mx',
  'my',
  'nl',
  'no',
  'nz',
  'ph',
  'pl',
  'pt',
  'ro',
  'se',
  'sg',
  'th',
  'tr',
  'tw',
  'uk',
  'vn',
  'za',
]);

const US_STATE_ALIASES: Record<string, string[]> = {
  alabama: ['alabama', 'al'],
  alaska: ['alaska', 'ak'],
  arizona: ['arizona', 'az'],
  arkansas: ['arkansas', 'ar'],
  california: ['california', 'ca'],
  colorado: ['colorado', 'co'],
  connecticut: ['connecticut', 'ct'],
  delaware: ['delaware', 'de'],
  florida: ['florida', 'fl'],
  georgia: ['georgia', 'ga'],
  hawaii: ['hawaii', 'hi'],
  idaho: ['idaho', 'id'],
  illinois: ['illinois', 'il'],
  indiana: ['indiana', 'in'],
  iowa: ['iowa', 'ia'],
  kansas: ['kansas', 'ks'],
  kentucky: ['kentucky', 'ky'],
  louisiana: ['louisiana', 'la'],
  maine: ['maine', 'me'],
  maryland: ['maryland', 'md'],
  massachusetts: ['massachusetts', 'ma'],
  michigan: ['michigan', 'mi'],
  minnesota: ['minnesota', 'mn'],
  mississippi: ['mississippi', 'ms'],
  missouri: ['missouri', 'mo'],
  montana: ['montana', 'mt'],
  nebraska: ['nebraska', 'ne'],
  nevada: ['nevada', 'nv'],
  'new hampshire': ['new hampshire', 'nh'],
  'new jersey': ['new jersey', 'nj'],
  'new mexico': ['new mexico', 'nm'],
  'new york': ['new york', 'ny'],
  'north carolina': ['north carolina', 'nc'],
  'north dakota': ['north dakota', 'nd'],
  ohio: ['ohio', 'oh'],
  oklahoma: ['oklahoma', 'ok'],
  oregon: ['oregon', 'or'],
  pennsylvania: ['pennsylvania', 'pa'],
  'rhode island': ['rhode island', 'ri'],
  'south carolina': ['south carolina', 'sc'],
  'south dakota': ['south dakota', 'sd'],
  tennessee: ['tennessee', 'tn'],
  texas: ['texas', 'tx'],
  utah: ['utah', 'ut'],
  vermont: ['vermont', 'vt'],
  virginia: ['virginia', 'va'],
  washington: ['washington', 'wa'],
  'west virginia': ['west virginia', 'wv'],
  wisconsin: ['wisconsin', 'wi'],
  wyoming: ['wyoming', 'wy'],
  'district of columbia': ['district of columbia', 'washington dc', 'washington d c', 'dc', 'd c'],
};

const US_CITY_LOCATION_FILTERS = [
  'atlanta',
  'austin',
  'bellevue',
  'boca raton',
  'boston',
  'charlotte',
  'chicago',
  'cupertino',
  'dallas',
  'denver',
  'detroit',
  'durham',
  'fort lauderdale',
  'houston',
  'indianapolis',
  'jersey city',
  'los angeles',
  'miami',
  'minneapolis',
  'mountain view',
  'nashville',
  'new york',
  'orlando',
  'palo alto',
  'philadelphia',
  'phoenix',
  'pittsburgh',
  'portland',
  'raleigh',
  'redmond',
  'salt lake city',
  'san diego',
  'san francisco',
  'san jose',
  'seattle',
  'st louis',
  'tampa',
  'washington dc',
  'washington d c',
];

const US_STATE_CODE_ALIASES = new Set(
  Object.values(US_STATE_ALIASES)
    .flat()
    .map((alias) => normalizeLocationText(alias))
    .filter((alias) => alias.length === 2),
);

const BOARD_SEARCH_SITES = [
  'boards.greenhouse.io',
  'jobs.lever.co',
  'jobs.ashbyhq.com',
  'jobs.smartrecruiters.com',
  'myworkdayjobs.com',
  'eightfold.ai',
  'amazon.jobs',
  'apply.careers.microsoft.com',
  'careers.google.com',
  'jobs.apple.com',
  'metacareers.com',
];

const SOCIAL_WEB_SEARCH_SITES = [
  'linkedin.com/jobs/view',
  'linkedin.com/posts',
  'linkedin.com/feed/update',
  'x.com',
  'twitter.com',
  'reddit.com/r/csMajors/comments',
  'reddit.com/r/internships/comments',
  'reddit.com/r/cscareerquestions/comments',
  'joinhandshake.com/stu/jobs',
  'simplify.jobs/p',
  'wellfound.com/jobs',
];

const TEMPORARILY_DISABLED_RESULT_HOSTS = ['linkedin.com', 'indeed.com'];
const THIRD_PARTY_BOARD_HOSTS = ['glassdoor.com', 'joinhandshake.com'];
const COMPANY_CAREER_HOSTS = [
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'smartrecruiters.com',
  'myworkdayjobs.com',
  'eightfold.ai',
  'amazon.jobs',
  'careers.microsoft.com',
  'apply.careers.microsoft.com',
  'careers.google.com',
  'jobs.apple.com',
  'metacareers.com',
];

const EARLY_CAREER_PATHS = [
  'internships',
  'internship',
  'students',
  'student-programs',
  'student-opportunities',
  'university',
  'university-programs',
  'university-recruiting',
  'campus',
  'campus-recruiting',
  'early-career',
  'early-careers',
  'graduates',
  'college',
];

const SOURCE_QUALITY: Record<InternshipSource, number> = {
  Adzuna: 2,
  Greenhouse: 17,
  Lever: 17,
  Ashby: 17,
  SmartRecruiters: 17,
  'Company Site': 19,
  'Google Jobs': 5,
  JSearch: 6,
  'Bright Data': 7,
  TheirStack: 18,
  'Social Web': 1,
  'Web Search': -4,
};

const THEIRSTACK_RESULT_LIMIT = 10;
const THEIRSTACK_BOOST_RESULT_TARGET = 12;
const ROLE_DISCOVERY_COMPANY_NAMES = [
  'Google',
  'Microsoft',
  'Amazon',
  'Apple',
  'Meta',
  'Adobe',
  'Salesforce',
  'ServiceNow',
  'Atlassian',
  'HubSpot',
  'Intuit',
  'Databricks',
  'Stripe',
  'Capital One',
  'Robinhood',
  'Ramp',
];
const POSTING_ID_QUERY_PARAMS = new Set([
  'gh_jid',
  'jid',
  'job',
  'jobid',
  'job_id',
  'position',
  'posting',
  'req',
  'reqid',
  'requisition',
  'requisitionid',
]);

const PROFILE_STOP_TERMS = new Set([
  'ability',
  'academic',
  'activities',
  'and',
  'assistant',
  'based',
  'business',
  'campus',
  'club',
  'college',
  'communication',
  'course',
  'courses',
  'education',
  'experience',
  'for',
  'from',
  'gpa',
  'high',
  'intern',
  'internship',
  'leadership',
  'member',
  'project',
  'projects',
  'relevant',
  'resume',
  'school',
  'skills',
  'student',
  'team',
  'university',
  'using',
  'with',
  'work',
]);

const RESUME_SIGNAL_CATALOG: Array<{
  label: string;
  kind: ProfileSignal['kind'];
  weight: number;
  terms: string[];
}> = [
  {
    label: 'Software Engineering',
    kind: 'role',
    weight: 5,
    terms: [
      'software engineer',
      'software engineering',
      'developer',
      'full stack',
      'frontend',
      'backend',
      'data structures',
      'algorithms',
    ],
  },
  {
    label: 'Data Analytics',
    kind: 'role',
    weight: 5,
    terms: [
      'data analytics',
      'data analyst',
      'business intelligence',
      'bi analyst',
      'bi',
      'analytics engineer',
      'reporting analyst',
      'dashboard',
      'tableau',
      'power bi',
      'sql',
    ],
  },
  {
    label: 'Data Science',
    kind: 'role',
    weight: 5,
    terms: ['data science', 'data scientist', 'data analyst', 'analytics', 'statistical modeling'],
  },
  {
    label: 'Machine Learning',
    kind: 'role',
    weight: 5,
    terms: [
      'machine learning',
      'deep learning',
      'artificial intelligence',
      'neural network',
      'nlp',
      'computer vision',
    ],
  },
  {
    label: 'Product Management',
    kind: 'role',
    weight: 5,
    terms: [
      'product management',
      'product manager',
      'product roadmap',
      'user research',
      'go to market',
    ],
  },
  {
    label: 'Finance',
    kind: 'role',
    weight: 5,
    terms: [
      'financial analyst',
      'finance',
      'investment banking',
      'valuation',
      'portfolio',
      'accounting',
    ],
  },
  {
    label: 'Consulting',
    kind: 'role',
    weight: 5,
    terms: ['consulting', 'consultant', 'strategy', 'case competition', 'business analyst'],
  },
  {
    label: 'Marketing',
    kind: 'role',
    weight: 4,
    terms: ['marketing', 'growth', 'social media', 'brand', 'content strategy'],
  },
  {
    label: 'Design',
    kind: 'role',
    weight: 4,
    terms: ['product design', 'ux', 'ui', 'user experience', 'figma'],
  },
  {
    label: 'Cybersecurity',
    kind: 'role',
    weight: 5,
    terms: ['cybersecurity', 'cyber security', 'security analyst', 'information security'],
  },
  {
    label: 'Mechanical Engineering',
    kind: 'role',
    weight: 5,
    terms: ['mechanical engineering', 'solidworks', 'manufacturing', 'cad'],
  },
  {
    label: 'Electrical Engineering',
    kind: 'role',
    weight: 5,
    terms: ['electrical engineering', 'circuit', 'embedded systems', 'semiconductor'],
  },
  {
    label: 'Operations',
    kind: 'role',
    weight: 4,
    terms: ['operations', 'supply chain', 'logistics', 'process improvement'],
  },
  { label: 'Python', kind: 'skill', weight: 4, terms: ['python'] },
  { label: 'Java', kind: 'skill', weight: 4, terms: ['java'] },
  { label: 'JavaScript', kind: 'skill', weight: 4, terms: ['javascript', 'node.js', 'node js'] },
  { label: 'TypeScript', kind: 'skill', weight: 4, terms: ['typescript'] },
  { label: 'React', kind: 'skill', weight: 4, terms: ['react', 'next.js', 'nextjs'] },
  { label: 'SQL', kind: 'skill', weight: 4, terms: ['sql', 'postgresql', 'mysql'] },
  { label: 'C++', kind: 'skill', weight: 4, terms: ['c++', 'cpp'] },
  { label: 'C#', kind: 'skill', weight: 4, terms: ['c#', 'c sharp'] },
  { label: 'R', kind: 'skill', weight: 3, terms: ['r studio', 'rstudio', ' r '] },
  { label: 'Excel', kind: 'skill', weight: 3, terms: ['excel', 'vlookup', 'pivot table'] },
  { label: 'Tableau', kind: 'skill', weight: 3, terms: ['tableau'] },
  { label: 'Power BI', kind: 'skill', weight: 3, terms: ['power bi'] },
  { label: 'AWS', kind: 'skill', weight: 3, terms: ['aws', 'amazon web services'] },
  { label: 'Azure', kind: 'skill', weight: 3, terms: ['azure'] },
  { label: 'Google Cloud', kind: 'skill', weight: 3, terms: ['google cloud', 'gcp'] },
  { label: 'Docker', kind: 'skill', weight: 3, terms: ['docker'] },
  { label: 'Git', kind: 'skill', weight: 3, terms: ['git', 'github'] },
  { label: 'TensorFlow', kind: 'skill', weight: 3, terms: ['tensorflow'] },
  { label: 'PyTorch', kind: 'skill', weight: 3, terms: ['pytorch'] },
  { label: 'Pandas', kind: 'skill', weight: 3, terms: ['pandas'] },
  { label: 'Figma', kind: 'skill', weight: 3, terms: ['figma'] },
  { label: 'MATLAB', kind: 'skill', weight: 3, terms: ['matlab'] },
  { label: 'SolidWorks', kind: 'skill', weight: 3, terms: ['solidworks'] },
  { label: 'AutoCAD', kind: 'skill', weight: 3, terms: ['autocad'] },
];

function withTimeout<T>(promise: Promise<T>, timeoutMs = SOURCE_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Search source timed out')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function fetchJson<T>(url: string, cacheDaily = true): Promise<T | null> {
  try {
    const res = await withTimeout(
      fetch(url, {
        signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
        ...(cacheDaily
          ? { next: { revalidate: DAILY_REVALIDATE_SECONDS } }
          : { cache: 'no-store' }),
        headers: {
          accept: 'application/json',
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
      }),
    );
    if (!res.ok) return null;
    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await withTimeout(
      fetch(url, {
        signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
        cache: 'no-store',
        headers: {
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'user-agent':
            'Mozilla/5.0 (compatible; InternAIJobSearch/1.0; +https://internai-vercel-ready.vercel.app)',
        },
      }),
    );
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml') &&
      !contentType.includes('text/xml') &&
      !contentType.includes('application/xml') &&
      !contentType.includes('text/plain')
    ) {
      return null;
    }
    return await res.text();
  } catch {
    return null;
  }
}

function stripHtml(input?: string | null): string | undefined {
  if (!input) return undefined;
  return input
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function decodeHtml(input: string): string {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeQuery(
  query: string,
  company?: string | null,
  season?: SearchOptions['season'],
): string {
  const cleaned = query.replace(/\b(internships?|interns?|co[\s-]?op)\b/gi, '').trim();
  const seasonTerm = season && !normalizeText(cleaned).includes(season) ? `${season} ` : '';
  const companyTerm = company?.trim();
  if (companyTerm) {
    return `${seasonTerm}${cleaned ? `${cleaned} ${companyTerm} internship` : `${companyTerm} internship`}`.trim();
  }
  return `${seasonTerm}${cleaned ? `${cleaned} internship` : 'internship'}`.trim();
}

function normalizeText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function includesNormalizedTerm(haystack: string, term: string): boolean {
  const normalizedTerm = normalizeText(term);
  if (!normalizedTerm) return false;
  if (normalizedTerm.length <= 2 || /^[a-z][+#]?$/.test(normalizedTerm)) {
    return new RegExp(`(?:^|\\s)${escapeRegex(normalizedTerm)}(?:\\s|$)`).test(haystack);
  }
  return haystack.includes(normalizedTerm);
}

function normalizeLocationText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function locationTokens(text: string): Set<string> {
  return new Set(normalizeLocationText(text).split(/\s+/).filter(Boolean));
}

function orderedLocationTokens(text: string): string[] {
  return normalizeLocationText(text).split(/\s+/).filter(Boolean);
}

function containsTokenSequence(tokens: string[], sequence: string[]): boolean {
  if (sequence.length === 0) return false;
  if (sequence.length > tokens.length) return false;
  return tokens.some((_, index) =>
    sequence.every((token, sequenceIndex) => tokens[index + sequenceIndex] === token),
  );
}

function containsLocationAlias(normalizedValue: string, alias: string): boolean {
  const normalizedAlias = normalizeLocationText(alias);
  if (!normalizedAlias) return false;
  const aliasTokens = orderedLocationTokens(normalizedAlias);
  if (aliasTokens.length === 1 && normalizedAlias.length <= 2) {
    return locationTokens(normalizedValue).has(normalizedAlias);
  }
  return (
    normalizedValue === normalizedAlias ||
    containsTokenSequence(orderedLocationTokens(normalizedValue), aliasTokens)
  );
}

function isUsLocationFilter(filter: string): boolean {
  const normalizedFilter = normalizeLocationText(filter);
  return (
    normalizedFilter === 'america' ||
    US_COUNTRY_ALIASES.some((alias) => normalizeLocationText(alias) === normalizedFilter)
  );
}

function isKnownUsCityLocationFilter(filter: string): boolean {
  const normalizedFilter = normalizeLocationText(filter);
  return US_CITY_LOCATION_FILTERS.some((city) => normalizeLocationText(city) === normalizedFilter);
}

function isWorldwideLocationFilter(filter?: string | null): boolean {
  const normalizedFilter = normalizeLocationText(filter ?? '');
  return ['worldwide', 'global', 'anywhere', 'international', 'outside us', 'outside u s'].includes(
    normalizedFilter,
  );
}

function stateAliasesForFilter(filter: string): string[] {
  const normalizedFilter = normalizeLocationText(filter);
  for (const aliases of Object.values(US_STATE_ALIASES)) {
    if (aliases.some((alias) => normalizeLocationText(alias) === normalizedFilter)) {
      return aliases;
    }
  }
  return [];
}

function locationAliasesForFilter(filter: string): string[] {
  if (isUsLocationFilter(filter)) {
    return [
      ...US_COUNTRY_ALIASES,
      ...Object.values(US_STATE_ALIASES)
        .flat()
        .filter((alias) => normalizeLocationText(alias).length > 2),
      'remote',
      'remote us',
      'remote usa',
      'remote united states',
    ];
  }

  return [filter, ...stateAliasesForFilter(filter)];
}

function hasUsStateAbbreviation(location: string): boolean {
  const stateAbbreviations = [...US_STATE_CODE_ALIASES].filter((alias) => alias !== 'in');

  return stateAbbreviations.some((abbr) => {
    const pattern = new RegExp(`(?:^|,\\s*)${abbr}(?:\\s*,|$)`, 'i');
    return pattern.test(location);
  });
}

function locationPrefixCode(location: string): string | null {
  return (
    location
      .trim()
      .toLowerCase()
      .match(/^([a-z]{2})\s*[-,:]/)?.[1] ?? null
  );
}

function hasUsStateCodePrefix(location: string): boolean {
  const prefix = locationPrefixCode(location);
  return Boolean(prefix && US_STATE_CODE_ALIASES.has(prefix));
}

function hasAmbiguousLocationSignal(location: string): boolean {
  const normalizedLocation = normalizeLocationText(location);
  if (!normalizedLocation) return true;
  return [
    'remote',
    'hybrid',
    'multiple locations',
    'multiple offices',
    'various locations',
    'various offices',
    'see posting',
    'not specified',
    'location flexible',
    'flexible location',
    'anywhere',
    'global',
    'worldwide',
    'north america',
    'americas',
  ].some((term) => containsLocationAlias(normalizedLocation, term));
}

function hasUsLocationSignal(location: string): boolean {
  const normalizedLocation = normalizeLocationText(location);
  return (
    US_COUNTRY_ALIASES.some((alias) => containsLocationAlias(normalizedLocation, alias)) ||
    Object.values(US_STATE_ALIASES)
      .flat()
      .filter((alias) => normalizeLocationText(alias).length > 2)
      .some((alias) => containsLocationAlias(normalizedLocation, alias)) ||
    hasUsStateAbbreviation(location) ||
    hasUsStateCodePrefix(location)
  );
}

function hasExplicitNonUsLocationSignal(location: string): boolean {
  if (hasUsLocationSignal(location) || hasAmbiguousLocationSignal(location)) return false;
  const normalizedLocation = normalizeLocationText(location);
  const hasExplicitForeignCountry = NON_US_COUNTRY_MARKERS.some((country) =>
    containsLocationAlias(normalizedLocation, country),
  );
  const locationPrefix = locationPrefixCode(location);
  const hasExplicitForeignCountryCode = Boolean(
    locationPrefix &&
      NON_US_COUNTRY_CODES.has(locationPrefix) &&
      !US_STATE_CODE_ALIASES.has(locationPrefix),
  );
  return hasExplicitForeignCountry || hasExplicitForeignCountryCode;
}

function isExplicitNonUsLocationRequest(location?: string | null): boolean {
  if (!location?.trim()) return false;
  if (isWorldwideLocationFilter(location)) return true;
  if (normalizeLocationText(location) === 'remote') return false;
  if (isUsLocationFilter(location)) return false;
  if (stateAliasesForFilter(location).length > 0) return false;
  if (isKnownUsCityLocationFilter(location)) return false;
  if (hasUsLocationSignal(location)) return false;
  if (hasExplicitNonUsLocationSignal(location)) return true;

  return true;
}

function shouldApplyDefaultUsLocationPolicy(options: {
  location?: string | null;
  includeNonUs?: boolean;
}): boolean {
  if (options.includeNonUs) return false;
  return !isExplicitNonUsLocationRequest(options.location);
}

function effectiveProviderLocation(options: SearchOptions): string | null | undefined {
  if (isWorldwideLocationFilter(options.location)) return null;
  if (shouldApplyDefaultUsLocationPolicy(options)) {
    return options.location?.trim() || 'United States';
  }
  return options.location;
}

export function matchesSearchLocationPolicy(
  location: string,
  options: { location?: string | null; includeNonUs?: boolean },
  modality?: InternshipSearchResult['modality'],
): boolean {
  const requestedLocation = isWorldwideLocationFilter(options.location) ? null : options.location;
  if (!matchesLocationFilter(location, requestedLocation, modality)) return false;
  if (!shouldApplyDefaultUsLocationPolicy(options)) return true;
  return matchesLocationFilter(location, 'United States', modality);
}

export function matchesLocationFilter(
  location: string,
  filter?: string | null,
  modality?: InternshipSearchResult['modality'],
): boolean {
  if (!filter?.trim()) return true;
  const normalizedFilter = normalizeLocationText(filter);
  if (!normalizedFilter) return true;

  const normalizedLocation = normalizeLocationText(location);
  if (normalizedFilter === 'remote') {
    return modality === 'remote' || containsLocationAlias(normalizedLocation, 'remote');
  }
  if (isUsLocationFilter(filter)) {
    if (hasUsLocationSignal(location)) return true;
    if (hasExplicitNonUsLocationSignal(location)) return false;
    return true;
  }

  return locationAliasesForFilter(filter).some((alias) =>
    containsLocationAlias(normalizedLocation, alias),
  );
}

function providerLocationFilter(location?: string | null): string | null {
  if (!location?.trim()) return null;
  if (isUsLocationFilter(location) || normalizeLocationText(location) === 'remote') return null;

  const stateAliases = stateAliasesForFilter(location);
  const stateName = Object.entries(US_STATE_ALIASES).find(([, aliases]) =>
    aliases.some((alias) => stateAliases.includes(alias)),
  )?.[0];
  return stateName ?? location.trim();
}

type RoleIntentDefinition = {
  key: string;
  triggers: string[];
  matchTerms: string[];
  providerQueries: string[];
};

const ROLE_INTENT_DEFINITIONS: RoleIntentDefinition[] = [
  {
    key: 'data analytics',
    triggers: [
      'bi',
      'data analytics',
      'data analyst',
      'analytics',
      'business analytics',
      'business intelligence',
      'bi analyst',
      'reporting analyst',
      'analytics engineer',
    ],
    matchTerms: [
      'data analytics',
      'data and analytics',
      'data analyst',
      'analytics analyst',
      'analytics intern',
      'business analytics',
      'business intelligence',
      'business intelligence analyst',
      'bi analyst',
      'reporting analyst',
      'insights analyst',
      'analytics engineer',
    ],
    providerQueries: [
      'data analytics internship',
      'data and analytics internship',
      'data analyst internship',
      'business analytics internship',
      'business intelligence internship',
      'analytics internship',
      'reporting analyst internship',
    ],
  },
  {
    key: 'data science',
    triggers: ['data science', 'data scientist', 'statistics', 'statistical modeling'],
    matchTerms: [
      'data science',
      'data scientist',
      'machine learning',
      'statistical modeling',
      'statistics',
      'research scientist',
    ],
    providerQueries: [
      'data science internship',
      'data scientist internship',
      'machine learning data science internship',
      'statistics internship',
    ],
  },
  {
    key: 'software engineering',
    triggers: [
      'software engineering',
      'software engineer',
      'software',
      'swe',
      'sde',
      'developer',
      'frontend',
      'backend',
      'full stack',
    ],
    matchTerms: [
      'software engineering',
      'software engineer',
      'software developer',
      'software development',
      'swe',
      'sde',
      'developer',
      'frontend',
      'front end',
      'backend',
      'back end',
      'full stack',
      'web engineer',
    ],
    providerQueries: [
      'software engineering internship',
      'software engineer internship',
      'software development engineer internship',
      'sde internship',
      'frontend internship',
      'backend internship',
    ],
  },
  {
    key: 'machine learning',
    triggers: ['machine learning', 'artificial intelligence', 'ai', 'ml', 'deep learning'],
    matchTerms: [
      'machine learning',
      'artificial intelligence',
      'ai intern',
      'ml intern',
      'deep learning',
      'computer vision',
      'nlp',
      'applied scientist',
      'research scientist',
    ],
    providerQueries: [
      'machine learning internship',
      'artificial intelligence internship',
      'ai internship',
      'ml internship',
      'applied scientist internship',
    ],
  },
  {
    key: 'product management',
    triggers: [
      'product management',
      'product manager',
      'associate product manager',
      'product mgmt',
      'product managemt',
      'product mangement',
      'pm',
      'apm',
    ],
    matchTerms: [
      'product management',
      'product manager',
      'associate product manager',
      'technical product manager',
      'product owner',
      'product strategy',
      'product operations',
      'product analyst',
      'apm',
    ],
    providerQueries: [
      'product management internship',
      'product manager internship',
      'associate product manager internship',
      'apm internship',
      'product analyst internship',
      'product strategy internship',
      'product operations internship',
    ],
  },
  {
    key: 'finance',
    triggers: ['finance', 'financial analyst', 'investment banking', 'accounting', 'wealth'],
    matchTerms: [
      'finance',
      'financial analyst',
      'investment banking',
      'summer analyst',
      'accounting',
      'audit',
      'tax',
      'wealth management',
      'asset management',
    ],
    providerQueries: [
      'finance internship',
      'financial analyst internship',
      'summer analyst internship',
      'investment banking summer analyst',
      'accounting internship',
    ],
  },
  {
    key: 'business analyst',
    triggers: ['business analyst', 'business analytics', 'strategy analyst'],
    matchTerms: [
      'business analyst',
      'business analytics',
      'strategy analyst',
      'operations analyst',
      'program analyst',
    ],
    providerQueries: [
      'business analyst internship',
      'business analytics internship',
      'strategy analyst internship',
      'operations analyst internship',
    ],
  },
  {
    key: 'consulting',
    triggers: ['consulting', 'consultant', 'strategy consulting'],
    matchTerms: ['consulting', 'consultant', 'strategy consultant', 'business analyst'],
    providerQueries: ['consulting internship', 'strategy consulting internship'],
  },
  {
    key: 'marketing',
    triggers: ['marketing', 'growth', 'brand', 'communications'],
    matchTerms: ['marketing', 'growth', 'brand', 'communications', 'social media'],
    providerQueries: ['marketing internship', 'growth marketing internship', 'brand internship'],
  },
  {
    key: 'product design',
    triggers: ['product design', 'ux', 'ui', 'user experience'],
    matchTerms: ['product design', 'product designer', 'ux', 'ui', 'user experience'],
    providerQueries: ['product design internship', 'ux internship', 'ui internship'],
  },
  {
    key: 'cybersecurity',
    triggers: ['cybersecurity', 'cyber security', 'security analyst', 'information security'],
    matchTerms: ['cybersecurity', 'cyber security', 'security analyst', 'information security'],
    providerQueries: ['cybersecurity internship', 'security analyst internship'],
  },
  {
    key: 'mechanical engineering',
    triggers: ['mechanical engineering', 'mechanical', 'manufacturing engineering'],
    matchTerms: ['mechanical engineering', 'mechanical engineer', 'manufacturing engineering'],
    providerQueries: ['mechanical engineering internship', 'manufacturing engineering internship'],
  },
  {
    key: 'electrical engineering',
    triggers: ['electrical engineering', 'electrical', 'embedded systems', 'hardware'],
    matchTerms: ['electrical engineering', 'electrical engineer', 'embedded systems', 'hardware'],
    providerQueries: ['electrical engineering internship', 'hardware engineering internship'],
  },
  {
    key: 'biomedical engineering',
    triggers: ['biomedical engineering', 'biomedical', 'medical device'],
    matchTerms: ['biomedical engineering', 'biomedical engineer', 'medical device'],
    providerQueries: ['biomedical engineering internship', 'medical device internship'],
  },
  {
    key: 'research',
    triggers: ['research', 'researcher', 'research assistant'],
    matchTerms: ['research', 'researcher', 'research assistant', 'student researcher'],
    providerQueries: ['research internship', 'student researcher internship'],
  },
  {
    key: 'operations',
    triggers: ['operations', 'supply chain', 'logistics', 'program management'],
    matchTerms: ['operations', 'supply chain', 'logistics', 'program management'],
    providerQueries: ['operations internship', 'supply chain internship', 'logistics internship'],
  },
  {
    key: 'engineering',
    triggers: ['engineering', 'engineer'],
    matchTerms: ['engineering', 'engineer'],
    providerQueries: ['engineering internship'],
  },
];

const NON_ROLE_QUERY_TERMS = new Set([
  'intern',
  'interns',
  'internship',
  'internships',
  'student',
  'students',
  'university',
  'campus',
  'early',
  'career',
  'careers',
  'job',
  'jobs',
  'summer',
  'fall',
  'spring',
  'winter',
  'remote',
  'hybrid',
  'onsite',
  'site',
  'on',
  'in',
  'near',
  'the',
  'and',
  'with',
  'for',
  'new',
  'york',
  'san',
  'francisco',
  'los',
  'angeles',
  'united',
  'states',
  'usa',
  'us',
  'month',
]);

const TOO_BROAD_ROLE_MATCH_TERMS = new Set(['data', 'business', 'management']);

function roleIntentForQuery(query: string): RoleIntentDefinition | null {
  const normalized = normalizeText(query).replace(/[-‐‑–—]+/g, ' ');
  if (!normalized || isGenericInternshipQuery(query)) return null;
  const intents = ROLE_INTENT_DEFINITIONS.filter((intent) =>
      intent.triggers.some((trigger) => {
        const phrase = escapeRegex(normalizeText(trigger)).replace(/ /g, '\\s+');
        // Match complete words, retaining ordinary plurals without matching
        // abbreviations inside unrelated words (e.g. SWE inside Sweden).
        const plural = trigger.length > 3 ? 's?' : '';
        return new RegExp(`(?:^|\\s)${phrase}${plural}(?=\\s|$)`).test(normalized);
      }),
  );
  if (intents.length === 0) return null;
  return {
    key: intents.map((intent) => intent.key).join(' / '),
    triggers: uniqueNormalized(intents.flatMap((intent) => intent.triggers)),
    matchTerms: uniqueNormalized(intents.flatMap((intent) => intent.matchTerms)),
    // Provider limits are small: visit every field before adding synonyms.
    providerQueries: uniqueNormalized(
      Array.from({ length: Math.max(...intents.map((intent) => intent.providerQueries.length)) },
        (_, index) => intents.flatMap((intent) => intent.providerQueries[index] ?? []),
      ).flat(),
    ),
  };
}

function isUsableFallbackRoleTerm(term: string): boolean {
  const normalized = normalizeText(term);
  return (
    normalized.length > 2 &&
    !/^\d+$/.test(normalized) &&
    !/^20\d{2}$/.test(normalized) &&
    !NON_ROLE_QUERY_TERMS.has(normalized) &&
    !TOO_BROAD_ROLE_MATCH_TERMS.has(normalized)
  );
}

export function roleMatchTermsFor(query: string): string[] {
  const intent = roleIntentForQuery(query);
  if (intent) return intent.matchTerms;
  return uniqueNormalized(termsFor(query).filter(isUsableFallbackRoleTerm));
}

function isFocusedRoleSearch(query: string): boolean {
  return roleMatchTermsFor(query).length > 0;
}

function roleAliases(term: string): string[] {
  const aliases: Record<string, string[]> = {
    swe: ['software engineer', 'software engineering', 'developer', 'programmer'],
    sde: ['software development engineer', 'software engineer', 'software engineering'],
    software: ['software engineer', 'software engineering', 'developer', 'programmer'],
    frontend: ['front end', 'front-end', 'react', 'web'],
    backend: ['back end', 'back-end', 'server', 'api'],
    fullstack: ['full stack', 'full-stack'],
    ml: ['machine learning', 'ai', 'artificial intelligence'],
    ai: ['machine learning', 'artificial intelligence', 'ml'],
    data: ['data science', 'data analytics', 'data analyst', 'analytics', 'business intelligence'],
    analytics: [
      'data analytics',
      'data and analytics',
      'data analyst',
      'business analytics',
      'business intelligence',
      'analytics engineer',
    ],
    bi: ['business intelligence', 'data analytics', 'data analyst'],
    product: ['product manager', 'product management', 'pm'],
    pm: ['product manager', 'product management', 'associate product manager'],
    apm: ['associate product manager', 'product management'],
    marketing: ['growth', 'social media', 'brand', 'communications'],
    finance: ['financial analyst', 'investment', 'accounting'],
    design: ['product design', 'ux', 'ui'],
    business: ['business analyst', 'strategy', 'operations'],
    consulting: ['consultant', 'strategy', 'business analyst'],
    operations: ['supply chain', 'logistics', 'program management'],
    accounting: ['audit', 'tax', 'finance'],
    cybersecurity: ['security', 'information security', 'cyber security'],
    mechanical: ['mechanical engineering', 'manufacturing', 'hardware'],
    electrical: ['electrical engineering', 'hardware', 'semiconductor'],
    biomedical: ['biomedical engineering', 'medical device', 'research'],
    healthcare: ['health', 'clinical', 'life sciences'],
    sales: ['business development', 'account executive', 'customer success'],
  };
  return aliases[term] ?? [];
}

function termsFor(query: string): string[] {
  const baseTerms = normalizeText(query)
    .split(/\s+/)
    .filter(
      (term) =>
        term.length > 2 &&
        !['the', 'and', 'for', 'with', 'intern', 'internship', 'remote', 'hybrid'].includes(term),
    );
  return [...new Set(baseTerms.flatMap((term) => [term, ...roleAliases(term)]))];
}

function isGenericInternshipQuery(query: string): boolean {
  const normalized = normalizeText(query);
  return (
    !normalized ||
    /^(intern|internship|internships|summer intern|summer internship|fall intern|fall internship)$/.test(
      normalized,
    )
  );
}

export function shouldUseTheirStackBoost(
  query: string,
  company?: string | null,
  preliminaryResultCount = 0,
): boolean {
  if (company?.trim()) return true;
  if (isGenericInternshipQuery(query)) return false;
  if (!isFocusedRoleSearch(query)) return false;
  return preliminaryResultCount < THEIRSTACK_BOOST_RESULT_TARGET;
}

function queryWithSeason(query: string, season?: SearchOptions['season']): string {
  if (!season) return query;
  const normalized = normalizeText(query);
  return normalized.includes(season) ? query : `${season} ${query}`.trim();
}

function uniqueNormalized(values: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    const cleaned = value.replace(/\s+/g, ' ').trim();
    const key = normalizeText(cleaned);
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    output.push(cleaned);
  }
  return output;
}

export function generalQueryVariants(query: string, season?: SearchOptions['season']): string[] {
  const base = query.trim() || 'internship';
  const seasonal = season ? queryWithSeason(base, season) : '';
  const hasSpecificIntent = isFocusedRoleSearch(base);
  const rolePriority = rolePriorityQueryVariants(base, season);
  return uniqueNormalized([
    ...rolePriority,
    seasonal,
    normalizeQuery(base, null, season),
    base,
    normalizeQuery(base),
    ...queryVariants(base),
    ...(hasSpecificIntent ? ['internship'] : []),
    ...(season && !hasSpecificIntent ? [`${season} internship`, `${season} intern`] : []),
  ]).slice(0, MAX_GENERAL_QUERY_VARIANTS);
}

function seasonTerms(season?: SearchOptions['season']): string[] {
  if (season === 'summer') {
    return [
      'summer',
      'summer internship',
      'summer intern',
      'may',
      'june',
      'jun',
      'july',
      'jul',
      'august',
      'aug',
    ];
  }
  if (season === 'fall') {
    return [
      'fall',
      'fall internship',
      'fall intern',
      'autumn',
      'september',
      'sept',
      'sep',
      'october',
      'oct',
      'november',
      'nov',
      'december',
      'dec',
    ];
  }
  return [];
}

function hasSeasonSignal(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  season?: SearchOptions['season'],
): boolean {
  if (!season) return false;
  const haystack = normalizeText(`${result.title} ${result.description ?? ''} ${result.applyUrl}`);
  return seasonTerms(season).some((term) => haystack.includes(normalizeText(term)));
}

function seasonSignalForResult(
  result: Omit<InternshipSearchResult, 'matchScore' | 'seasonMatch'>,
): 'summer' | 'fall' | undefined {
  if (hasSeasonSignal(result, 'summer')) return 'summer';
  if (hasSeasonSignal(result, 'fall')) return 'fall';
  return undefined;
}

function containsAny(text: string, terms: string[]): boolean {
  return terms.some((term) => text.includes(term));
}

function isPastSeasonCycle(season: string, year: number, now = Date.now()): boolean {
  const current = new Date(now);
  const currentYear = current.getUTCFullYear();
  if (year < currentYear) return true;
  if (year > currentYear) return false;

  const month = current.getUTCMonth() + 1;
  if (season === 'winter') return month >= 4;
  if (season === 'spring') return month >= 6;
  if (season === 'summer') return month >= 7;
  if (season === 'fall') return month >= 12;
  return false;
}

export function isStaleInternshipResult(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  now = Date.now(),
): boolean {
  const text = normalizeText(`${result.title} ${result.applyUrl}`);
  const currentYear = new Date(now).getUTCFullYear();

  for (const match of text.matchAll(
    /\b(?:(summer|fall|spring|winter)\s+(20\d{2})|(20\d{2})\s+(summer|fall|spring|winter))\b/g,
  )) {
    const season = match[1] ?? match[4];
    const year = Number(match[2] ?? match[3]);
    if (season && Number.isFinite(year) && isPastSeasonCycle(season, year, now)) return true;
  }

  for (const match of text.matchAll(/\b(20\d{2})\b/g)) {
    const year = Number(match[1]);
    if (Number.isFinite(year) && year < currentYear) return true;
  }

  const postedAt = postingDateTimestamp(result.postedAt);
  return postedAt > 0 && now - postedAt > STALE_POSTING_MAX_AGE_DAYS * DAY_MS;
}

function splitProfileList(value?: string | null): string[] {
  if (!value) return [];
  return value
    .split(/[,;\n|]+/g)
    .map((item) => item.trim())
    .filter((item) => item.length > 1);
}

function addProfileSignal(
  signals: Map<string, ProfileSignal>,
  term: string,
  label: string,
  kind: ProfileSignal['kind'],
  weight: number,
) {
  const normalizedTerm = normalizeText(term);
  if (!normalizedTerm || PROFILE_STOP_TERMS.has(normalizedTerm)) return;
  if (normalizedTerm.length <= 2 && !['ai', 'ml', 'ux', 'ui', 'r'].includes(normalizedTerm)) return;

  const current = signals.get(normalizedTerm);
  if (!current || weight > current.weight) {
    signals.set(normalizedTerm, { term: normalizedTerm, label, kind, weight });
  }
}

function profileSignalsFor(profile?: SearchProfile | null): ProfileSignal[] {
  if (!profile) return [];

  const signals = new Map<string, ProfileSignal>();

  for (const role of splitProfileList(profile.targetRoles)) {
    addProfileSignal(signals, role, role, 'role', 7);
    for (const term of termsFor(role)) {
      addProfileSignal(signals, term, role, 'role', 5);
    }
  }

  for (const skill of splitProfileList(profile.skills)) {
    addProfileSignal(signals, skill, skill, 'skill', 6);
  }

  for (const keyword of splitProfileList(profile.jobKeywords)) {
    addProfileSignal(signals, keyword, keyword, 'keyword', 5);
    for (const term of termsFor(keyword)) {
      addProfileSignal(signals, term, keyword, 'keyword', 4);
    }
  }

  if (profile.major) {
    addProfileSignal(signals, profile.major, profile.major, 'major', 4);
    const major = normalizeText(profile.major);
    if (major.includes('computer science') || major.includes('software')) {
      addProfileSignal(signals, 'software engineering', 'Computer Science', 'role', 4);
      addProfileSignal(signals, 'data science', 'Computer Science', 'role', 3);
    }
    if (major.includes('finance') || major.includes('accounting') || major.includes('economics')) {
      addProfileSignal(signals, 'finance', profile.major, 'role', 4);
      addProfileSignal(signals, 'financial analyst', profile.major, 'role', 4);
    }
    if (major.includes('marketing') || major.includes('communications')) {
      addProfileSignal(signals, 'marketing', profile.major, 'role', 4);
    }
    if (major.includes('mechanical')) {
      addProfileSignal(signals, 'mechanical engineering', profile.major, 'role', 4);
    }
    if (major.includes('electrical')) {
      addProfileSignal(signals, 'electrical engineering', profile.major, 'role', 4);
    }
  }

  const resumeHaystack = normalizeText(profile.resumeText ?? '');
  if (resumeHaystack) {
    for (const catalogItem of RESUME_SIGNAL_CATALOG) {
      if (catalogItem.terms.some((term) => includesNormalizedTerm(resumeHaystack, term))) {
        addProfileSignal(
          signals,
          catalogItem.label,
          catalogItem.label,
          catalogItem.kind,
          catalogItem.weight,
        );
        for (const term of catalogItem.terms.slice(0, 3)) {
          addProfileSignal(
            signals,
            term,
            catalogItem.label,
            catalogItem.kind,
            catalogItem.weight - 1,
          );
        }
      }
    }
  }

  return [...signals.values()]
    .sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label))
    .slice(0, 60);
}

function profileLocationTerms(profile?: SearchProfile | null): string[] {
  return splitProfileList(profile?.targetLocations).slice(0, 12);
}

function fitReasonsForResult(
  result: Omit<InternshipSearchResult, 'matchScore' | 'fitReasons'>,
  profileSignals: ProfileSignal[],
  profile?: SearchProfile | null,
): string[] {
  if (!profile) return [];
  const title = normalizeText(result.title);
  const location = result.location;
  const haystack = normalizeText(
    `${result.title} ${result.description ?? ''} ${result.company} ${result.location}`,
  );
  const reasons: string[] = [];

  const skillMatches = profileSignals
    .filter((signal) => signal.kind === 'skill' && includesNormalizedTerm(haystack, signal.term))
    .map((signal) => signal.label)
    .filter((label, index, labels) => labels.indexOf(label) === index)
    .slice(0, 3);
  if (skillMatches.length > 0) {
    reasons.push(`Matches skills from your profile/resume: ${skillMatches.join(', ')}`);
  }

  const roleMatches = profileSignals
    .filter(
      (signal) =>
        (signal.kind === 'role' || signal.kind === 'keyword') &&
        (includesNormalizedTerm(title, signal.term) ||
          includesNormalizedTerm(haystack, signal.term)),
    )
    .map((signal) => signal.label)
    .filter((label, index, labels) => labels.indexOf(label) === index)
    .slice(0, 2);
  if (roleMatches.length > 0) {
    reasons.push(`Aligned with your target role: ${roleMatches.join(', ')}`);
  }

  if (profile.major && includesNormalizedTerm(haystack, profile.major)) {
    reasons.push(`Relevant to your major: ${profile.major}`);
  }

  const locationMatches = profileLocationTerms(profile)
    .filter((term) => matchesLocationFilter(location, term, result.modality))
    .slice(0, 2);
  if (locationMatches.length > 0) {
    reasons.push(`Matches preferred location: ${locationMatches.join(', ')}`);
  }

  const keywordMatches = profileSignals
    .filter((signal) => includesNormalizedTerm(haystack, signal.term))
    .map((signal) => signal.label)
    .filter((label, index, labels) => labels.indexOf(label) === index)
    .filter((label) => !skillMatches.includes(label) && !roleMatches.includes(label))
    .slice(0, 3);
  if (reasons.length === 0 && keywordMatches.length > 0) {
    reasons.push(`Matches profile keywords: ${keywordMatches.join(', ')}`);
  }

  return reasons.slice(0, 3);
}

function containsRoleSignal(text: string, queryTerms: string[]): boolean {
  if (queryTerms.length === 0) return true;
  const normalized = normalizeText(text);
  return queryTerms.some((term) => includesNormalizedTerm(normalized, term));
}

function queryVariants(query: string): string[] {
  const normalized = normalizeText(query);
  const hasSpecificIntent = isFocusedRoleSearch(query);
  const variants = new Set<string>([query, normalizeQuery(query)]);
  if (!hasSpecificIntent) variants.add('internship');
  if (/\bswe\b|\bsoftware\b|\bengineer(ing)?\b|\bdeveloper\b/.test(normalized)) {
    variants.add('software internship');
    variants.add('software engineering internship');
    variants.add('software development engineer internship');
    variants.add('sde internship');
  }
  if (/\bdata\b|\banalytics?\b/.test(normalized)) {
    variants.add('data analytics internship');
    variants.add('data and analytics internship');
    variants.add('data science internship');
    variants.add('data analyst internship');
    variants.add('business analytics internship');
    variants.add('business intelligence internship');
    variants.add('analytics internship');
    variants.add('reporting analyst internship');
  }
  if (/\bai\b|\bml\b|\bmachine learning\b/.test(normalized)) {
    variants.add('machine learning internship');
    variants.add('ai internship');
  }
  if (/\bproduct\b|\bpm\b/.test(normalized)) {
    variants.add('product management internship');
    variants.add('product manager internship');
    variants.add('associate product manager internship');
    variants.add('apm internship');
    variants.add('product analyst internship');
    variants.add('product strategy internship');
    variants.add('product operations internship');
  }
  if (/\bfinance\b|\bfinancial\b|\binvestment\b/.test(normalized)) {
    variants.add('finance internship');
    variants.add('financial analyst internship');
  }
  return [...variants].filter(Boolean);
}

function seasonallyPrioritizedVariants(
  queries: string[],
  season?: SearchOptions['season'],
): string[] {
  const clean = uniqueNormalized(queries);
  if (!season) return clean;
  return uniqueNormalized([...clean.map((query) => queryWithSeason(query, season)), ...clean]);
}

function rolePriorityQueryVariants(query: string, season?: SearchOptions['season']): string[] {
  if (isProductManagementQuery(query)) return productManagementQueryVariants(season);
  const intent = roleIntentForQuery(query);
  return intent ? seasonallyPrioritizedVariants(intent.providerQueries, season) : [];
}

function productManagementQueryVariants(season?: SearchOptions['season']): string[] {
  const seasonPrefix = season ? `${season} ` : '';
  return [
    `${seasonPrefix}product management internship`,
    `${seasonPrefix}product manager internship`,
    `${seasonPrefix}associate product manager internship`,
    `${seasonPrefix}apm internship`,
    `${seasonPrefix}product analyst internship`,
    `${seasonPrefix}product strategy internship`,
    `${seasonPrefix}product operations internship`,
  ];
}

function providerQueryLimit(query: string, company?: string | null): number {
  if (!isFocusedRoleSearch(query)) return 1;
  return company?.trim() ? 2 : FOCUSED_PROVIDER_QUERY_LIMIT;
}

function internshipFocusedQueryVariants(query: string): string[] {
  const base = query.trim() || 'internship';
  const role = base.replace(/\binternships?\b/gi, '').trim();
  return uniqueNormalized([
    ...queryVariants(base),
    normalizeQuery(base),
    role ? `${role} internship` : 'internship',
    role ? `${role} intern` : 'intern',
    role ? `${role} co-op` : 'co-op',
    role ? `student ${role} internship` : 'student internship',
    role ? `university ${role} internship` : 'university internship',
    role ? `campus ${role} internship` : 'campus internship',
    role ? `early career ${role} internship` : 'early career internship',
    role ? `summer ${role} internship` : 'summer internship',
    role ? `fall ${role} internship` : 'fall internship',
    ...(termsFor(base).some((term) => ['finance', 'financial analyst', 'investment'].includes(term))
      ? ['summer analyst internship', 'summer analyst program', 'investment banking summer analyst']
      : []),
  ]).slice(0, 8);
}

function hasInternshipSignal(text: string): boolean {
  return (
    /\binterns?\b|\binternship(s)?\b/.test(text) ||
    /\bco[\s-]?op\b/.test(text) ||
    /\bstudent\s+researcher\b/.test(text) ||
    /\bstudent\b|\buniversity\b|\bcampus\b/.test(text) ||
    /\bapprentice(ship)?\b/.test(text) ||
    /\b(summer|fall|spring|winter)\s+(analyst|associate)\b/.test(text) ||
    /\b(student|university|campus)\s+(program|trainee|analyst|associate)\b/.test(text) ||
    /\bplacement\s+(year|student)\b|\bindustrial\s+placement\b/.test(text)
  );
}

function hasStrongInternshipSignal(text: string): boolean {
  return (
    /\binterns?\b|\binternship(s)?\b/.test(text) ||
    /\bco[\s-]?op\b/.test(text) ||
    /\bstudent\s+researcher\b/.test(text) ||
    /\bapprentice(ship)?\b/.test(text) ||
    /\b(summer|fall|spring|winter)\s+(analyst|associate)\b/.test(text)
  );
}

function postingUrlText(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return normalizeText(`${url.hostname} ${decodeURIComponent(url.pathname)}`);
  } catch {
    return normalizeText(rawUrl.split(/[?#]/)[0] ?? '');
  }
}

export function hasExplicitInternshipListingSignal(
  result: Omit<InternshipSearchResult, 'matchScore'>,
): boolean {
  const title = normalizeText(result.title);
  const applyUrl = postingUrlText(result.applyUrl);
  const description = normalizeText(result.description ?? '');
  const primary = `${title} ${applyUrl}`;
  const allText = `${primary} ${description}`;

  if (hasStrongInternshipSignal(primary)) return true;
  if (/\bstudent\s+researcher\b/.test(primary)) return true;
  if (
    /\b(student|university|campus)\s+(intern|internship|trainee|analyst|associate)\b/.test(primary)
  ) {
    return true;
  }
  if (/\b(summer|fall|spring|winter)\s+(analyst|associate|program)\b/.test(primary)) return true;
  if (/\bplacement\s+(year|student)\b|\bindustrial\s+placement\b/.test(primary)) return true;

  const urlLooksEarlyCareer =
    /\b(internships?|students?|university|campus|early[-\s]?career|college|graduates?)\b/.test(
      applyUrl,
    );
  return urlLooksEarlyCareer && hasStrongInternshipSignal(allText);
}

function hasFullTimeCareerSignal(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  const title = normalizeText(result.title);
  const applyUrl = normalizeText(result.applyUrl);
  const description = normalizeText(result.description ?? '');
  const explicitInternship = hasExplicitInternshipListingSignal(result);
  const seniorSignal = containsAny(title, HARD_NON_INTERNSHIP_TERMS);
  const fullTimeSignal = FULL_TIME_EXCLUSION_TERMS.some(
    (term) => includesNormalizedTerm(title, term) || includesNormalizedTerm(applyUrl, term),
  );
  const descriptionFullTimeSignal =
    !explicitInternship &&
    FULL_TIME_EXCLUSION_TERMS.some((term) => includesNormalizedTerm(description, term));

  return seniorSignal || (!explicitInternship && fullTimeSignal) || descriptionFullTimeSignal;
}

function inferModality(text: string): 'remote' | 'hybrid' | 'on-site' {
  const lower = text.toLowerCase();
  if (lower.includes('remote')) return 'remote';
  if (lower.includes('hybrid')) return 'hybrid';
  return 'on-site';
}

function parseSalaryRange(text?: string): { salaryMin?: number; salaryMax?: number } {
  if (!text) return {};
  const matches = [...text.matchAll(/\$?\s?([0-9]{2,3}(?:,[0-9]{3})?|[0-9]{1,3})\s?k?/gi)]
    .map((match) => {
      const raw = (match[1] ?? '').replace(/,/g, '');
      const n = Number(raw);
      return text
        .slice(match.index ?? 0, (match.index ?? 0) + match[0].length)
        .toLowerCase()
        .includes('k')
        ? n * 1000
        : n;
    })
    .filter((n) => n >= 10);
  if (matches.length === 0) return {};
  return { salaryMin: Math.min(...matches), salaryMax: Math.max(...matches) };
}

function resultHost(result: Omit<InternshipSearchResult, 'matchScore'>): string | null {
  try {
    return new URL(result.applyUrl).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

function hostMatches(host: string, domains: string[]): boolean {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function isSocialWebResult(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  return result.source === 'Social Web';
}

function isSocialPostUrl(url: URL): boolean {
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const path = url.pathname.toLowerCase();
  if ((host === 'x.com' || host === 'twitter.com') && /\/[^/]+\/status\/\d+/.test(path)) {
    return true;
  }
  if (host.endsWith('linkedin.com') && (/\/posts\//.test(path) || /\/feed\/update\//.test(path))) {
    return true;
  }
  if (host.endsWith('reddit.com') && /\/comments\//.test(path)) return true;
  return false;
}

function isSocialJobUrl(url: URL): boolean {
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const path = url.pathname.toLowerCase();
  if (host.endsWith('linkedin.com') && /\/jobs\/view\//.test(path)) return true;
  if (host.endsWith('joinhandshake.com') && /\/stu\/jobs\/\d+/.test(path)) return true;
  if (host.endsWith('simplify.jobs') && /\/(p|jobs)\//.test(path)) return true;
  if (host.endsWith('wellfound.com') && /\/jobs\//.test(path)) return true;
  return false;
}

function hasSocialListingSignal(text: string): boolean {
  const normalized = normalizeText(text);
  if (!hasInternshipSignal(normalized)) return false;
  return [
    'apply',
    'applications open',
    'application open',
    'now open',
    'hiring',
    'join our',
    'opening',
    'open role',
    'position',
    'job',
    'opportunity',
    'recruiting',
    'we are looking',
    'were looking',
    'we re looking',
  ].some((term) => includesNormalizedTerm(normalized, term));
}

function isCompanyCareerResult(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  if (
    result.source === 'Greenhouse' ||
    result.source === 'Lever' ||
    result.source === 'Ashby' ||
    result.source === 'SmartRecruiters' ||
    result.source === 'Company Site'
  ) {
    return true;
  }

  const host = resultHost(result);
  if (!host) return false;
  return (
    hostMatches(host, COMPANY_CAREER_HOSTS) ||
    host.startsWith('careers.') ||
    host.startsWith('jobs.') ||
    host.startsWith('apply.')
  );
}

function isThirdPartyBoardResult(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  const host = resultHost(result);
  return Boolean(host && hostMatches(host, THIRD_PARTY_BOARD_HOSTS));
}

function scoreResult(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  queryTerms: string[],
  filters: {
    location?: string | null;
    company?: string | null;
    season?: SearchOptions['season'];
    profileSignals?: ProfileSignal[];
    profileLocations?: string[];
  },
): number {
  const title = normalizeText(result.title);
  const company = normalizeText(result.company);
  const location = normalizeText(result.location);
  const description = normalizeText(result.description ?? '');
  const haystack = `${title} ${company} ${location} ${description}`;
  let score = 24 + (SOURCE_QUALITY[result.source] ?? 0);
  if (isCompanyCareerResult(result)) score += 14;
  if (isThirdPartyBoardResult(result)) score -= 8;

  const hasInternship = hasExplicitInternshipListingSignal(result);
  const hasStrongInternship = hasStrongInternshipSignal(haystack);
  if (hasStrongInternship) score += 30;
  else if (hasInternship) score += 18;
  if (/\bintern(ship)?\b/i.test(result.title)) score += 18;

  const matchedTerms = queryTerms.filter((term) => includesNormalizedTerm(haystack, term));
  const titleMatches = queryTerms.filter((term) => includesNormalizedTerm(title, term));
  if (matchedTerms.length > 0) {
    score += Math.min(22, matchedTerms.length * 6);
  }
  if (titleMatches.length > 0) {
    score += Math.min(30, titleMatches.length * 14);
  } else if (queryTerms.length > 0) {
    score -= 14;
  }

  if (matchesLocationFilter(result.location, filters.location, result.modality)) score += 18;
  if (filters.company && matchesCompanyResult(result, filters.company)) score += 25;
  if (filters.season && hasSeasonSignal(result, filters.season)) score += 16;

  const profileSignals = filters.profileSignals ?? [];
  if (profileSignals.length > 0) {
    const titleProfileMatches = profileSignals.filter(
      (signal) =>
        (signal.kind === 'role' || signal.kind === 'keyword' || signal.kind === 'major') &&
        includesNormalizedTerm(title, signal.term),
    );
    const roleProfileMatches = profileSignals.filter(
      (signal) =>
        (signal.kind === 'role' || signal.kind === 'keyword' || signal.kind === 'major') &&
        includesNormalizedTerm(haystack, signal.term),
    );
    const skillProfileMatches = profileSignals.filter(
      (signal) => signal.kind === 'skill' && includesNormalizedTerm(haystack, signal.term),
    );

    score += Math.min(
      22,
      titleProfileMatches.reduce((sum, signal) => sum + signal.weight * 2, 0),
    );
    score += Math.min(
      16,
      roleProfileMatches.reduce((sum, signal) => sum + signal.weight, 0),
    );
    score += Math.min(
      14,
      skillProfileMatches.reduce((sum, signal) => sum + signal.weight, 0),
    );
    if (roleProfileMatches.length === 0 && skillProfileMatches.length === 0) score -= 6;
  }

  if (
    (filters.profileLocations ?? []).some((term) =>
      matchesLocationFilter(result.location, term, result.modality),
    )
  ) {
    score += 10;
  }
  if (result.modality === 'remote') score += 3;
  if (containsAny(haystack, NON_INTERNSHIP_TERMS)) score -= 34;
  if (!hasInternship) score -= 28;
  if (hasFullTimeCareerSignal(result)) score -= 50;
  if (
    (result.source === 'Web Search' || result.source === 'Social Web') &&
    titleMatches.length === 0
  )
    score -= 12;

  return Math.max(0, Math.min(100, score));
}

function isInternshipFocused(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  return hasExplicitInternshipListingSignal(result) && !hasFullTimeCareerSignal(result);
}

export function isActionablePosting(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  const title = normalizeText(result.title);
  if (
    /^(search|explore|find|view|learn|see)\b/.test(title) ||
    /^(internships?|early careers?|student programs?)$/.test(title) ||
    title.includes('internship experience') ||
    title.includes('graduate programs and internships')
  ) {
    return false;
  }

  try {
    const url = new URL(result.applyUrl);
    const normalizedUrl = normalizeText(`${url.hostname} ${url.pathname}`);
    const knownPostingHost =
      normalizedUrl.includes('myworkdayjobs') ||
      normalizedUrl.includes('jobs lever co') ||
      normalizedUrl.includes('greenhouse') ||
      normalizedUrl.includes('ashbyhq') ||
      normalizedUrl.includes('amazon jobs') ||
      normalizedUrl.includes('eightfold') ||
      normalizedUrl.includes('metacareers dejobs');
    const hasJobDetailPath = isLikelyIndividualPostingUrl(url);
    const looksLikeProgramPage =
      /career-areas|careerprograms|students|early-career|entry-level|internships$|universityinternship/i.test(
        url.pathname,
      );
    const looksLikeMediaPage = /\/(media|video|videos|blog|blogs|news)\//i.test(url.pathname);
    const explicitInternshipPosting = hasExplicitInternshipListingSignal(result);

    if (isSocialWebResult(result)) {
      if (!explicitInternshipPosting) return false;
      if (isSocialJobUrl(url)) return true;
      if (isSocialPostUrl(url)) {
        return hasSocialListingSignal(
          `${result.title} ${result.description ?? ''} ${result.applyUrl}`,
        );
      }
      return hasJobDetailPath;
    }

    if (!hasJobDetailPath && (result.source === 'Company Site' || result.source === 'Web Search')) {
      return false;
    }
    if (looksLikeProgramPage && !explicitInternshipPosting && !knownPostingHost) return false;
    if (looksLikeMediaPage && !knownPostingHost && !hasJobDetailPath) return false;
  } catch {
    return false;
  }

  return true;
}

function companyEntryMatchesName(entry: CompanyDirectoryEntry, company: string): boolean {
  const normalizedCompany = normalizeText(company);
  return companyNames(entry).some((name) => {
    const normalizedName = normalizeText(name);
    return normalizedName.includes(normalizedCompany) || normalizedCompany.includes(normalizedName);
  });
}

function resultMatchesCompanyEntry(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  entry: CompanyDirectoryEntry,
): boolean {
  const inferredEmployer = inferEmployerFromUrl(result.applyUrl);
  if (inferredEmployer && companyEntryMatchesName(entry, inferredEmployer)) return true;

  const haystack = normalizeText(
    `${result.company} ${result.title} ${result.description ?? ''} ${result.applyUrl}`,
  );
  return companyNames(entry).some((name) => includesNormalizedTerm(haystack, name));
}

export function matchesCompanyResult(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  company?: string | null,
): boolean {
  if (!company?.trim()) return true;
  const selectedEntries = selectedCompanyEntries(company);
  if (selectedEntries.some((entry) => resultMatchesCompanyEntry(result, entry))) return true;

  const normalizedCompany = normalizeText(company);
  const haystack = normalizeText(
    `${result.company} ${result.title} ${result.description ?? ''} ${result.applyUrl}`,
  );
  return includesNormalizedTerm(haystack, normalizedCompany);
}

function usesTemporarilyDisabledHost(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  if (isSocialWebResult(result)) return false;
  const host = resultHost(result);
  return Boolean(host && hostMatches(host, TEMPORARILY_DISABLED_RESULT_HOSTS));
}

function isRelevantToSearch(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  query: string,
  queryTerms: string[],
  company?: string | null,
): boolean {
  if (queryTerms.length === 0) return true;
  const haystack = `${result.title} ${result.description ?? ''} ${result.company} ${result.location}`;
  if (isProductManagementQuery(query)) return matchesRequestedRole(query, haystack);
  const roleTerms = roleMatchTermsFor(query);
  if (roleTerms.length === 0 || containsRoleSignal(haystack, roleTerms)) return true;

  const title = normalizeText(result.title);
  const isGenericInternship =
    /^(internship|intern|summer intern|fall intern|student program|early career)/i.test(title) ||
    title.includes('internship program');
  if (company && matchesCompanyResult(result, company) && isGenericInternship) return true;

  return false;
}

function shouldRequireRoleRelevance(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  return (
    result.source === 'Adzuna' ||
    result.source === 'Google Jobs' ||
    result.source === 'Social Web' ||
    result.source === 'Web Search'
  );
}

function companyNames(entry: CompanyDirectoryEntry): string[] {
  return [entry.name, ...(entry.aliases ?? [])];
}

function matchesCompanyEntry(entry: CompanyDirectoryEntry, company?: string | null): boolean {
  if (!company) return false;
  return companyEntryMatchesName(entry, company);
}

function selectedCompanyEntries(company?: string | null): CompanyDirectoryEntry[] {
  if (!company) return [];
  return COMPANY_DIRECTORY.filter((entry) => matchesCompanyEntry(entry, company));
}

function companyEntriesForRoleDiscovery(query: string): CompanyDirectoryEntry[] {
  if (!isFocusedRoleSearch(query)) return [];
  const seen = new Set<string>();
  const entries: CompanyDirectoryEntry[] = [];
  for (const name of ROLE_DISCOVERY_COMPANY_NAMES) {
    for (const entry of selectedCompanyEntries(name)) {
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      entries.push(entry);
    }
  }
  return entries.slice(0, COMPANY_SITE_ROLE_DISCOVERY_LIMIT);
}

function toAbsoluteUrl(href: string, baseUrl: string): string | null {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return null;
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function templateSearchUrl(template: string, query: string): string {
  const normalizedQuery = normalizeText(query).replace(/\s+/g, ' ').trim() || 'internship';
  return template
    .replaceAll('{query}', encodeURIComponent(normalizedQuery))
    .replaceAll('{queryPlus}', encodeURIComponent(normalizedQuery).replace(/%20/g, '+'));
}

function titleFromUrl(url: string, fallback: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    for (const segment of [...segments].reverse()) {
      const raw = decodeURIComponent(segment)
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/^\d+[-_]/, '')
        .replace(/^[a-f0-9-]{12,}[-_]/i, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (
        raw &&
        !/^(job|jobs|details|apply|search|results|careers?|profile|job details)$/i.test(raw) &&
        !/^[a-f0-9]{12,}$/i.test(raw)
      ) {
        return raw.replace(/\b\w/g, (char) => char.toUpperCase());
      }
    }
  } catch {
    return fallback;
  }
  return fallback;
}

function isLikelyIndividualPostingUrl(url: URL): boolean {
  const segments = url.pathname.split('/').filter(Boolean);
  const genericSegments = new Set([
    'apply',
    'applications',
    'careers',
    'details',
    'find-jobs',
    'job-search',
    'jobs',
    'openings',
    'opportunities',
    'positions',
    'postings',
    'requisitions',
    'results',
    'search',
    'search-results',
  ]);

  if (postingIdentifierQuery(url)) {
    return true;
  }

  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (
    (host.endsWith('lever.co') || host.endsWith('ashbyhq.com')) &&
    segments.length >= 2 &&
    !genericSegments.has((segments[1] ?? '').toLowerCase())
  ) {
    return true;
  }
  if (
    host.endsWith('smartrecruiters.com') &&
    segments.length >= 2 &&
    !genericSegments.has((segments[1] ?? '').toLowerCase())
  ) {
    return true;
  }

  for (let index = 0; index < segments.length - 1; index++) {
    const segment = (segments[index] ?? '').toLowerCase();
    const next = (segments[index + 1] ?? '').toLowerCase();
    if (
      ['detail', 'details', 'job', 'jobs', 'position', 'positions', 'posting', 'postings'].includes(
        segment,
      ) &&
      next &&
      !genericSegments.has(next)
    ) {
      return true;
    }
    if (
      segment === 'results' &&
      next &&
      !genericSegments.has(next) &&
      /(?:\d{5,}|[a-f0-9-]{12,})/i.test(next)
    ) {
      return true;
    }
  }

  return false;
}

export function isSpecificJobUrl(url: string, careerUrl: string): boolean {
  try {
    const parsed = new URL(url);
    const career = new URL(careerUrl);
    const path = normalizeText(parsed.pathname);
    const careerPath = normalizeText(career.pathname);
    if (
      parsed.origin === career.origin &&
      path.replace(/\s/g, '') === careerPath.replace(/\s/g, '')
    ) {
      return false;
    }
    return isLikelyIndividualPostingUrl(parsed);
  } catch {
    return false;
  }
}

function companySiteSeedUrls(
  entry: CompanyDirectoryEntry,
  query: string,
  limit = COMPANY_SITE_SELECTED_LIMIT,
): string[] {
  const role = stripSearchDecorators(query) || 'internship';
  const url = new URL(entry.careerUrl);
  const seeds = new Set<string>();
  const basePath = url.pathname.replace(/\/?$/, '/');
  const searchTerms = uniqueNormalized([
    ...internshipFocusedQueryVariants(query),
    'internship',
    'intern',
    'co-op',
    'student internship',
    'university internship',
    'campus internship',
    'early career internship',
    `${role} internship`,
  ]);
  for (const template of entry.searchUrls ?? []) {
    for (const term of searchTerms) {
      seeds.add(templateSearchUrl(template, term));
    }
  }

  for (const path of EARLY_CAREER_PATHS) {
    seeds.add(`${url.origin}/${path}`);
    seeds.add(`${url.origin}${basePath}${path}`);
  }

  for (const term of searchTerms) {
    const withQuery = new URL(entry.careerUrl);
    withQuery.searchParams.set('q', term);
    seeds.add(withQuery.toString());

    const withKeyword = new URL(entry.careerUrl);
    withKeyword.searchParams.set('keyword', term);
    seeds.add(withKeyword.toString());
  }
  seeds.add(`${url.origin}${url.pathname.replace(/\/?$/, '/')}jobs?keyword=internship`);
  seeds.add(`${url.origin}${url.pathname.replace(/\/?$/, '/')}search?keyword=internship`);
  seeds.add(entry.careerUrl);
  return [...seeds].slice(0, limit);
}

function extractBalancedJson(input: string, valueStart: number): string | null {
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = valueStart; index < input.length; index++) {
    const char = input[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      if (depth === 0) start = index;
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) return input.slice(start, index + 1);
    }
  }
  return null;
}

function extractBaseUrl(html: string, pageUrl: string): string {
  const baseHref = html.match(/<base\b[^>]*href=["']([^"']+)["']/i)?.[1];
  return baseHref ? (toAbsoluteUrl(baseHref, pageUrl) ?? pageUrl) : pageUrl;
}

function isGenericAnchorText(text: string): boolean {
  return (
    !text ||
    /^(apply|apply now|view job|view details|see details|learn more|read more|see full role description)$/i.test(
      text,
    )
  );
}

function mapEmbeddedJob(
  job: Record<string, unknown>,
  entry: CompanyDirectoryEntry,
): InternshipSearchResult | null {
  const title =
    stringValue(job.title) ??
    stringValue(job.jobTitle) ??
    stringValue(job.postingTitle) ??
    stringValue(job.name);
  const id =
    stringValue(job.jobId) ??
    stringValue(job.reqId) ??
    stringValue(job.req_id) ??
    stringValue(job.jobSeqNo) ??
    stringValue(job.id) ??
    title;
  const applyUrl =
    stringValue(job.applyUrl) ??
    stringValue(job.jobUrl) ??
    stringValue(job.url) ??
    stringValue(job.externalPath) ??
    (id
      ? toAbsoluteUrl(
          `/job/${id}/${titleFromUrl(String(id), title ?? 'internship')}`,
          entry.careerUrl,
        )
      : null);
  if (!title || !id || !applyUrl) return null;

  const location =
    stringValue(job.location) ??
    stringValue(job.cityStateCountry) ??
    stringValue(job.address) ??
    [stringValue(job.city), stringValue(job.state), stringValue(job.country)]
      .filter(Boolean)
      .join(', ') ??
    'See posting';
  const description =
    stringValue(job.descriptionTeaser) ??
    stringValue(job.description) ??
    stringValue((job.ml_job_parser as Record<string, unknown> | undefined)?.descriptionTeaser);

  return {
    id: stableId('Company Site', id, title, entry.name),
    title,
    company: entry.name,
    location: location || 'See posting',
    description: stripHtml(description) ?? `Found on ${entry.name}'s careers site.`,
    applyUrl,
    postedAt: normalizePostingDate(
      stringValue(job.postedDate) ?? stringValue(job.postDateInGMT) ?? stringValue(job.dateCreated),
    ),
    modality: inferModality(`${title} ${location} ${description ?? ''}`),
    source: 'Company Site',
  };
}

function extractEmbeddedCompanyResults(
  html: string,
  entry: CompanyDirectoryEntry,
): InternshipSearchResult[] {
  const decoded = decodeHtml(html);
  const results: InternshipSearchResult[] = [];
  const phenomMarker = '"eagerLoadRefineSearch":';
  const phenomIndex = decoded.indexOf(phenomMarker);
  if (phenomIndex >= 0) {
    const rawJson = extractBalancedJson(decoded, phenomIndex + phenomMarker.length);
    if (rawJson) {
      try {
        const payload = JSON.parse(rawJson) as { data?: { jobs?: Array<Record<string, unknown>> } };
        for (const job of payload.data?.jobs ?? []) {
          const result = mapEmbeddedJob(job, entry);
          if (result) results.push(result);
        }
      } catch {
        // Ignore malformed vendor payloads and keep other sources alive.
      }
    }
  }
  return results;
}

function collectJobPostingObjects(
  value: unknown,
  results: Record<string, unknown>[] = [],
): Record<string, unknown>[] {
  if (!value || typeof value !== 'object') return results;
  if (Array.isArray(value)) {
    for (const item of value) collectJobPostingObjects(item, results);
    return results;
  }

  const object = value as Record<string, unknown>;
  const type = object['@type'];
  const typeValues = Array.isArray(type) ? type : [type];
  if (typeValues.some((item) => typeof item === 'string' && item.toLowerCase() === 'jobposting')) {
    results.push(object);
  }

  for (const nested of Object.values(object)) {
    collectJobPostingObjects(nested, results);
  }
  return results;
}

function locationFromStructuredJob(value: unknown): string {
  const locations = Array.isArray(value) ? value : [value];
  return (
    locations
      .map((location) => {
        if (!location || typeof location !== 'object') return undefined;
        const address = (location as Record<string, unknown>).address;
        if (!address || typeof address !== 'object')
          return stringValue((location as Record<string, unknown>).name);
        const addressObject = address as Record<string, unknown>;
        return [
          stringValue(addressObject.addressLocality),
          stringValue(addressObject.addressRegion),
          stringValue(addressObject.addressCountry),
        ]
          .filter(Boolean)
          .join(', ');
      })
      .filter(Boolean)
      .join('; ') || 'See posting'
  );
}

function extractStructuredJobResults(
  html: string,
  pageUrl: string,
  entry: CompanyDirectoryEntry,
): InternshipSearchResult[] {
  const results: InternshipSearchResult[] = [];
  const scriptPattern =
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while (true) {
    match = scriptPattern.exec(html);
    if (match === null) break;
    try {
      const json = JSON.parse(decodeHtml(match[1] ?? ''));
      for (const job of collectJobPostingObjects(json)) {
        const title = stringValue(job.title);
        if (!title) continue;
        const applyUrl = stringValue(job.url) ?? pageUrl;
        results.push({
          id: stableId('Company Site', applyUrl, title, entry.name),
          title,
          company: entry.name,
          location: locationFromStructuredJob(job.jobLocation),
          description:
            stripHtml(stringValue(job.description)) ?? `Found on ${entry.name}'s careers site.`,
          applyUrl: toAbsoluteUrl(applyUrl, pageUrl) ?? pageUrl,
          postedAt: normalizePostingDate(stringValue(job.datePosted)),
          modality: inferModality(`${title} ${stringValue(job.description) ?? ''}`),
          source: 'Company Site',
        });
      }
    } catch {
      // Ignore malformed JSON-LD blocks and continue with other extractors.
    }
  }

  return results;
}

function extractCompanySiteResults(
  html: string,
  pageUrl: string,
  entry: CompanyDirectoryEntry,
  queryTerms: string[],
): InternshipSearchResult[] {
  const results: InternshipSearchResult[] = [];
  const seenUrls = new Set<string>();
  const effectiveBaseUrl = extractBaseUrl(html, pageUrl);
  const anchorPattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while (true) {
    match = anchorPattern.exec(html);
    if (match === null) break;
    const href = match[1] ?? '';
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:'))
      continue;
    const applyUrl = toAbsoluteUrl(decodeHtml(href), effectiveBaseUrl);
    if (!applyUrl || seenUrls.has(applyUrl)) continue;
    if (!isSpecificJobUrl(applyUrl, entry.careerUrl)) continue;

    const anchorText = decodeHtml(stripHtml(match[2]) ?? '');
    const urlText = postingUrlText(applyUrl);
    const haystack = `${anchorText} ${urlText}`;
    if (!hasInternshipSignal(normalizeText(haystack))) continue;
    if (!containsRoleSignal(haystack, queryTerms)) continue;

    const title = isGenericAnchorText(anchorText)
      ? titleFromUrl(applyUrl, `${entry.name} internship`)
      : anchorText;
    seenUrls.add(applyUrl);
    results.push({
      id: stableId('Company Site', applyUrl, title, entry.name),
      title: title.slice(0, 140),
      company: entry.name,
      location: 'See posting',
      description: `Found on ${entry.name}'s careers site.`,
      applyUrl,
      postedAt: null,
      modality: inferModality(haystack),
      source: 'Company Site',
    });
  }

  return results;
}

function extractGoogleCareerResults(
  html: string,
  pageUrl: string,
  entry: CompanyDirectoryEntry,
): InternshipSearchResult[] {
  if (!matchesCompanyEntry(entry, 'Google')) return [];

  const effectiveBaseUrl = extractBaseUrl(html, pageUrl);
  const starts = [...html.matchAll(/<li\b[^>]*class=["'][^"']*\blLd3Je\b[^"']*["'][^>]*>/gi)].map(
    (match) => match.index ?? 0,
  );
  const results: InternshipSearchResult[] = [];

  for (const [index, start] of starts.entries()) {
    const end = starts[index + 1] ?? html.length;
    const block = html.slice(start, end);
    const id =
      block.match(/\bssk=["']18:([^"']+)["']/i)?.[1] ??
      block.match(/\bjsdata=["'][^;"']+;([^;"']+);/i)?.[1] ??
      block.match(/jobs\/results\/(\d+)-/i)?.[1];
    const title = stripHtml(
      block.match(/<h3\b[^>]*class=["'][^"']*\bQJPWVe\b[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i)?.[1],
    );
    const href = block.match(
      /<a\b[^>]*class=["'][^"']*\bWpHeLc\b[^"']*["'][^>]*href=["']([^"']+)["']/i,
    )?.[1];
    if (!id || !title || !href) continue;

    const applyUrl = toAbsoluteUrl(decodeHtml(href), effectiveBaseUrl);
    if (!applyUrl) continue;

    const locations = [
      ...block.matchAll(
        /<span\b[^>]*class=["'][^"']*\br0wTof\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
      ),
    ]
      .map((match) => stripHtml(match[1]))
      .filter((value): value is string => Boolean(value && normalizeLocationText(value)))
      .filter(
        (value, locationIndex, values) =>
          values.findIndex(
            (candidate) => normalizeLocationText(candidate) === normalizeLocationText(value),
          ) === locationIndex,
      );
    const location = locations.slice(0, 3).join('; ') || 'See posting';

    results.push({
      id: stableId('Company Site', id, title, entry.name),
      title,
      company: entry.name,
      location,
      description: 'Found on Google Careers.',
      applyUrl,
      postedAt: null,
      modality: inferModality(`${title} ${location}`),
      source: 'Company Site',
    });
  }

  return results;
}

export function extractGoogleDetailResult(
  html: string,
  pageUrl: string,
  entry: CompanyDirectoryEntry,
): InternshipSearchResult | null {
  if (!matchesCompanyEntry(entry, 'Google')) return null;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(pageUrl);
  } catch {
    return null;
  }
  if (!/\/jobs\/results\/\d{5,}[^/]*\/?$/i.test(parsedUrl.pathname)) return null;

  const titleMatch =
    html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["'][^>]*>/i) ??
    html.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["'][^>]*>/i);
  const title = stripHtml(decodeHtml(titleMatch?.[1] ?? ''));
  if (!title) return null;

  const applyIndex = Math.max(
    html.indexOf('id="apply-action-button"'),
    html.indexOf("id='apply-action-button'"),
  );
  let location = 'See posting';
  if (applyIndex >= 0) {
    const headerStart = Math.max(
      html.lastIndexOf('<div class="op1BBf"', applyIndex),
      html.lastIndexOf("<div class='op1BBf'", applyIndex),
    );
    const header = html.slice(Math.max(0, headerStart), applyIndex);
    const locations = [
      ...header.matchAll(
        /<span\b[^>]*class=["'][^"']*\br0wTof\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
      ),
    ]
      .map((match) => stripHtml(match[1]))
      .filter((value): value is string => Boolean(value));
    if (locations.length > 0) location = locations.join('; ');
  }

  const descriptionMatch =
    html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']+)["'][^>]*>/i) ??
    html.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*name=["']description["'][^>]*>/i);
  const description = stripHtml(decodeHtml(descriptionMatch?.[1] ?? ''));

  return {
    id: stableId('Company Site', parsedUrl.pathname, title, entry.name),
    title,
    company: entry.name,
    location,
    description: description ?? 'Found on Google Careers.',
    applyUrl: pageUrl,
    postedAt: null,
    modality: inferModality(`${title} ${location} ${description ?? ''}`),
    source: 'Company Site',
  };
}

function stableId(
  source: InternshipSource,
  id: string | number,
  title: string,
  company: string,
): string {
  return `${source.toLowerCase()}:${String(id || `${company}-${title}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}`;
}

function postingIdentifierQuery(url: URL): string | null {
  for (const [key, value] of url.searchParams.entries()) {
    const normalizedKey = key.toLowerCase();
    const normalizedValue = value.trim().toLowerCase();
    if (POSTING_ID_QUERY_PARAMS.has(normalizedKey) && normalizedValue) {
      return `${normalizedKey}=${encodeURIComponent(normalizedValue)}`;
    }
  }
  return null;
}

export function canonicalPostingUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const isWorkday = /(?:^|\.)myworkdayjobs\.com$/i.test(url.hostname);
    const normalizedPath = isWorkday
      ? url.pathname.replace(/^\/[a-z]{2}-[a-z]{2}\//i, '/')
      : url.pathname;
    const pathname = normalizedPath.replace(/\/+$/, '') || '/';
    const postingIdentifier = postingIdentifierQuery(url);
    return `${url.hostname.replace(/^www\./, '').toLowerCase()}${pathname.toLowerCase()}${
      postingIdentifier ? `?${postingIdentifier}` : ''
    }`;
  } catch {
    return null;
  }
}

function resultCompleteness(result: ScoredInternshipSearchResult): number {
  const normalizedLocation = normalizeLocationText(result.location);
  const hasSpecificLocation =
    normalizedLocation !== '' &&
    normalizedLocation !== 'unknown' &&
    normalizedLocation !== 'see posting';
  const hasDetailedDescription =
    Boolean(result.description) && !/^found on .+ careers site\.?$/i.test(result.description ?? '');
  return (
    result.matchScore +
    (hasSpecificLocation ? 12 : 0) +
    (result.postedAt ? 8 : 0) +
    (hasDetailedDescription ? 4 : 0)
  );
}

function dedupe(results: ScoredInternshipSearchResult[]): ScoredInternshipSearchResult[] {
  const seen = new Map<string, ScoredInternshipSearchResult>();
  for (const result of results) {
    const key =
      canonicalPostingUrl(result.applyUrl) ??
      `${result.company}|${result.title}|${result.location}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ');
    const current = seen.get(key);
    if (!current || resultCompleteness(result) > resultCompleteness(current)) {
      seen.set(key, result);
    }
  }
  return [...seen.values()];
}

function sortResults(
  results: ScoredInternshipSearchResult[],
  sort: 'relevance' | 'newest' = 'relevance',
): ScoredInternshipSearchResult[] {
  return results.sort((a, b) => {
    if (sort === 'newest') {
      const dateDiff = postingDateTimestamp(b.postedAt) - postingDateTimestamp(a.postedAt);
      if (dateDiff !== 0) return dateDiff;
      return b.matchScore - a.matchScore;
    }
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    return postingDateTimestamp(b.postedAt) - postingDateTimestamp(a.postedAt);
  });
}

async function searchAdzuna(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  const appId = process.env.ADZUNA_APP_ID;
  const appKey = process.env.ADZUNA_APP_KEY;
  if (!appId || !appKey) return [];

  const params = new URLSearchParams({
    app_id: appId,
    app_key: appKey,
    results_per_page: '50',
    sort_by: 'date',
    max_days_old: '30',
    what: normalizeQuery(query, company, season),
  });
  const providerLocation = providerLocationFilter(location);
  if (providerLocation) params.set('where', providerLocation);

  const data = await fetchJson<{ results?: AdzunaJob[] }>(
    `https://api.adzuna.com/v1/api/jobs/us/search/1?${params.toString()}`,
  );
  return (data?.results ?? []).map((job) => ({
    id: stableId('Adzuna', job.id, job.title, job.company?.display_name ?? ''),
    title: job.title,
    company: job.company?.display_name ?? '',
    location: job.location?.display_name ?? '',
    description: stripHtml(job.description),
    applyUrl: job.redirect_url,
    salaryMin: job.salary_min,
    salaryMax: job.salary_max,
    postedAt: normalizePostingDate(job.created),
    modality: inferModality(
      `${job.title} ${job.location?.display_name ?? ''} ${job.description ?? ''}`,
    ),
    source: 'Adzuna',
  }));
}

async function searchGreenhouseBoard(
  board: string,
  companyName: string,
): Promise<InternshipSearchResult[]> {
  const data = await fetchJson<{ jobs?: GreenhouseJob[] }>(
    `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=false`,
  );
  return (data?.jobs ?? []).map((job) => ({
    id: stableId('Greenhouse', job.id, job.title, board),
    title: job.title,
    company: companyName,
    location: job.location?.name ?? 'Unknown',
    description: stripHtml(job.departments?.map((department) => department.name).join(', ')),
    applyUrl: job.absolute_url ?? `https://boards.greenhouse.io/${board}`,
    postedAt: null,
    modality: inferModality(`${job.title} ${job.location?.name ?? ''} ${job.content ?? ''}`),
    source: 'Greenhouse',
  }));
}

async function searchLeverBoard(
  company: string,
  companyName: string,
): Promise<InternshipSearchResult[]> {
  const data = await fetchJson<LeverJob[]>(`https://api.lever.co/v0/postings/${company}?mode=json`);
  return (data ?? []).map((job) => ({
    id: stableId('Lever', job.id ?? job.hostedUrl ?? job.text ?? '', job.text ?? '', company),
    title: job.text ?? 'Internship',
    company: companyName,
    location: job.categories?.location ?? 'Unknown',
    description: stripHtml(job.descriptionPlain),
    applyUrl: job.hostedUrl ?? `https://jobs.lever.co/${company}`,
    postedAt: normalizeUnixPostingDate(job.createdAt),
    modality: inferModality(
      `${job.text ?? ''} ${job.categories?.location ?? ''} ${job.descriptionPlain ?? ''}`,
    ),
    source: 'Lever',
  }));
}

async function searchAshbyBoard(
  company: string,
  companyName: string,
): Promise<InternshipSearchResult[]> {
  const data = await fetchJson<{ jobs?: AshbyJob[] }>(
    `https://api.ashbyhq.com/posting-api/job-board/${company}`,
    false,
  );
  return (data?.jobs ?? []).map((job) => ({
    id: stableId('Ashby', job.id ?? job.jobUrl ?? job.title ?? '', job.title ?? '', company),
    title: job.title ?? 'Internship',
    company: companyName,
    location: job.location ?? 'Unknown',
    description: stripHtml(job.descriptionPlain),
    applyUrl: job.jobUrl ?? `https://jobs.ashbyhq.com/${company}`,
    postedAt: normalizePostingDate(job.publishedAt),
    modality: inferModality(
      `${job.title ?? ''} ${job.location ?? ''} ${job.descriptionPlain ?? ''}`,
    ),
    source: 'Ashby',
  }));
}

function isTemporarilyDisabledApplyUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    return TEMPORARILY_DISABLED_RESULT_HOSTS.some(
      (disabled) => host === disabled || host.endsWith(`.${disabled}`),
    );
  } catch {
    return true;
  }
}

function preferredJSearchApplyUrl(job: JSearchJob): string | undefined {
  const options = [
    ...(job.apply_options ?? [])
      .filter((option) => option.apply_link)
      .sort((a, b) => Number(Boolean(b.is_direct)) - Number(Boolean(a.is_direct)))
      .map((option) => option.apply_link as string),
    ...(job.job_apply_link ? [job.job_apply_link] : []),
  ];
  return options.find((url) => !isTemporarilyDisabledApplyUrl(url)) ?? options[0];
}

function jSearchLocation(job: JSearchJob): string {
  const country = stringValue(job.job_country)?.toUpperCase();
  const location = stringValue(job.job_location);
  if (location) {
    return country &&
      country !== 'US' &&
      !normalizeLocationText(location).includes(country.toLowerCase())
      ? `${location}, ${country}`
      : location;
  }
  const cityState = [job.job_city, job.job_state].map(stringValue).filter(Boolean).join(', ');
  if (cityState) return country && country !== 'US' ? `${cityState}, ${country}` : cityState;
  return country ?? 'See posting';
}

function jSearchPostedAt(job: JSearchJob): string | null {
  return (
    normalizePostingDate(job.job_posted_at_datetime_utc) ??
    normalizeUnixPostingDate(job.job_posted_at_timestamp) ??
    normalizePostingDate(job.job_posted_at)
  );
}

export function mapJSearchJob(job: JSearchJob): InternshipSearchResult | null {
  const title = stringValue(job.job_title);
  const company = stringValue(job.employer_name);
  const applyUrl = preferredJSearchApplyUrl(job);
  if (!title || !company || !applyUrl) return null;

  const location = jSearchLocation(job);
  const salaryMin =
    typeof job.job_min_salary === 'number' && Number.isFinite(job.job_min_salary)
      ? job.job_min_salary
      : undefined;
  const salaryMax =
    typeof job.job_max_salary === 'number' && Number.isFinite(job.job_max_salary)
      ? job.job_max_salary
      : undefined;
  const arrangement = stringValue(job.work_arrangement);
  const modality =
    job.job_is_remote || arrangement === 'remote'
      ? 'remote'
      : arrangement === 'hybrid'
        ? 'hybrid'
        : inferModality(`${title} ${location} ${job.job_description ?? ''}`);

  return {
    id: stableId('JSearch', job.job_id ?? applyUrl, title, company),
    title,
    company,
    location,
    description: stripHtml(
      [job.job_publisher, job.job_employment_type, job.job_description].filter(Boolean).join(' - '),
    ),
    applyUrl,
    postedAt: jSearchPostedAt(job),
    salaryMin,
    salaryMax,
    modality,
    source: 'JSearch',
  };
}

function brightDataApplyUrl(job: BrightDataJob): string | undefined {
  const options = [
    ...(job.apply_options ?? []).flatMap((option) =>
      [option.apply_link, option.link].filter((url): url is string => Boolean(url)),
    ),
    job.job_apply_link,
    job.apply_link,
    job.link,
    job.url,
    job.share_link,
  ].filter((url): url is string => Boolean(url));
  return options.find((url) => !isTemporarilyDisabledApplyUrl(url)) ?? options[0];
}

export function mapBrightDataJob(job: BrightDataJob): InternshipSearchResult | null {
  const title = stringValue(job.title) ?? stringValue(job.job_title);
  const company =
    stringValue(job.company_name) ?? stringValue(job.employer_name) ?? stringValue(job.company);
  const applyUrl = brightDataApplyUrl(job);
  if (!title || !company || !applyUrl) return null;

  const salary = parseSalaryRange(job.detected_extensions?.salary ?? job.salary);
  const location = stringValue(job.location) ?? stringValue(job.job_location) ?? 'See posting';
  const description = stripHtml(job.description ?? job.snippet);

  return {
    id: stableId('Bright Data', job.job_id ?? applyUrl, title, company),
    title,
    company,
    location,
    description,
    applyUrl,
    postedAt: normalizePostingDate(job.detected_extensions?.posted_at ?? job.posted_at ?? job.date),
    salaryMin: salary.salaryMin,
    salaryMax: salary.salaryMax,
    modality: inferModality(`${title} ${location} ${description ?? ''}`),
    source: 'Bright Data',
  };
}

async function searchGoogleJobs(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  if (!process.env.SERPAPI_API_KEY) return [];

  const companyEntries = selectedCompanyEntries(company);
  const sites =
    companyEntries.length > 0
      ? companyEntries.flatMap((entry) => entry.domains)
      : BOARD_SEARCH_SITES;
  const boardQuery = `${normalizeQuery(query, company, season)} (${sites.map((site) => `site:${site}`).join(' OR ')})`;
  const params = new URLSearchParams({
    engine: 'google_jobs',
    api_key: process.env.SERPAPI_API_KEY,
    q: boardQuery,
    hl: 'en',
    gl: 'us',
    num: '20',
  });
  const providerLocation = providerLocationFilter(location);
  if (providerLocation) params.set('location', providerLocation);

  const data = await fetchJson<{ jobs_results?: SerpApiJob[] }>(
    `https://serpapi.com/search.json?${params.toString()}`,
  );

  return (data?.jobs_results ?? []).map((job) => {
    const salary = parseSalaryRange(job.detected_extensions?.salary);
    const applyUrl =
      job.related_links?.find((link) => link.link && /apply|job|career/i.test(link.text ?? ''))
        ?.link ??
      job.share_link ??
      `https://www.google.com/search?q=${encodeURIComponent(`${job.title ?? ''} ${job.company_name ?? ''}`)}`;

    return {
      id: stableId('Google Jobs', job.job_id ?? applyUrl, job.title ?? '', job.company_name ?? ''),
      title: job.title ?? 'Internship',
      company: job.company_name ?? 'Unknown company',
      location: job.location ?? location ?? 'United States',
      description: stripHtml([job.via, job.description].filter(Boolean).join(' - ')),
      applyUrl,
      salaryMin: salary.salaryMin,
      salaryMax: salary.salaryMax,
      postedAt: normalizePostingDate(job.detected_extensions?.posted_at),
      modality: inferModality(`${job.title ?? ''} ${job.location ?? ''} ${job.description ?? ''}`),
      source: 'Google Jobs',
    };
  });
}

async function searchJSearch(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  const apiKey = process.env.JSEARCH_API_KEY;
  if (!apiKey) return [];

  const locationQuery = providerLocationFilter(location) ?? 'United States';
  const params = new URLSearchParams({
    query: `${normalizeQuery(query, company, season)} in ${locationQuery}`,
    country: 'us',
    language: 'en',
    date_posted: 'month',
  });
  if (normalizeLocationText(location ?? '') === 'remote') {
    params.set('work_from_home', 'true');
  }

  try {
    const response = await withTimeout(
      fetch(`https://api.openwebninja.com/jsearch/search-v2?${params.toString()}`, {
        cache: 'force-cache',
        next: { revalidate: DAILY_REVALIDATE_SECONDS },
        headers: {
          accept: 'application/json',
          'x-api-key': apiKey,
        },
      }),
    );
    if (!response.ok) return [];
    const payload = (await response.json()) as { data?: JSearchJob[] };
    return (payload.data ?? [])
      .map(mapJSearchJob)
      .filter((job): job is InternshipSearchResult => Boolean(job));
  } catch {
    return [];
  }
}

function brightDataJobResults(payload: BrightDataSerpResponse): BrightDataJob[] {
  return [
    ...(payload.jobs ?? []),
    ...(payload.jobs_results ?? []),
    ...(payload.organic ?? []),
    ...(payload.organic_results ?? []),
  ];
}

async function searchBrightDataGoogleJobs(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  const apiKey = process.env.BRIGHTDATA_API_KEY;
  if (!apiKey) return [];

  const locationQuery = providerLocationFilter(location) ?? 'United States';
  const zone = process.env.BRIGHTDATA_SERP_ZONE || 'serp_api1';
  const searchUrl = new URL('https://www.google.com/search');
  searchUrl.searchParams.set('q', `${normalizeQuery(query, company, season)} in ${locationQuery}`);
  searchUrl.searchParams.set('ibp', 'htl;jobs');
  searchUrl.searchParams.set('hl', 'en');
  searchUrl.searchParams.set('gl', 'us');
  searchUrl.searchParams.set('brd_json', '1');

  try {
    const response = await withTimeout(
      fetch('https://api.brightdata.com/request', {
        method: 'POST',
        cache: 'force-cache',
        next: { revalidate: DAILY_REVALIDATE_SECONDS },
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          zone,
          url: searchUrl.toString(),
          format: 'json',
          data_format: 'parsed',
        }),
      }),
    );
    if (!response.ok) return [];
    const payload = (await response.json()) as BrightDataSerpResponse;
    return brightDataJobResults(payload)
      .map(mapBrightDataJob)
      .filter((job): job is InternshipSearchResult => Boolean(job));
  } catch {
    return [];
  }
}

function theirStackCountryCode(location?: string | null): string | null {
  if (!location?.trim()) return null;
  if (isUsLocationFilter(location) || stateAliasesForFilter(location).length > 0) return 'US';
  return null;
}

function stripSearchDecorators(query: string): string {
  return query
    .replace(/\b(internships?|interns?|co[\s-]?op|student|university|campus)\b/gi, ' ')
    .replace(/\b(summer|fall|spring|winter)\b/gi, ' ')
    .replace(/\b20\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function theirStackTitleTerms(query: string): string[] {
  if (!isFocusedRoleSearch(query)) return [];
  return uniqueNormalized([
    ...rolePriorityQueryVariants(query),
    ...queryVariants(query),
    ...roleMatchTermsFor(query),
    stripSearchDecorators(query),
  ])
    .map(stripSearchDecorators)
    .filter((term) => term && !isGenericInternshipQuery(term))
    .slice(0, 8);
}

export function mapTheirStackJob(job: TheirStackJob): InternshipSearchResult | null {
  const title = stringValue(job.job_title);
  const company = stringValue(job.company);
  const applyUrl = stringValue(job.final_url) ?? stringValue(job.url);
  if (!title || !company || !applyUrl) return null;

  const enhancedLocations = (job.locations ?? [])
    .map((location) => stringValue(location.display_name))
    .filter((location): location is string => Boolean(location));
  const location =
    stringValue(job.long_location) ??
    stringValue(job.location) ??
    stringValue(job.short_location) ??
    enhancedLocations.join('; ');
  const modality = job.remote
    ? 'remote'
    : job.hybrid
      ? 'hybrid'
      : inferModality(`${title} ${location ?? ''} ${job.description ?? ''}`);

  return {
    id: stableId('TheirStack', job.id ?? applyUrl, title, company),
    title,
    company,
    location: location || 'See posting',
    description: stripHtml(job.description),
    applyUrl,
    postedAt: normalizePostingDate(job.date_posted),
    salaryMin:
      typeof job.min_annual_salary_usd === 'number' ? job.min_annual_salary_usd : undefined,
    salaryMax:
      typeof job.max_annual_salary_usd === 'number' ? job.max_annual_salary_usd : undefined,
    modality,
    source: 'TheirStack',
  };
}

async function searchTheirStack(
  query: string,
  location?: string | null,
  company?: string | null,
): Promise<InternshipSearchResult[]> {
  const apiKey = process.env.THEIRSTACK_API_KEY;
  if (!apiKey) return [];

  const roleTerms = theirStackTitleTerms(query);
  const countryCode = theirStackCountryCode(location);
  const body: Record<string, unknown> = {
    posted_at_max_age_days: 45,
    is_closed: false,
    job_title_pattern_or: [
      '\\b(intern|internship|co[ -]?op|student researcher|summer analyst|summer associate)\\b',
    ],
    property_exists_and: ['final_url'],
    url_domain_not: ['linkedin.com', 'indeed.com'],
    limit: THEIRSTACK_RESULT_LIMIT,
    page: 0,
  };
  if (roleTerms.length > 0) body.job_title_or = roleTerms;
  if (company?.trim()) body.company_name_partial_match_or = [company.trim()];
  if (countryCode) body.job_country_code_or = [countryCode];
  if (normalizeLocationText(location ?? '') === 'remote') body.remote = true;

  try {
    const response = await withTimeout(
      fetch('https://api.theirstack.com/v1/jobs/search', {
        method: 'POST',
        cache: 'force-cache',
        next: { revalidate: DAILY_REVALIDATE_SECONDS },
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
    if (!response.ok) return [];
    const payload = (await response.json()) as { data?: TheirStackJob[] };
    return (payload.data ?? [])
      .map(mapTheirStackJob)
      .filter((job): job is InternshipSearchResult => Boolean(job));
  } catch {
    return [];
  }
}

async function searchWebResults(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  if (!process.env.SERPAPI_API_KEY) return [];

  const queryTerms = roleMatchTermsFor(query);
  const selected = selectedCompanyEntries(company);
  const sites =
    selected.length > 0 ? selected.flatMap((entry) => entry.domains) : BOARD_SEARCH_SITES;
  const siteQuery = sites
    .slice(0, selected.length > 0 ? 8 : 10)
    .map((site) => (site === 'edu' ? 'site:.edu' : `site:${site}`))
    .join(' OR ');
  const locationQuery = location ? ` ${location}` : '';
  const q = `${normalizeQuery(query, company, season)}${locationQuery} (internship OR intern OR co-op) (${siteQuery})`;
  const params = new URLSearchParams({
    engine: 'google',
    api_key: process.env.SERPAPI_API_KEY,
    q,
    num: '20',
    hl: 'en',
    gl: 'us',
  });

  const data = await fetchJson<{ organic_results?: SerpOrganicResult[] }>(
    `https://serpapi.com/search.json?${params.toString()}`,
  );
  const mapped: Array<InternshipSearchResult | null> = (data?.organic_results ?? []).map(
    (result) => {
      const applyUrl = result.link;
      const title = result.title;
      if (!applyUrl || !title) return null;
      const description = stripHtml(result.snippet) ?? `Found from public web search.`;
      const inferredCompany =
        company?.trim() ||
        inferEmployerFromUrl(applyUrl) ||
        result.source ||
        result.displayed_link ||
        'Unknown company';
      return {
        id: stableId('Web Search', applyUrl, title, inferredCompany),
        title,
        company: inferredCompany,
        location: location ?? 'See posting',
        description,
        applyUrl,
        postedAt: null,
        modality: inferModality(`${title} ${description}`),
        source: 'Web Search' as const,
      };
    },
  );

  return mapped
    .filter((job): job is InternshipSearchResult => job !== null)
    .filter((job) => {
      const haystack = normalizeText(`${job.title} ${job.description ?? ''} ${job.applyUrl}`);
      const roleMatches = queryTerms.length === 0 || containsRoleSignal(haystack, queryTerms);
      const companyMatches = matchesCompanyResult(job, company);
      return (
        hasInternshipSignal(haystack) && roleMatches && companyMatches && isActionablePosting(job)
      );
    });
}

function shouldSearchSocialWeb(query: string, company?: string | null): boolean {
  return Boolean(company?.trim()) || isFocusedRoleSearch(query);
}

function socialWebSearchQuery(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): string {
  const locationQuery = location ? ` ${location}` : '';
  const siteQuery = SOCIAL_WEB_SEARCH_SITES.map((site) => `site:${site}`).join(' OR ');
  return `${normalizeQuery(query, company, season)}${locationQuery} (internship OR intern OR co-op OR "summer analyst" OR "summer associate") (apply OR hiring OR "applications open" OR "now open" OR recruiting OR job OR position) (${siteQuery})`;
}

function mapSocialWebResult(
  result: SocialOrganicResult,
  location?: string | null,
  company?: string | null,
): InternshipSearchResult | null {
  const applyUrl = result.link ?? result.url;
  const title = result.title;
  if (!applyUrl || !title) return null;
  const description = stripHtml(result.snippet ?? result.description) ?? 'Found on the public web.';
  const inferredCompany =
    company?.trim() ||
    inferEmployerFromUrl(applyUrl) ||
    result.source ||
    result.displayed_link ||
    'Public web';
  return {
    id: stableId('Social Web', applyUrl, title, inferredCompany),
    title,
    company: inferredCompany,
    location: location ?? 'See posting',
    description,
    applyUrl,
    postedAt: normalizePostingDate(result.date),
    modality: inferModality(`${title} ${description}`),
    source: 'Social Web',
  };
}

function socialWebResultMatches(
  job: InternshipSearchResult,
  queryTerms: string[],
  company?: string | null,
): boolean {
  const haystack = normalizeText(`${job.title} ${job.description ?? ''} ${job.applyUrl}`);
  const roleMatches = queryTerms.length === 0 || containsRoleSignal(haystack, queryTerms);
  const companyMatches = matchesCompanyResult(job, company);
  let socialListing = hasSocialListingSignal(haystack);
  try {
    const url = new URL(job.applyUrl);
    socialListing = socialListing || isSocialJobUrl(url);
  } catch {
    socialListing = false;
  }
  return (
    hasInternshipSignal(haystack) &&
    socialListing &&
    roleMatches &&
    companyMatches &&
    isActionablePosting(job)
  );
}

async function searchSerpApiSocialWebResults(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  if (!process.env.SERPAPI_API_KEY) return [];

  const params = new URLSearchParams({
    engine: 'google',
    api_key: process.env.SERPAPI_API_KEY,
    q: socialWebSearchQuery(query, location, company, season),
    num: '20',
    hl: 'en',
    gl: 'us',
  });

  const data = await fetchJson<{ organic_results?: SerpOrganicResult[] }>(
    `https://serpapi.com/search.json?${params.toString()}`,
  );
  const queryTerms = roleMatchTermsFor(query);
  return (data?.organic_results ?? [])
    .map((result) => mapSocialWebResult(result, location, company))
    .filter((job): job is InternshipSearchResult => Boolean(job))
    .filter((job) => socialWebResultMatches(job, queryTerms, company));
}

function brightDataOrganicResults(payload: BrightDataSerpResponse): SocialOrganicResult[] {
  return [...(payload.organic ?? []), ...(payload.organic_results ?? [])];
}

async function searchBrightDataSocialWebResults(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  const apiKey = process.env.BRIGHTDATA_API_KEY;
  if (!apiKey) return [];

  const zone = process.env.BRIGHTDATA_SERP_ZONE || 'serp_api1';
  const searchUrl = new URL('https://www.google.com/search');
  searchUrl.searchParams.set('q', socialWebSearchQuery(query, location, company, season));
  searchUrl.searchParams.set('hl', 'en');
  searchUrl.searchParams.set('gl', 'us');

  try {
    const response = await withTimeout(
      fetch('https://api.brightdata.com/request', {
        method: 'POST',
        cache: 'force-cache',
        next: { revalidate: DAILY_REVALIDATE_SECONDS },
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          zone,
          url: searchUrl.toString(),
          format: 'json',
          data_format: 'parsed',
        }),
      }),
    );
    if (!response.ok) return [];
    const payload = (await response.json()) as BrightDataSerpResponse;
    const queryTerms = roleMatchTermsFor(query);
    return brightDataOrganicResults(payload)
      .map((result) => mapSocialWebResult(result, location, company))
      .filter((job): job is InternshipSearchResult => Boolean(job))
      .filter((job) => socialWebResultMatches(job, queryTerms, company));
  } catch {
    return [];
  }
}

async function searchSocialWebResults(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  if (!shouldSearchSocialWeb(query, company)) return [];
  const serpResults = await searchSerpApiSocialWebResults(query, location, company, season);
  return serpResults.length > 0
    ? serpResults
    : searchBrightDataSocialWebResults(query, location, company, season);
}

function smartRecruitersLocation(posting: SmartRecruitersPosting): string {
  const location = posting.location;
  if (!location) return 'See posting';
  return (
    [
      location.city,
      location.region,
      location.country?.toUpperCase(),
      location.remote ? 'Remote' : undefined,
    ]
      .filter(Boolean)
      .join(', ') || 'See posting'
  );
}

function smartRecruitersDescription(posting: SmartRecruitersPostingDetails): string | undefined {
  const sections = posting.jobAd?.sections;
  if (!sections) {
    return stripHtml(
      [
        posting.department?.label,
        posting.function?.label,
        posting.typeOfEmployment?.label,
        posting.experienceLevel?.label,
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
  return stripHtml(
    Object.values(sections)
      .map((section) => `${section.title ?? ''} ${section.text ?? ''}`)
      .join(' '),
  );
}

async function searchSmartRecruitersBoard(
  companyIdentifier: string,
  companyName: string,
  query: string,
): Promise<InternshipSearchResult[]> {
  const listUrls = uniqueNormalized([
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyIdentifier)}/postings?limit=100`,
    ...internshipFocusedQueryVariants(query)
      .slice(0, 3)
      .map(
        (variant) =>
          `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyIdentifier)}/postings?limit=100&q=${encodeURIComponent(normalizeQuery(variant))}`,
      ),
  ]);
  const lists = await Promise.allSettled(
    listUrls.map((url) => fetchJson<{ content?: SmartRecruitersPosting[] }>(url)),
  );
  const postings = lists.flatMap((result) =>
    result.status === 'fulfilled' ? (result.value?.content ?? []) : [],
  );
  const uniquePostings = new Map<string, SmartRecruitersPosting>();
  for (const posting of postings) {
    const id = posting.id ?? posting.uuid;
    if (id) uniquePostings.set(id, posting);
  }

  const details = await Promise.allSettled(
    [...uniquePostings.values()].slice(0, 40).map((posting) => {
      const id = posting.id ?? posting.uuid;
      const detailUrl =
        posting.ref ??
        (id
          ? `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyIdentifier)}/postings/${encodeURIComponent(id)}`
          : null);
      return detailUrl
        ? fetchJson<SmartRecruitersPostingDetails>(detailUrl)
        : Promise.resolve(null);
    }),
  );

  return details
    .flatMap((result) => (result.status === 'fulfilled' && result.value ? [result.value] : []))
    .map((posting) => {
      const title = posting.name ?? `${companyName} internship`;
      const id = posting.id ?? posting.uuid ?? title;
      const description = smartRecruitersDescription(posting);
      const applyUrl =
        posting.applyUrl ??
        `https://jobs.smartrecruiters.com/${encodeURIComponent(companyIdentifier)}/${encodeURIComponent(String(id))}`;
      const location = smartRecruitersLocation(posting);
      return {
        id: stableId('SmartRecruiters', id, title, companyName),
        title,
        company: posting.company?.name ?? companyName,
        location,
        description,
        applyUrl,
        postedAt: normalizePostingDate(posting.releasedDate),
        modality: inferModality(`${title} ${location} ${description ?? ''}`),
        source: 'SmartRecruiters' as const,
      };
    });
}

async function searchAmazonCompanyJobs(
  query: string,
  entry: CompanyDirectoryEntry,
): Promise<InternshipSearchResult[]> {
  const tasks = internshipFocusedQueryVariants(query)
    .slice(0, 5)
    .map((variant) => {
      const params = new URLSearchParams({
        base_query: normalizeQuery(variant),
        offset: '0',
        result_limit: '25',
      });
      return fetchJson<{ jobs?: AmazonJob[] }>(
        `https://www.amazon.jobs/en/search.json?${params.toString()}`,
      );
    });
  const settled = await Promise.allSettled(tasks);
  const jobs = settled.flatMap((result) =>
    result.status === 'fulfilled' ? (result.value?.jobs ?? []) : [],
  );

  return jobs.map((job) => {
    const title = job.title ?? 'Amazon internship';
    const applyUrl = job.job_path
      ? (toAbsoluteUrl(job.job_path, 'https://www.amazon.jobs') ??
        `https://www.amazon.jobs${job.job_path}`)
      : (job.url_next_step ?? entry.careerUrl);
    const location =
      job.normalized_location ??
      job.location ??
      [job.city, job.state, job.country_code].filter(Boolean).join(', ') ??
      'See posting';
    const description = stripHtml(
      [job.description_short, job.description, job.basic_qualifications].filter(Boolean).join(' '),
    );

    return {
      id: stableId('Company Site', job.id_icims ?? job.id ?? applyUrl, title, entry.name),
      title,
      company: entry.name,
      location: location || 'See posting',
      description,
      applyUrl,
      postedAt: normalizePostingDate(job.posted_date),
      modality: inferModality(`${title} ${location} ${description ?? ''}`),
      source: 'Company Site',
    };
  });
}

export function inferEmployerFromUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.replace(/^www\./, '').toLowerCase();
    const configuredCompany = COMPANY_DIRECTORY.find((entry) => {
      if (entry.workday?.host.toLowerCase() === hostname) return true;
      return entry.domains.some((domain) => {
        const [domainHost = '', ...pathParts] = domain.toLowerCase().split('/');
        const hostMatches = hostname === domainHost || hostname.endsWith(`.${domainHost}`);
        if (!hostMatches) return false;
        const domainPath = `/${pathParts.filter(Boolean).join('/')}`;
        return domainPath === '/' || url.pathname.toLowerCase().startsWith(domainPath);
      });
    });
    if (configuredCompany) return configuredCompany.name;

    const workdayTenant = hostname.match(/^([a-z0-9_-]+)\.wd\d+\.myworkdayjobs\.com$/i)?.[1];
    const sharedBoardTenant =
      hostname === 'jobs.ashbyhq.com' || hostname === 'jobs.lever.co'
        ? url.pathname.split('/').filter(Boolean)[0]
        : null;
    const tenant = workdayTenant ?? sharedBoardTenant;
    if (!tenant) return null;
    return tenant
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
      .join(' ');
  } catch {
    return null;
  }
}

function splitCombinedSetCookie(value: string): string[] {
  return value.split(/,(?=\s*[^;,=\s]+=)/g).map((cookie) => cookie.trim());
}

function cookieHeader(setCookie: string[]): string | undefined {
  const cookies = setCookie.map((cookie) => cookie.split(';')[0]).filter(Boolean);
  return cookies.length > 0 ? cookies.join('; ') : undefined;
}

function nodeSetCookieValues(headers: IncomingHttpHeaders): string[] {
  const setCookie = headers['set-cookie'];
  if (Array.isArray(setCookie)) return setCookie;
  return setCookie ? splitCombinedSetCookie(setCookie) : [];
}

function requestText(
  url: string,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string | number>;
    body?: string;
  } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text,
          });
        });
      },
    );

    req.setTimeout(SOURCE_TIMEOUT_MS, () => {
      req.destroy(new Error('Search source timed out'));
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function postWorkdayJson<T>(
  url: string,
  body: unknown,
  cookie?: string,
  referer?: string,
): Promise<T | null> {
  const payload = JSON.stringify(body);
  try {
    const response = await requestText(url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        'user-agent': 'Mozilla/5.0',
        ...(cookie ? { cookie } : {}),
        ...(referer ? { referer } : {}),
      },
      body: payload,
    });
    if (response.status < 200 || response.status >= 300) return null;
    return JSON.parse(response.text) as T;
  } catch {
    return null;
  }
}

async function getWorkdayJson<T>(
  url: string,
  cookie?: string,
  referer?: string,
): Promise<T | null> {
  try {
    const response = await requestText(url, {
      headers: {
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0',
        ...(cookie ? { cookie } : {}),
        ...(referer ? { referer } : {}),
      },
    });
    if (response.status < 200 || response.status >= 300) return null;
    return JSON.parse(response.text) as T;
  } catch {
    return null;
  }
}

function isProductManagementQuery(query: string): boolean {
  const normalized = normalizeText(query);
  return (
    normalized === 'product' ||
    normalized === 'pm' ||
    normalized === 'product mgmt' ||
    normalized.includes('product management') ||
    normalized.includes('product manager') ||
    /\bproduct\s+(managemt|mangement|mgmt)\b/.test(normalized)
  );
}

function matchesRequestedRole(query: string, text: string): boolean {
  const normalized = normalizeText(text);
  if (isProductManagementQuery(query)) {
    const negativeProductRoles = [
      'product design',
      'product designer',
      'ux designer',
      'ui designer',
      'product marketing',
      'integrated product marketing',
      'product support',
    ];
    const explicitProductManagementTerms = [
      'product management',
      'associate product manager',
      'technical product manager',
      'product owner',
      'product strategy',
      'product roadmap',
      'product operations',
      'apm intern',
      'apm internship',
      'apm program',
    ];
    const productManagerTerms = ['product manager'];
    const productManagementContext = [
      'roadmap',
      'customer research',
      'user research',
      'requirements',
      'prioritization',
      'prioritize',
      'backlog',
      'stakeholder',
      'go to market',
      'market analysis',
      'product lifecycle',
      'product discovery',
    ];
    const hasNegativeProductRole = negativeProductRoles.some((term) =>
      includesNormalizedTerm(normalized, term),
    );
    const hasExplicitPmSignal = explicitProductManagementTerms.some((term) =>
      includesNormalizedTerm(normalized, term),
    );
    if (hasNegativeProductRole && !hasExplicitPmSignal) return false;
    if (
      hasExplicitPmSignal ||
      productManagerTerms.some((term) => includesNormalizedTerm(normalized, term))
    ) {
      return true;
    }

    const hasProductInternTitle =
      /\bproduct\b.{0,45}\bintern(ship)?\b/.test(normalized) ||
      /\bintern(ship)?\b.{0,45}\bproduct\b/.test(normalized);
    const hasProductManagementContext = productManagementContext.some((term) =>
      includesNormalizedTerm(normalized, term),
    );
    const hasProductSignal = includesNormalizedTerm(normalized, 'product');
    const hasProductAnalystTitle =
      /\bproduct\s+(analyst|strategy|operations|development)\b.{0,45}\bintern(ship)?\b/.test(
        normalized,
      ) ||
      /\bintern(ship)?\b.{0,45}\bproduct\s+(analyst|strategy|operations|development)\b/.test(
        normalized,
      );

    return (
      hasProductInternTitle ||
      hasProductAnalystTitle ||
      (hasProductSignal && hasProductManagementContext && hasInternshipSignal(normalized))
    );
  }

  const roleTerms = roleMatchTermsFor(query);
  return roleTerms.length === 0 || containsRoleSignal(normalized, roleTerms);
}

export function normalizeWorkdayPostedAt(job: { postedOn?: string }): string | null {
  return normalizePostingDate(job.postedOn);
}

export function workdayJobMatchesSearch(
  query: string,
  job: WorkdayJob,
  detail?: WorkdayJobPostingInfo | null,
): boolean {
  const title = detail?.title ?? job.title ?? '';
  const description = stripHtml(detail?.jobDescription) ?? '';
  const applyUrl = job.externalPath ?? '';
  const internshipResult: InternshipSearchResult = {
    id: 'workday-validation',
    title,
    company: 'Workday employer',
    location: detail?.location ?? job.locationsText ?? 'See posting',
    description,
    applyUrl: applyUrl || 'https://example.com/job/workday-listing',
    postedAt: normalizeWorkdayPostedAt(job),
    source: 'Company Site',
  };

  return (
    hasExplicitInternshipListingSignal(internshipResult) &&
    matchesRequestedRole(query, `${title} ${description}`)
  );
}

function workdaySearchVariants(query: string): string[] {
  const roleOnly = stripSearchDecorators(query);

  return uniqueNormalized([
    roleOnly,
    ...rolePriorityQueryVariants(roleOnly || query),
    ...queryVariants(roleOnly || query),
    'intern',
    'internship',
    'co-op',
  ]).slice(0, 8);
}

function workdayDetailUrl(job: WorkdayJob, entry: CompanyDirectoryEntry): string | null {
  if (!entry.workday || !job.externalPath) return null;
  return `https://${entry.workday.host}/wday/cxs/${entry.workday.tenant}/${entry.workday.site}${job.externalPath}`;
}

async function searchWorkdayCompanyJobs(
  query: string,
  entry: CompanyDirectoryEntry,
  fullCompanyScan = false,
): Promise<InternshipSearchResult[]> {
  if (!entry.workday) return [];

  const url = `https://${entry.workday.host}/wday/cxs/${entry.workday.tenant}/${entry.workday.site}/jobs`;
  const sessionUrl = `https://${entry.workday.host}/${entry.workday.site}`;
  const session = await requestText(sessionUrl, {
    headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0' },
  }).catch(() => null);
  const cookie = session ? cookieHeader(nodeSetCookieValues(session.headers)) : undefined;
  const pageCount = fullCompanyScan ? 4 : 2;
  const searches = workdaySearchVariants(query).flatMap((variant) =>
    Array.from({ length: pageCount }, (_, page) =>
      postWorkdayJson<{ jobPostings?: WorkdayJob[] }>(
        url,
        {
          appliedFacets: {},
          limit: 20,
          offset: page * 20,
          searchText: variant,
        },
        cookie,
        sessionUrl,
      ),
    ),
  );
  const searchResults = await Promise.allSettled(searches);
  const uniqueJobs = new Map<string, WorkdayJob>();
  for (const result of searchResults) {
    if (result.status !== 'fulfilled') continue;
    for (const job of result.value?.jobPostings ?? []) {
      const key = job.externalPath ?? `${job.title ?? ''}|${job.locationsText ?? ''}`;
      if (key) uniqueJobs.set(key, job);
    }
  }

  const internshipCandidates = [...uniqueJobs.values()].filter((job) =>
    hasExplicitInternshipListingSignal({
      id: 'workday-candidate',
      title: job.title ?? '',
      company: entry.name,
      location: job.locationsText ?? 'See posting',
      applyUrl: job.externalPath ?? entry.careerUrl,
      postedAt: normalizePostingDate(job.postedOn),
      source: 'Company Site',
    }),
  );
  const details = await Promise.allSettled(
    internshipCandidates.slice(0, fullCompanyScan ? 80 : 40).map((job) => {
      const detailUrl = workdayDetailUrl(job, entry);
      return detailUrl
        ? getWorkdayJson<{ jobPostingInfo?: WorkdayJobPostingInfo }>(detailUrl, cookie, sessionUrl)
        : Promise.resolve(null);
    }),
  );

  return internshipCandidates.flatMap((job, index) => {
    const detailResult = details[index];
    const detail =
      detailResult?.status === 'fulfilled' ? detailResult.value?.jobPostingInfo : undefined;
    if (!workdayJobMatchesSearch(query, job, detail)) return [];

    const title = detail?.title ?? job.title ?? `${entry.name} internship`;
    const applyUrl = job.externalPath
      ? `https://${entry.workday?.host}/${entry.workday?.site}${job.externalPath}`
      : entry.careerUrl;
    const location =
      [detail?.location, ...(detail?.additionalLocations ?? [])].filter(Boolean).join('; ') ||
      job.locationsText ||
      'See posting';
    const description =
      stripHtml(detail?.jobDescription) ?? job.timeType ?? `Found on ${entry.name}'s careers site.`;
    const salary = parseSalaryRange(description);

    return [
      {
        id: stableId(
          'Company Site',
          detail?.jobReqId ?? job.externalPath ?? title,
          title,
          entry.name,
        ),
        title,
        company: entry.name,
        location,
        description,
        salaryMin: salary.salaryMin,
        salaryMax: salary.salaryMax,
        applyUrl,
        postedAt: normalizeWorkdayPostedAt(job),
        modality: inferModality(`${title} ${location} ${description}`),
        source: 'Company Site' as const,
      },
    ];
  });
}

async function discoverWorkdayConfig(
  entry: CompanyDirectoryEntry,
): Promise<CompanyDirectoryEntry['workday'] | null> {
  const seedUrls = [entry.careerUrl, ...(entry.searchUrls?.slice(0, 3) ?? [])];
  for (const seedUrl of seedUrls) {
    const html = await fetchText(seedUrl);
    if (!html) continue;

    const matches = html.matchAll(
      /https?:\/\/([a-z0-9-]+\.wd\d+\.myworkdayjobs\.com)\/([^"' <>)]+)/gi,
    );
    for (const match of matches) {
      const host = match[1];
      const rawPath = match[2] ?? '';
      if (!host || !rawPath) continue;

      const tenant = host.split('.')[0];
      const pathOnly = rawPath.split(/[?#]/)[0] ?? '';
      const site = pathOnly
        .split('/')
        .filter(Boolean)
        .find((segment) => !/^[a-z]{2}-[A-Z]{2}$/.test(segment) && segment.toLowerCase() !== 'job');
      if (tenant && site) {
        return { host, tenant, site };
      }
    }
  }

  return null;
}

async function searchKnownOrDiscoveredWorkdayCompanyJobs(
  query: string,
  entry: CompanyDirectoryEntry,
): Promise<InternshipSearchResult[]> {
  if (entry.workday) return searchWorkdayCompanyJobs(query, entry, true);
  const workday = await discoverWorkdayConfig(entry);
  return workday ? searchWorkdayCompanyJobs(query, { ...entry, workday }, true) : [];
}

function eightfoldApplyUrl(job: EightfoldJob, entry: CompanyDirectoryEntry): string {
  const configuredBase = entry.eightfold?.baseUrl ?? entry.careerUrl;
  const path =
    job.canonicalPositionUrl ?? job.positionUrl ?? (job.id ? `/careers/job/${job.id}` : '');
  if (!path) return entry.careerUrl;
  return toAbsoluteUrl(path, configuredBase) ?? entry.careerUrl;
}

function mapEightfoldJob(
  job: EightfoldJob,
  entry: CompanyDirectoryEntry,
): InternshipSearchResult | null {
  const title = job.name ?? job.title;
  const id = job.id ?? job.displayJobId ?? title;
  if (!title || !id) return null;

  const location =
    [...(job.locations ?? []), ...(job.standardizedLocations ?? [])]
      .filter(Boolean)
      .slice(0, 3)
      .join('; ') || 'See posting';
  const description =
    stripHtml(job.jobDescription) ?? job.department ?? `Found on ${entry.name}'s careers site.`;
  const applyUrl = eightfoldApplyUrl(job, entry);

  return {
    id: stableId('Company Site', id, title, entry.name),
    title,
    company: entry.name,
    location,
    description,
    applyUrl,
    postedAt: normalizeUnixPostingDate(job.postedTs ?? job.creationTs),
    modality: inferModality(`${title} ${location} ${job.workLocationOption ?? ''}`),
    source: 'Company Site',
  };
}

async function searchEightfoldCompanyJobs(
  query: string,
  entry: CompanyDirectoryEntry,
  maxPages = 1,
): Promise<InternshipSearchResult[]> {
  if (!entry.eightfold) return [];

  const jobs: EightfoldJob[] = [];
  for (const variant of internshipFocusedQueryVariants(query).slice(0, 5)) {
    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({
        domain: entry.eightfold.domain,
        start: String(page * 10),
      });

      let url: string;
      if (entry.eightfold.api === 'pcsx') {
        params.set('query', normalizeQuery(variant));
        params.set('location', '');
        url = `${entry.eightfold.baseUrl}/api/pcsx/search?${params.toString()}`;
      } else {
        params.set('hl', 'en');
        params.set('query', normalizeQuery(variant));
        url = `${entry.eightfold.baseUrl}/api/apply/v2/jobs?${params.toString()}`;
      }

      const data = await fetchJson<{
        data?: { positions?: EightfoldJob[] };
        positions?: EightfoldJob[];
      }>(url, false);
      const pageJobs = data?.data?.positions ?? data?.positions ?? [];
      jobs.push(...pageJobs);
      if (pageJobs.length < 10) break;
    }
  }

  return jobs
    .map((job) => mapEightfoldJob(job, entry))
    .filter((job): job is InternshipSearchResult => Boolean(job));
}

async function searchCompanyDirectFeeds(
  query: string,
  company?: string | null,
): Promise<InternshipSearchResult[]> {
  const selected = selectedCompanyEntries(company);
  const directEntries = (selected.length > 0 ? selected : COMPANY_DIRECTORY).filter(
    (entry) =>
      matchesCompanyEntry(entry, 'Amazon') ||
      Boolean(entry.workday) ||
      Boolean(entry.eightfold) ||
      Boolean(entry.smartRecruiters),
  );
  const discoveryEntries = selected.filter((entry) => !entry.workday);
  const fullCompanyScan = selected.length > 0;
  const tasks = directEntries.flatMap((entry) => [
    ...(matchesCompanyEntry(entry, 'Amazon') ? [searchAmazonCompanyJobs(query, entry)] : []),
    ...(entry.workday ? [searchWorkdayCompanyJobs(query, entry, fullCompanyScan)] : []),
    ...(entry.eightfold ? [searchEightfoldCompanyJobs(query, entry, fullCompanyScan ? 4 : 1)] : []),
    ...(entry.smartRecruiters
      ? [searchSmartRecruitersBoard(entry.smartRecruiters, entry.name, query)]
      : []),
  ]);
  tasks.push(
    ...discoveryEntries.map((entry) => searchKnownOrDiscoveredWorkdayCompanyJobs(query, entry)),
  );
  const settled = await Promise.allSettled(tasks);
  return settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
}

async function searchCompanyBoards(company?: string | null): Promise<InternshipSearchResult[]> {
  const entries = selectedCompanyEntries(company);
  const pool =
    entries.length > 0
      ? entries
      : COMPANY_DIRECTORY.filter((entry) => entry.greenhouse || entry.lever || entry.ashby);
  const tasks = pool.flatMap((entry) => [
    ...(entry.greenhouse ? [searchGreenhouseBoard(entry.greenhouse, entry.name)] : []),
    ...(entry.lever ? [searchLeverBoard(entry.lever, entry.name)] : []),
    ...(entry.ashby ? [searchAshbyBoard(entry.ashby, entry.name)] : []),
  ]);
  const settled = await Promise.allSettled(tasks);
  return settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
}

async function searchCompanySitePages(
  query: string,
  company?: string | null,
): Promise<InternshipSearchResult[]> {
  const queryTerms = roleMatchTermsFor(query);
  const selected = selectedCompanyEntries(company);
  const pool =
    selected.length > 0
      ? selected.slice(0, COMPANY_SITE_CRAWL_LIMIT)
      : company?.trim()
        ? []
        : companyEntriesForRoleDiscovery(query);
  if (pool.length === 0) return [];
  const seedLimit =
    selected.length > 0 ? COMPANY_SITE_SELECTED_LIMIT : COMPANY_SITE_ROLE_DISCOVERY_SEED_LIMIT;
  const tasks = pool.flatMap((entry) =>
    companySiteSeedUrls(entry, query, seedLimit).map(async (pageUrl) => {
      const html = await fetchText(pageUrl);
      if (!html) return [];
      const isGooglePage = matchesCompanyEntry(entry, 'Google');
      return [
        ...extractGoogleCareerResults(html, pageUrl, entry),
        ...extractEmbeddedCompanyResults(html, entry),
        ...extractStructuredJobResults(html, pageUrl, entry),
        ...(isGooglePage ? [] : extractCompanySiteResults(html, pageUrl, entry, queryTerms)),
      ];
    }),
  );

  const settled = await Promise.allSettled(tasks);
  return settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
}

function companySitemapOrigins(entry: CompanyDirectoryEntry): string[] {
  const origins = new Set<string>();
  try {
    origins.add(new URL(entry.careerUrl).origin);
  } catch {
    // Ignore invalid configured URLs.
  }
  for (const domain of entry.domains) {
    const host = domain.split('/')[0];
    if (!host || host.includes('*')) continue;
    try {
      origins.add(new URL(`https://${host}`).origin);
    } catch {
      // Ignore invalid domain fragments.
    }
  }
  return [...origins];
}

async function sitemapLocs(origin: string): Promise<string[]> {
  const sitemap = await fetchText(`${origin}/sitemap.xml`);
  if (!sitemap) return [];

  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((match) =>
    decodeHtml(match[1] ?? ''),
  );
  const nestedSitemaps = locs.filter((url) => /\.xml(?:$|[?#])/i.test(url)).slice(0, 3);
  if (nestedSitemaps.length === 0) return locs;

  const nested = await Promise.allSettled(nestedSitemaps.map((url) => fetchText(url)));
  return nested.flatMap((result) => {
    if (result.status !== 'fulfilled' || !result.value) return [];
    return [...result.value.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((match) =>
      decodeHtml(match[1] ?? ''),
    );
  });
}

async function searchCompanySitemapPages(
  query: string,
  company?: string | null,
): Promise<InternshipSearchResult[]> {
  const selected = selectedCompanyEntries(company);
  if (selected.length === 0) return [];

  const queryTerms = roleMatchTermsFor(query);
  const tasks = selected.flatMap(async (entry) => {
    const locs = (
      await Promise.allSettled(companySitemapOrigins(entry).map((origin) => sitemapLocs(origin)))
    ).flatMap((result) => (result.status === 'fulfilled' ? result.value : []));

    const urls = locs
      .filter((url) => {
        const normalized = normalizeText(decodeURIComponent(url));
        return hasInternshipSignal(normalized) && containsRoleSignal(normalized, queryTerms);
      })
      .slice(0, 5);

    const pageResults = await Promise.allSettled(
      urls.map(async (url) => {
        const html = await fetchText(url);
        if (!html) return [];
        const googleDetail = extractGoogleDetailResult(html, url, entry);
        if (googleDetail) return [googleDetail];
        return [
          ...extractGoogleCareerResults(html, url, entry),
          ...extractEmbeddedCompanyResults(html, entry),
          ...extractStructuredJobResults(html, url, entry),
          ...extractCompanySiteResults(html, url, entry, queryTerms),
        ];
      }),
    );

    return pageResults.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  });

  const settled = await Promise.allSettled(tasks);
  return settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
}

function scoreAndFilterResults(
  raw: InternshipSearchResult[],
  options: SearchOptions,
  effectiveQuery: string,
  queryTerms: string[],
  profileSignals: ProfileSignal[],
  profileLocations: string[],
): ScoredInternshipSearchResult[] {
  return raw
    .filter((result) => result.title && result.company && result.applyUrl)
    .filter((result) => !usesTemporarilyDisabledHost(result))
    .filter((result) =>
      matchesSearchLocationPolicy(
        result.location,
        { location: options.location, includeNonUs: options.includeNonUs },
        result.modality,
      ),
    )
    .filter((result) => matchesCompanyResult(result, options.company))
    .filter(
      (result) =>
        (!isFocusedRoleSearch(effectiveQuery) && !shouldRequireRoleRelevance(result)) ||
        isRelevantToSearch(result, effectiveQuery, queryTerms, options.company),
    )
    .map((result) => ({
      ...result,
      seasonMatch: seasonSignalForResult(result),
      fitReasons: fitReasonsForResult(result, profileSignals, options.profile),
      matchScore: scoreResult(result, queryTerms, {
        location: options.location,
        company: options.company,
        season: options.season,
        profileSignals,
        profileLocations,
      }),
    }))
    .filter(
      (result) =>
        result.matchScore >= 28 &&
        isInternshipFocused(result) &&
        isActionablePosting(result) &&
        !isStaleInternshipResult(result),
    );
}

export async function searchInternships(options: SearchOptions): Promise<InternshipSearchResult[]> {
  const effectiveQuery = options.query.trim() || 'internship';
  const providerQuery = queryWithSeason(effectiveQuery, options.season);
  const providerQueries = generalQueryVariants(effectiveQuery, options.season);
  const primaryProviderQuery = providerQueries[0] ?? providerQuery;
  const providerLocation = effectiveProviderLocation(options);
  const jSearchQueries = providerQueries.slice(
    0,
    providerQueryLimit(effectiveQuery, options.company),
  );
  const queryTerms = termsFor(effectiveQuery);
  const profileSignals = profileSignalsFor(options.profile);
  const profileLocations = profileLocationTerms(options.profile);
  const settled = await Promise.allSettled([
    searchCompanyDirectFeeds(primaryProviderQuery, options.company),
    searchCompanyBoards(options.company),
    searchCompanySitePages(primaryProviderQuery, options.company),
    searchCompanySitemapPages(primaryProviderQuery, options.company),
    ...providerQueries
      .slice(0, 2)
      .map((query) => searchGoogleJobs(query, providerLocation, options.company, options.season)),
    ...jSearchQueries.map((query) =>
      searchJSearch(query, providerLocation, options.company, options.season),
    ),
    searchBrightDataGoogleJobs(
      primaryProviderQuery,
      providerLocation,
      options.company,
      options.season,
    ),
    ...providerQueries
      .slice(0, 2)
      .map((query) => searchAdzuna(query, providerLocation, options.company, options.season)),
    searchSocialWebResults(effectiveQuery, providerLocation, options.company, options.season),
    searchWebResults(effectiveQuery, providerLocation, options.company, options.season),
  ]);

  let raw = settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  let scored = scoreAndFilterResults(
    raw,
    options,
    effectiveQuery,
    queryTerms,
    profileSignals,
    profileLocations,
  );

  if (shouldUseTheirStackBoost(effectiveQuery, options.company, scored.length)) {
    const theirStackResults = await searchTheirStack(
      effectiveQuery,
      providerLocation,
      options.company,
    );
    if (theirStackResults.length > 0) {
      raw = [...raw, ...theirStackResults];
      scored = scoreAndFilterResults(
        raw,
        options,
        effectiveQuery,
        queryTerms,
        profileSignals,
        profileLocations,
      );
    }
  }

  const deduped = dedupe(scored);

  const sorted = sortResults(deduped, options.sort);
  return typeof options.limit === 'number' ? sorted.slice(0, options.limit) : sorted;
}
