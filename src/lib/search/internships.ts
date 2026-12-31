import 'server-only';
import type { IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { loadCoawpListings } from '@/lib/search/coawp-listings';
import { COMPANY_DIRECTORY, type CompanyDirectoryEntry } from '@/lib/search/company-directory';
import type { CuratedListing, CuratedLoad } from '@/lib/search/curated-list';
import { canonicalPostingUrl, postingIdentifierQuery } from '@/lib/search/posting-url';
import { createTtlCache, type TtlCache } from '@/lib/search/result-cache';
import {
  normalizePostingDate,
  normalizeUnixPostingDate,
  postingDateTimestamp,
} from '@/lib/search/result-normalization';
import { normalizeProviderPeriod, parseSalaryText, type SalaryPeriod } from '@/lib/search/salary';
import { loadSimplifyListings } from '@/lib/search/simplify-listings';
import {
  createSearchRun,
  failureKindForError,
  failureKindForStatus,
  markSourceNotConfigured,
  markSourceUsed,
  noteSource,
  providerSecret,
  recordFailure,
  redactProviderMessage,
  remainingRunTime,
  runLimited,
  runSource,
  type SearchOutcome,
  type SourceDiagnostic,
  summarizeDiagnostics,
  trackedFetchJson,
  trackedFetchText,
  withSearchRun,
} from '@/lib/search/source-runtime';
import {
  containsAnyNormalizedTerm,
  containsNormalizedTerm,
  correctRoleSpelling,
  escapeRegex,
  normalizeForMatch,
  normalizeText,
  stripAccents,
} from '@/lib/search/text-match';

export type InternshipSource =
  | 'Adzuna'
  | 'Greenhouse'
  | 'Lever'
  | 'Ashby'
  | 'SmartRecruiters'
  | 'Company Site'
  | 'Google Jobs'
  | 'JSearch'
  | 'TheirStack'
  | 'Social Web'
  | 'Web Search'
  | 'SimplifyJobs'
  | 'coawp';

export interface InternshipSearchResult {
  id: string;
  title: string;
  company: string;
  location: string;
  salaryMin?: number;
  salaryMax?: number;
  /** Pay period for salaryMin/salaryMax; omitted when the provider did not say. */
  salaryPeriod?: SalaryPeriod;
  modality?: 'remote' | 'hybrid' | 'on-site';
  applyUrl: string;
  postedAt: string | null;
  matchScore?: number;
  seasonMatch?: 'summer' | 'fall';
  fitReasons?: string[];
  description?: string;
  source: InternshipSource;
  /** Every source that returned this posting (after cross-source dedupe). */
  sources?: InternshipSource[];
  /** 'title' when the title names the requested role; 'related' when matched via a generic title + description. */
  relevance?: 'title' | 'related';
  /** Seasons/terms reported by a curated source (e.g. "Summer 2027"). */
  terms?: string[];
  /** Set when the only apply link is a job board or aggregator (its site, e.g. "jobleads.com"). */
  applyVia?: string;
  /** 'older' when the posting is dated and at least 60 days old (it may be closed). */
  ageFlag?: 'older';
  /** Other locations of the same role folded into this card (at most 25 listed). */
  otherLocations?: Array<{ id: string; location: string; applyUrl: string }>;
  /** How many copies were folded into this card, including any not listed. */
  otherLocationCount?: number;
  /** Set when the listing matches a related field, not the search itself (thin searches only). */
  relatedField?: string;
  /** Ordering key for "most relevant": the shown score plus link and age adjustments. */
  rankScore?: number;
}

/** Continue a keyed provider's result list: `token` comes from the previous page. */
interface ProviderPaging {
  token?: string;
  onNextToken?: (token: string) => void;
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
  /** Fold the same company + title across locations into one card (search page only). */
  groupLocations?: boolean;
  /** Add related fields and one more provider page when the search is thin (search page only). */
  widen?: boolean;
}

interface AdzunaJob {
  id: string;
  title: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  salary_min?: number;
  salary_max?: number;
  /** "1" when Adzuna estimated the salary instead of reading it from the ad. */
  salary_is_predicted?: string | number;
  redirect_url: string;
  created?: string;
  description?: string;
}

interface GreenhouseJob {
  id: number | string;
  title: string;
  absolute_url?: string;
  updated_at?: string;
  /** Original publish time (newer board API responses); updated_at is NOT a posting date. */
  first_published?: string;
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
  apply_options?: Array<{ title?: string; link?: string }>;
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
  job_salary_period?: string | null;
  work_arrangement?: string | null;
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

/** Public ATS boards: refresh every 3h so closed postings disappear the same day. */
const BOARD_REVALIDATE_SECONDS = 3 * 60 * 60;
/** Keyed providers (quota-limited): 6h keeps cost bounded while staying same-day fresh. */
const PROVIDER_REVALIDATE_SECONDS = 6 * 60 * 60;
/** Overall budget for the primary provider phase of one search. */
const SEARCH_DEADLINE_MS = 20_000;
/** Do not start the TheirStack boost unless this much of the budget remains. */
const BOOST_MIN_REMAINING_MS = 5_000;
const COMPANY_SITE_CRAWL_LIMIT = 24;
const COMPANY_SITE_SELECTED_LIMIT = 18;
const COMPANY_SITE_ROLE_DISCOVERY_LIMIT = 14;
const COMPANY_SITE_ROLE_DISCOVERY_SEED_LIMIT = 4;
const MAX_GENERAL_QUERY_VARIANTS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_POSTING_MAX_AGE_DAYS = 180;

const NON_INTERNSHIP_TERMS = [
  'senior',
  'staff',
  'principal',
  'manager',
  'director',
  'lead',
  'head of',
  'vp',
  'vice president',
  'architect',
];

/** Title words that mark a non-internship role even when "intern" appears elsewhere. */
const HARD_NON_INTERNSHIP_TERMS = [
  'senior',
  'sr',
  'principal',
  'director',
  'head of',
  'vp',
  'vice president',
];
/** Seniority words that only disqualify a title without an explicit internship signal. */
const SOFT_NON_INTERNSHIP_TITLE_TERMS = ['staff', 'architect', 'lead', 'manager'];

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
  'uk',
  'u k',
  'england',
  'scotland',
  'wales',
  'northern ireland',
  'czechia',
  'russia',
  'ukraine',
  'greece',
  'iceland',
  'slovakia',
  'slovenia',
  'belarus',
  'estonia',
  'latvia',
  'lithuania',
  'luxembourg',
  'serbia',
  'croatia',
  'bulgaria',
  'north macedonia',
  'monaco',
  'egypt',
  'nigeria',
  'kenya',
  'pakistan',
  'bangladesh',
  'saudi arabia',
  'qatar',
  'peru',
  'uruguay',
  'korea',
  'uae',
  'armenia',
  'sri lanka',
  'georgia republic',
  'kazakhstan',
  'uzbekistan',
  'azerbaijan',
  'moldova',
  'bosnia',
  'albania',
  'montenegro',
  'cyprus',
  'malta',
  'morocco',
  'tunisia',
  'ghana',
  'ethiopia',
  'rwanda',
  'nepal',
  'cambodia',
  'myanmar',
  'mongolia',
  'jordan',
  'lebanon',
  'kuwait',
  'bahrain',
  'oman',
  'ecuador',
  'bolivia',
  'paraguay',
  'venezuela',
  'guatemala',
  'honduras',
  'el salvador',
  'nicaragua',
  'panama',
  'dominican republic',
  'jamaica',
  'trinidad',
  'emea',
  'apac',
  'latam',
  'europe',
  'asia pacific',
  'middle east',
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
  'lk',
  'am',
  'ua',
  'rs',
  'hr',
  'bg',
  'ee',
  'lv',
  'lt',
  'gr',
  'eg',
  'ng',
  'ke',
  'pk',
  'bd',
  'sa',
  'qa',
  'pe',
  'uy',
  // ISO-3 codes seen in ATS feeds ("Bengaluru, Karnataka, IND", "London, England, GBR")
  'ind',
  'can',
  'gbr',
  'deu',
  'fra',
  'pol',
  'chn',
  'jpn',
  'mex',
  'bra',
  'isr',
  'irl',
  'nld',
  'esp',
  'sgp',
  'aus',
  'kor',
  'twn',
  'che',
  'swe',
  'rou',
  'arm',
  'lka',
  'phl',
  'cri',
  'col',
  'arg',
  // More ISO-3 codes seen in the 2026-12-14 production snapshot (Amazon feeds).
  'tur',
  'are',
  'sau',
  'egy',
  'zaf',
  'vnm',
  'idn',
  'mys',
  'lux',
  'ita',
  'cze',
  'aut',
  'bel',
  'dnk',
  'fin',
  'nor',
  'prt',
  'hun',
  'srb',
  'ukr',
  'nzl',
  'tha',
  'pak',
  'bgd',
  'nga',
  'ken',
  'qat',
  'chl',
  'per',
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
  TheirStack: 18,
  'Social Web': 1,
  'Web Search': -4,
  SimplifyJobs: 16,
  coawp: 15,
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

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/**
 * GET JSON through the tracked runtime: per-request timeout covering headers
 * *and* body, run-level deadline/cancellation, and failure reporting.  A null
 * result is recorded as a provider failure (not silently treated as "no jobs").
 */
async function fetchJson<T>(
  url: string,
  cacheDaily = true,
  options: { notFoundIsEmpty?: boolean; timeoutMs?: number } = {},
): Promise<T | null> {
  return trackedFetchJson<T>(
    url,
    {
      ...(cacheDaily
        ? { next: { revalidate: BOARD_REVALIDATE_SECONDS } }
        : { cache: 'no-store' as const }),
      headers: {
        accept: 'application/json',
        'user-agent': BROWSER_USER_AGENT,
      },
    },
    options,
  );
}

/**
 * GET an HTML/XML page.  Speculative crawl URLs (early-career paths, sitemaps)
 * are expected to 404 often, so 404/410 are treated as empty, not as failures.
 */
async function fetchText(url: string): Promise<string | null> {
  const response = await trackedFetchText(
    url,
    {
      cache: 'no-store',
      headers: {
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'user-agent': 'Mozilla/5.0 (compatible; InternAIJobSearch/1.0; +https://internai.dev)',
      },
    },
    { notFoundIsEmpty: true },
  );
  if (!response) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (
    !contentType.includes('text/html') &&
    !contentType.includes('application/xhtml') &&
    !contentType.includes('text/xml') &&
    !contentType.includes('application/xml') &&
    !contentType.includes('text/plain')
  ) {
    return null;
  }
  return response.text;
}

/** POST JSON to a keyed provider API (JSearch, TheirStack). */
async function postProviderJson<T>(
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<T | null> {
  return trackedFetchJson<T>(url, {
    method: 'POST',
    cache: 'force-cache',
    next: { revalidate: PROVIDER_REVALIDATE_SECONDS },
    headers: { accept: 'application/json', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const SUMMARY_LENGTH = 500;
/** Enough of a description to fill a summary, unless most of it is markup or spaces. */
const SUMMARY_SOURCE_LENGTH = 1500;

/** The first 500 characters of a description, as plain text. */
function stripHtml(input?: string | null): string | undefined {
  if (!input) return undefined;
  if (input.length > SUMMARY_SOURCE_LENGTH) {
    let start = input.slice(0, SUMMARY_SOURCE_LENGTH);
    // Leave out a tag that the cut would split.
    const open = start.indexOf('<', start.lastIndexOf('>') + 1);
    if (open >= 0) start = start.slice(0, open);
    if (!/<(?:style|script)/i.test(start)) {
      const text = htmlToText(start);
      // The last few characters may be half of an entity; the summary must end before them.
      if (text.length > SUMMARY_LENGTH + 10) return text.slice(0, SUMMARY_LENGTH);
    }
  }
  return htmlToText(input).slice(0, SUMMARY_LENGTH);
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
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

/**
 * Whole-word/phrase match (see text-match.ts).  Previously longer terms used
 * plain substring matching, so "swe" matched "Sweden", "tax" matched
 * "taxidermy" and "staff" matched "staffing".
 */
function includesNormalizedTerm(haystack: string, term: string): boolean {
  return containsNormalizedTerm(matchHaystack(haystack), term);
}

/** includesNormalizedTerm for a list of terms: true when any of them appears. */
function includesAnyNormalizedTerm(haystack: string, terms: readonly string[]): boolean {
  return containsAnyNormalizedTerm(matchHaystack(haystack), terms);
}

/**
 * Small bounded memo for pure string functions on the per-result hot path.
 * A broad search scores ~5,000 listings; without this, location
 * classification and query-intent resolution dominated response time.
 */
function memoizeString<T>(fn: (value: string) => T, maxEntries = 20_000): (value: string) => T {
  const cache = new Map<string, T>();
  return (value: string) => {
    const hit = cache.get(value);
    if (hit !== undefined || cache.has(value)) return hit as T;
    const result = fn(value);
    if (cache.size >= maxEntries) cache.clear();
    cache.set(value, result);
    return result;
  };
}

const matchHaystack = memoizeString(normalizeForMatch, 4000);

function normalizeLocationText(text: string): string {
  return stripAccents(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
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

const normalizedAliasParts = memoizeString((alias: string) => {
  const normalizedAlias = normalizeLocationText(alias);
  return { normalizedAlias, tokens: orderedLocationTokens(normalizedAlias) };
}, 2000);
const cachedOrderedLocationTokens = memoizeString(orderedLocationTokens);

function containsLocationAlias(normalizedValue: string, alias: string): boolean {
  const { normalizedAlias, tokens: aliasTokens } = normalizedAliasParts(alias);
  if (!normalizedAlias) return false;
  const valueTokens = cachedOrderedLocationTokens(normalizedValue);
  if (aliasTokens.length === 1 && normalizedAlias.length <= 2) {
    return valueTokens.includes(normalizedAlias);
  }
  return normalizedValue === normalizedAlias || containsTokenSequence(valueTokens, aliasTokens);
}

/** How many different typed filters to remember the derived answers for. */
const FILTER_MEMO_ENTRIES = 200;

const isUsLocationFilter = memoizeString((filter: string): boolean => {
  const normalizedFilter = normalizeLocationText(filter);
  return (
    normalizedFilter === 'america' ||
    US_COUNTRY_ALIASES.some((alias) => normalizeLocationText(alias) === normalizedFilter)
  );
}, FILTER_MEMO_ENTRIES);

function isKnownUsCityLocationFilter(filter: string): boolean {
  const normalizedFilter = normalizeLocationText(filter);
  return US_CITY_LOCATION_FILTERS.some((city) => normalizeLocationText(city) === normalizedFilter);
}

export function isWorldwideLocationFilter(filter?: string | null): boolean {
  const normalizedFilter = normalizeLocationText(filter ?? '');
  return ['worldwide', 'global', 'anywhere', 'international', 'outside us', 'outside u s'].includes(
    normalizedFilter,
  );
}

const stateAliasesForFilter = memoizeString((filter: string): string[] => {
  const normalizedFilter = normalizeLocationText(filter);
  for (const aliases of Object.values(US_STATE_ALIASES)) {
    if (aliases.some((alias) => normalizeLocationText(alias) === normalizedFilter)) {
      return aliases;
    }
  }
  return [];
}, FILTER_MEMO_ENTRIES);

/** Asked once per listing with the same filter, so the answer is kept. */
const locationAliasesForFilter = memoizeString(
  locationAliasesForFilterUncached,
  FILTER_MEMO_ENTRIES,
);

function locationAliasesForFilterUncached(filter: string): string[] {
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

  const shorthand = US_CITY_SHORTHANDS[normalizeLocationText(filter)];
  return [
    filter,
    ...stateAliasesForFilter(filter),
    ...cityStateAliasesForFilter(filter),
    ...(shorthand ? [shorthand] : []),
  ];
}

/**
 * "Miami, Florida", "Miami FL" and "Miami, FL, USA" name one place.  When a filter
 * is a city followed by a state, the city with every spelling of that state matches.
 * A filter that is itself a state ("West Virginia") is left to the state rules.
 */
function cityStateAliasesForFilter(filter: string): string[] {
  if (stateAliasesForFilter(filter).length > 0) return [];
  let tokens = orderedLocationTokens(filter);
  for (const country of ['united states of america', 'united states', 'usa', 'us']) {
    const size = country.split(' ').length;
    if (tokens.length > size && tokens.slice(-size).join(' ') === country) {
      tokens = tokens.slice(0, -size);
      break;
    }
  }
  // Longest state name first ("district of columbia", then "new jersey", then "fl").
  for (const size of [3, 2, 1]) {
    if (tokens.length <= size) continue;
    const aliases = stateAliasesForFilter(tokens.slice(-size).join(' '));
    if (aliases.length === 0) continue;
    const city = tokens.slice(0, -size).join(' ');
    return aliases.map((alias) => `${city} ${normalizeLocationText(alias)}`);
  }
  return [];
}

/** Two-letter codes that are both a U.S. state and an ISO country code. */
const AMBIGUOUS_STATE_COUNTRY_CODES = new Set([
  'al',
  'ar',
  'az',
  'ca',
  'co',
  'de',
  'ga',
  'id',
  'il',
  'in',
  'ky',
  'la',
  'ma',
  'md',
  'me',
  'mn',
  'mo',
  'mt',
  'nc',
  'ne',
  'pa',
  'sc',
  'sd',
  'tn',
  'va',
]);

const CANADIAN_PROVINCE_CODES = new Set([
  'bc',
  'on',
  'qc',
  'ab',
  'mb',
  'ns',
  'nb',
  'nl',
  'pe',
  'sk',
]);

/** Major non-U.S. cities that appear in postings without a country name. */
const FOREIGN_CITY_MARKERS = [
  'toronto',
  'vancouver',
  'montreal',
  'ottawa',
  'calgary',
  'edmonton',
  'waterloo',
  'mississauga',
  'markham',
  'winnipeg',
  'london',
  'manchester',
  'edinburgh',
  'glasgow',
  'dublin',
  'paris',
  'berlin',
  'munich',
  'hamburg',
  'frankfurt',
  'amsterdam',
  'zurich',
  'geneva',
  'madrid',
  'barcelona',
  'lisbon',
  'warsaw',
  'krakow',
  'prague',
  'stockholm',
  'copenhagen',
  'oslo',
  'helsinki',
  'vienna',
  'brussels',
  'milan',
  'tel aviv',
  'bangalore',
  'bengaluru',
  'hyderabad',
  'pune',
  'mumbai',
  'delhi',
  'new delhi',
  'gurgaon',
  'gurugram',
  'noida',
  'chennai',
  'kolkata',
  'singapore',
  'tokyo',
  'osaka',
  'seoul',
  'beijing',
  'shanghai',
  'shenzhen',
  'hangzhou',
  'taipei',
  'hsinchu',
  'manila',
  'sydney',
  'melbourne',
  'auckland',
  'mexico city',
  'guadalajara',
  'sao paulo',
  'buenos aires',
  'bogota',
  'medellin',
  'santiago',
  'cape town',
  'johannesburg',
  'dubai',
  'abu dhabi',
  'riyadh',
  'cairo',
  'lagos',
  'nairobi',
  'karachi',
  'lahore',
  'dhaka',
  'ho chi minh',
  'hanoi',
  'kuala lumpur',
  'jakarta',
  'bangkok',
  // Seen without a country in production results (2026-12-14 snapshot).
  'bucharest',
  'basel',
  'belgrade',
  'istanbul',
  'luxembourg',
  'zaragoza',
  'turin',
  'jeddah',
  'doha',
  'aarhus',
  'cluj',
  'lausanne',
  'rotterdam',
  'eindhoven',
  'wuerselen',
  'courbevoie',
];

/** Common U.S. city names/shorthands used by job boards (City -> state). */
const US_CITY_STATES: Record<string, string> = {
  atlanta: 'georgia',
  austin: 'texas',
  bellevue: 'washington',
  'boca raton': 'florida',
  boston: 'massachusetts',
  charlotte: 'north carolina',
  chicago: 'illinois',
  cupertino: 'california',
  dallas: 'texas',
  denver: 'colorado',
  detroit: 'michigan',
  durham: 'north carolina',
  'fort lauderdale': 'florida',
  houston: 'texas',
  indianapolis: 'indiana',
  'jersey city': 'new jersey',
  'los angeles': 'california',
  miami: 'florida',
  minneapolis: 'minnesota',
  'mountain view': 'california',
  nashville: 'tennessee',
  'new york city': 'new york',
  orlando: 'florida',
  'palo alto': 'california',
  philadelphia: 'pennsylvania',
  phoenix: 'arizona',
  pittsburgh: 'pennsylvania',
  portland: 'oregon',
  raleigh: 'north carolina',
  redmond: 'washington',
  'salt lake city': 'utah',
  'san diego': 'california',
  'san francisco': 'california',
  'san jose': 'california',
  'santa clara': 'california',
  sunnyvale: 'california',
  'menlo park': 'california',
  seattle: 'washington',
  'st louis': 'missouri',
  tampa: 'florida',
  'washington dc': 'district of columbia',
  'washington d c': 'district of columbia',
  'ann arbor': 'michigan',
  'fort wayne': 'indiana',
  'west lafayette': 'indiana',
  'south bend': 'indiana',
  'bay area': 'california',
  'silicon valley': 'california',
  'puerto rico': 'puerto rico',
};

/** Whole-segment shorthands (only when the segment is exactly this). */
const US_CITY_SHORTHANDS: Record<string, string> = {
  nyc: 'new york',
  'new york city': 'new york',
  sf: 'san francisco',
  'south sf': 'san francisco',
  'sf bay area': 'san francisco',
  la: 'los angeles',
  dc: 'washington dc',
};

const US_CITY_SHORTHAND_STATES: Record<string, string> = {
  nyc: 'ny',
  'new york city': 'ny',
  sf: 'ca',
  'south sf': 'ca',
  'sf bay area': 'ca',
  la: 'ca',
};

export type LocationClass = 'us' | 'foreign' | 'unknown';

function splitLocationSegments(location: string): string[] {
  return location
    .split(/;|\||\n|•|\s\/\s|\s+or\s+|\s+and\s+(?=[A-Z])/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function expandLocationShorthand(segment: string): string {
  const normalized = normalizeLocationText(segment);
  const city = US_CITY_SHORTHANDS[normalized];
  if (!city) return segment;
  // With the state, "NYC" also satisfies a "New York, NY" search.
  const state = US_CITY_SHORTHAND_STATES[normalized];
  return state ? `${segment} ${city} ${state}` : `${segment} ${city}`;
}

function segmentCodes(segment: string): string[] {
  const codes: string[] = [];
  const prefix = segment.trim().match(/^([A-Za-z]{2})\s*[-,:]/)?.[1];
  if (prefix) codes.push(prefix.toLowerCase());
  for (const part of segment.split(/,|\(|\)|\s-\s/)) {
    const cleaned = part.trim();
    if (/^[A-Za-z]{2}$/.test(cleaned)) codes.push(cleaned.toLowerCase());
    // ISO-3 country codes are only trusted when written in capitals ("IND", "GBR").
    if (/^[A-Z]{3}$/.test(cleaned) && NON_US_COUNTRY_CODES.has(cleaned.toLowerCase())) {
      codes.push(cleaned.toLowerCase());
    }
  }
  return codes;
}

const US_FULL_STATE_NAMES = Object.keys(US_STATE_ALIASES).concat(['puerto rico', 'washington d c']);

/**
 * A list of place names that can be asked "is any of these in this text?" by
 * looking up each run of words, instead of searching the text for every name.
 */
function placeIndex(names: string[]) {
  const byName = new Map(names.map((name) => [normalizeLocationText(name), name]));
  byName.delete('');
  const longest = Math.max(...[...byName.keys()].map((name) => name.split(' ').length));
  const found = (normalizedText: string, stopAtFirst: boolean): Set<string> => {
    const words = normalizedText.split(' ');
    const matches = new Set<string>();
    for (let start = 0; start < words.length; start += 1) {
      let run = '';
      for (let end = start; end < words.length && end < start + longest; end += 1) {
        run = run ? `${run} ${words[end]}` : (words[end] ?? '');
        const name = byName.get(run);
        if (name === undefined) continue;
        matches.add(name);
        if (stopAtFirst) return matches;
      }
    }
    return matches;
  };
  return {
    appearsIn: (normalizedText: string) => found(normalizedText, true).size > 0,
    /** The names in the text, in the order of the list. */
    namesIn: (normalizedText: string) => {
      const matches = found(normalizedText, false);
      return matches.size > 0 ? names.filter((name) => matches.has(name)) : [];
    },
  };
}

const US_COUNTRY_INDEX = placeIndex(US_COUNTRY_ALIASES);
const US_STATE_NAME_INDEX = placeIndex(US_FULL_STATE_NAMES);
const NON_US_COUNTRY_INDEX = placeIndex(NON_US_COUNTRY_MARKERS);
const FOREIGN_CITY_INDEX = placeIndex(FOREIGN_CITY_MARKERS);
const US_CITY_INDEX = placeIndex([...Object.keys(US_CITY_STATES), ...US_CITY_LOCATION_FILTERS]);

/**
 * Classify one location segment ("Austin, TX", "Remote - Canada",
 * "Toronto, ON, Canada").  Signals are tiered so that an explicit country
 * outranks a bare city ("Boston, United Kingdom" is foreign), while a U.S.
 * state outranks a foreign-looking city ("Paris, TX" is U.S.).
 */
export function classifyLocationSegment(rawSegment: string): LocationClass {
  const segment = expandLocationShorthand(rawSegment);
  const normalized = normalizeLocationText(segment);
  if (!normalized) return 'unknown';
  // A bare code that is both a state and a country ("IN", "CA") says nothing on its own.
  if (AMBIGUOUS_STATE_COUNTRY_CODES.has(normalized)) return 'unknown';

  let usLevel = 0;
  let foreignLevel = 0;

  if (US_COUNTRY_INDEX.appearsIn(normalized)) usLevel = 3;

  const stateNames = US_STATE_NAME_INDEX.namesIn(normalized);
  if (stateNames.length > 0) usLevel = Math.max(usLevel, 3);
  // Remove state names before looking for countries ("New Mexico" is not Mexico).
  const withoutStates = stateNames.reduce(
    (text, name) => text.replace(new RegExp(`\\b${escapeRegex(name)}\\b`, 'g'), ' '),
    normalized,
  );

  // Removing a name leaves extra spaces behind.
  if (NON_US_COUNTRY_INDEX.appearsIn(withoutStates.replace(/\s+/g, ' ').trim())) {
    foreignLevel = 3;
  }
  const hasForeignCity = FOREIGN_CITY_INDEX.appearsIn(normalized);
  if (hasForeignCity) foreignLevel = Math.max(foreignLevel, 1);

  for (const code of segmentCodes(segment)) {
    if (CANADIAN_PROVINCE_CODES.has(code)) {
      foreignLevel = Math.max(foreignLevel, 2);
    } else if (US_STATE_CODE_ALIASES.has(code)) {
      if (AMBIGUOUS_STATE_COUNTRY_CODES.has(code) && hasForeignCity) {
        // "Vancouver, BC, CA" / "Pune, IN": the code is the country here.
        foreignLevel = Math.max(foreignLevel, 2);
      } else {
        usLevel = Math.max(usLevel, 3);
      }
    } else if (NON_US_COUNTRY_CODES.has(code)) {
      foreignLevel = Math.max(foreignLevel, 2);
    }
  }

  if (US_CITY_INDEX.appearsIn(normalized)) usLevel = Math.max(usLevel, 1);

  if (usLevel === 0 && foreignLevel === 0) return 'unknown';
  if (usLevel >= foreignLevel) return 'us';
  return 'foreign';
}

/**
 * Whole-location classification used by U.S.-default searches:
 * - any U.S. option            -> 'us'
 * - any unknown/uncertain part  -> 'unknown' (kept; we do not invent certainty)
 * - every part explicitly foreign -> 'foreign' (excluded), including
 *   "Remote - Canada" / "Hybrid - Toronto, Canada": remote or hybrid work
 *   restricted to another country is not evidence that U.S. applicants qualify.
 */
export const classifyLocation = memoizeString(classifyLocationUncached);

function classifyLocationUncached(location: string): LocationClass {
  const normalized = normalizeLocationText(location);
  if (!normalized) return 'unknown';
  const segments = splitLocationSegments(location);
  const classes = segments.map(classifyLocationSegment);
  if (classes.includes('us')) return 'us';
  // "6 Locations" / "Multiple locations" with no named place stays unknown
  // (segment has no signal).  "India, Multiple Locations" is scoped to India.
  if (classes.includes('unknown')) {
    // A bare "Remote"/"Hybrid" next to a named foreign place is restricted to it.
    const unknownSegments = segments.filter((_, index) => classes[index] === 'unknown');
    const onlyWorkModeWords = unknownSegments.every((segment) =>
      /^(remote|hybrid|on site|onsite|in office|work from home|[a-z]{2})$/.test(
        normalizeLocationText(segment),
      ),
    );
    if (classes.includes('foreign') && onlyWorkModeWords) return 'foreign';
    return 'unknown';
  }
  return 'foreign';
}

function hasUsLocationSignal(location: string): boolean {
  return classifyLocation(location) === 'us';
}

function hasExplicitNonUsLocationSignal(location: string): boolean {
  return classifyLocation(location) === 'foreign';
}

function isExplicitNonUsLocationRequest(location?: string | null): boolean {
  return location?.trim() ? namesPlaceOutsideUs(location) : false;
}

const namesPlaceOutsideUs = memoizeString((location: string): boolean => {
  if (isWorldwideLocationFilter(location)) return true;
  if (normalizeLocationText(location) === 'remote') return false;
  if (isUsLocationFilter(location)) return false;
  if (stateAliasesForFilter(location).length > 0) return false;
  if (isKnownUsCityLocationFilter(location)) return false;
  if (hasUsLocationSignal(location)) return false;
  if (hasExplicitNonUsLocationSignal(location)) return true;

  return true;
}, FILTER_MEMO_ENTRIES);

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

/** A listing's location with city shorthands spelled out ("NYC" as "New York, NY"), normalized. */
const expandedLocationText = memoizeString((location: string) =>
  normalizeLocationText(splitLocationSegments(location).map(expandLocationShorthand).join(' ; ')),
);

export function matchesLocationFilter(
  location: string,
  filter?: string | null,
  modality?: InternshipSearchResult['modality'],
): boolean {
  if (!filter?.trim()) return true;
  const { normalizedFilter, matches } = locationFilterFor(filter);
  if (!normalizedFilter) return true;
  if (normalizedFilter === 'remote' && modality === 'remote') return true;
  return matches(location);
}

/**
 * A filter with its answers so far: thousands of listings share a few hundred
 * places, and one search asks about the same place several times.
 */
const locationFilterFor = memoizeString((filter: string) => {
  const normalizedFilter = normalizeLocationText(filter);
  return {
    normalizedFilter,
    matches: memoizeString((location) =>
      locationTextMatchesFilter(location, filter, normalizedFilter),
    ),
  };
}, 30);

function locationTextMatchesFilter(
  location: string,
  filter: string,
  normalizedFilter: string,
): boolean {
  if (normalizedFilter === 'remote') {
    return containsLocationAlias(normalizeLocationText(location), 'remote');
  }
  if (isUsLocationFilter(filter)) {
    return classifyLocation(location) !== 'foreign';
  }

  const expandedLocation = expandedLocationText(location);
  if (
    locationAliasesForFilter(filter).some((alias) => containsLocationAlias(expandedLocation, alias))
  ) {
    return true;
  }
  // State filter: accept known cities in that state ("Miami" for Florida).
  const stateName = stateNameForFilter(filter);
  if (stateName) {
    return Object.entries(US_CITY_STATES).some(
      ([city, state]) => state === stateName && containsLocationAlias(expandedLocation, city),
    );
  }
  return false;
}

const stateNameForFilter = memoizeString((filter: string): string | null => {
  const aliases = stateAliasesForFilter(filter);
  if (aliases.length === 0) return null;
  return (
    Object.entries(US_STATE_ALIASES).find(([, values]) =>
      values.some((alias) => aliases.includes(alias)),
    )?.[0] ?? null
  );
}, FILTER_MEMO_ENTRIES);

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
  /** Specific engineering disciplines suppress the generic "engineering" intent. */
  engineeringDiscipline?: boolean;
};

type CombinedRoleIntent = RoleIntentDefinition & { intents: RoleIntentDefinition[] };

const ROLE_INTENT_DEFINITIONS: RoleIntentDefinition[] = [
  {
    key: 'data analytics',
    triggers: [
      'bi',
      'data analytics',
      'data analyst',
      'data analysis',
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
      'data analysis',
      'analytics',
      'business analytics',
      'business intelligence',
      'bi',
      'bi analyst',
      'reporting analyst',
      'insights analyst',
      'analytics engineer',
    ],
    providerQueries: [
      'data analytics internship',
      'data analyst internship',
      'business intelligence internship',
      'data and analytics internship',
      'business analytics internship',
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
      'statistical modeling',
      'statistics',
      'statistician',
      'research scientist',
      'machine learning',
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
    engineeringDiscipline: true,
    triggers: [
      'software engineering',
      'software engineer',
      'software developer',
      'software development',
      'software',
      'swe',
      'sde',
      'developer',
      'programmer',
      'programming',
      'frontend',
      'front end',
      'backend',
      'back end',
      'full stack',
      'fullstack',
      'web development',
      'web developer',
      'mobile developer',
      'ios',
      'android',
      'devops',
      'site reliability',
    ],
    matchTerms: [
      'software engineering',
      'software engineer',
      'software developer',
      'software development',
      'software development engineer',
      'software dev engineer',
      'software dev',
      'swe',
      'sde',
      'developer',
      'programmer',
      'frontend',
      'front end',
      'backend',
      'back end',
      'full stack',
      'fullstack',
      'web engineer',
      'web developer',
      'mobile engineer',
      'ios engineer',
      'android engineer',
      'devops',
      'site reliability',
      'platform engineer',
      'infrastructure engineer',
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
    triggers: [
      'machine learning',
      'artificial intelligence',
      'ai',
      'ml',
      'deep learning',
      'genai',
      'generative ai',
      'llm',
      'computer vision',
      'nlp',
    ],
    matchTerms: [
      'machine learning',
      'artificial intelligence',
      'ai',
      'ml',
      'ai ml',
      'deep learning',
      'computer vision',
      'nlp',
      'natural language processing',
      'generative ai',
      'genai',
      'llm',
      'applied scientist',
      'applied science',
      'research scientist',
      'perception',
      'robot learning',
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
      'product owner',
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
    triggers: [
      'finance',
      'financial',
      'financial analyst',
      'investment banking',
      'investment',
      'wealth',
      'banking',
      'private equity',
      'equity research',
    ],
    matchTerms: [
      'finance',
      'financial',
      'financial analyst',
      'investment banking',
      'investment',
      'summer analyst',
      'wealth management',
      'asset management',
      'private equity',
      'equity research',
      'treasury',
      'fp a',
      'corporate finance',
      'capital markets',
      // Accounting/audit/tax/risk internships are usually grouped with finance
      // by job boards; the separate "accounting" intent stays narrower.
      'accounting',
      'accountant',
      'audit',
      'tax',
      'risk management',
      'risk strategy',
      'payment risk',
      'credit risk',
      'market risk',
      'controller',
    ],
    providerQueries: [
      'finance internship',
      'financial analyst internship',
      'summer analyst internship',
      'investment banking summer analyst',
      'corporate finance internship',
    ],
  },
  {
    key: 'accounting',
    triggers: ['accounting', 'accountant', 'audit', 'auditing', 'tax'],
    matchTerms: [
      'accounting',
      'accountant',
      'audit',
      'tax',
      'assurance',
      'controller',
      'financial reporting',
    ],
    providerQueries: ['accounting internship', 'audit internship', 'tax internship'],
  },
  {
    key: 'quantitative',
    triggers: ['quant', 'quantitative', 'trading', 'trader'],
    matchTerms: ['quant', 'quantitative', 'trading', 'trader', 'quantitative research'],
    providerQueries: [
      'quantitative internship',
      'quant trading internship',
      'quantitative research internship',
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
    matchTerms: ['consulting', 'consultant', 'strategy consultant', 'advisory'],
    providerQueries: ['consulting internship', 'strategy consulting internship'],
  },
  {
    key: 'marketing',
    triggers: ['marketing', 'growth', 'brand', 'communications', 'social media', 'content'],
    matchTerms: [
      'marketing',
      'growth',
      'brand',
      'communications',
      'social media',
      'content',
      'public relations',
    ],
    providerQueries: ['marketing internship', 'growth marketing internship', 'brand internship'],
  },
  {
    key: 'product design',
    triggers: [
      'product design',
      'ux',
      'ui',
      'user experience',
      'design',
      'designer',
      'graphic design',
      'visual design',
    ],
    matchTerms: [
      'product design',
      'product designer',
      'ux',
      'ui',
      'user experience',
      'user interface',
      'designer',
      'graphic design',
      'visual design',
      'interaction design',
    ],
    providerQueries: ['product design internship', 'ux design internship', 'ui ux internship'],
  },
  {
    key: 'cybersecurity',
    triggers: [
      'cybersecurity',
      'cyber security',
      'security analyst',
      'information security',
      'security engineer',
      'infosec',
      'security',
    ],
    matchTerms: [
      'cybersecurity',
      'cyber security',
      'cyber',
      'security analyst',
      'security engineer',
      'information security',
      'infosec',
      'security',
    ],
    providerQueries: ['cybersecurity internship', 'security analyst internship'],
  },
  {
    key: 'information systems',
    triggers: [
      'information systems',
      'information system',
      'management information systems',
      'mis',
      'information technology',
      'it analyst',
      'it support',
      'systems analyst',
    ],
    matchTerms: [
      'information systems',
      'information technology',
      'management information systems',
      'systems analyst',
      'business systems',
      'technology analyst',
      'it analyst',
      'it support',
      'it operations',
      'it intern',
      'it internship',
    ],
    providerQueries: [
      'information systems internship',
      'information technology internship',
      'IT analyst internship',
    ],
  },
  {
    key: 'mechanical engineering',
    engineeringDiscipline: true,
    triggers: [
      'mechanical engineering',
      'mechanical engineer',
      'mechanical',
      'manufacturing engineering',
    ],
    matchTerms: [
      'mechanical engineering',
      'mechanical engineer',
      'mechanical',
      'manufacturing engineering',
      'manufacturing engineer',
      'mechanical design',
      'mechatronics',
      'thermal engineer',
      'thermal engineering',
      'robotics engineer',
      'robotics engineering',
      'propulsion',
      'hvac',
    ],
    providerQueries: ['mechanical engineering internship', 'manufacturing engineering internship'],
  },
  {
    key: 'electrical engineering',
    engineeringDiscipline: true,
    triggers: [
      'electrical engineering',
      'electrical engineer',
      'electrical',
      'embedded systems',
      'embedded',
      'hardware',
      'firmware',
      'fpga',
      'asic',
    ],
    matchTerms: [
      'electrical engineering',
      'electrical engineer',
      'electrical',
      'embedded systems',
      'embedded',
      'hardware engineer',
      'hardware engineering',
      'hardware',
      'firmware',
      'fpga',
      'asic',
      'circuit',
      'circuit design',
      'silicon',
      'vlsi',
      'mixed signal',
      'analog design',
      'digital design',
      'physical design',
      'design verification',
      'hardware verification',
      'semiconductor',
      'power electronics',
      'pcb',
      'rf engineer',
      'signal integrity',
    ],
    providerQueries: ['electrical engineering internship', 'hardware engineering internship'],
  },
  {
    key: 'biomedical engineering',
    engineeringDiscipline: true,
    triggers: ['biomedical engineering', 'biomedical', 'medical device', 'bioengineering'],
    matchTerms: [
      'biomedical engineering',
      'biomedical engineer',
      'biomedical',
      'medical device',
      'bioengineering',
    ],
    providerQueries: ['biomedical engineering internship', 'medical device internship'],
  },
  {
    key: 'civil engineering',
    engineeringDiscipline: true,
    triggers: ['civil engineering', 'civil engineer', 'structural engineering', 'civil'],
    matchTerms: [
      'civil engineering',
      'civil engineer',
      'civil',
      'structural engineer',
      'structural engineering',
    ],
    providerQueries: ['civil engineering internship', 'structural engineering internship'],
  },
  {
    key: 'chemical engineering',
    engineeringDiscipline: true,
    triggers: ['chemical engineering', 'chemical engineer', 'process engineering'],
    matchTerms: [
      'chemical engineering',
      'chemical engineer',
      'process engineer',
      'process engineering',
    ],
    providerQueries: ['chemical engineering internship', 'process engineering internship'],
  },
  {
    key: 'aerospace engineering',
    engineeringDiscipline: true,
    triggers: ['aerospace engineering', 'aerospace', 'aeronautical', 'avionics'],
    matchTerms: ['aerospace', 'aeronautical', 'avionics', 'propulsion', 'flight'],
    providerQueries: ['aerospace engineering internship'],
  },
  {
    key: 'industrial engineering',
    engineeringDiscipline: true,
    triggers: ['industrial engineering', 'industrial engineer'],
    matchTerms: ['industrial engineering', 'industrial engineer'],
    providerQueries: ['industrial engineering internship'],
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
    matchTerms: [
      'operations',
      'supply chain',
      'logistics',
      'program management',
      'program manager',
    ],
    providerQueries: ['operations internship', 'supply chain internship', 'logistics internship'],
  },
  {
    key: 'sales',
    triggers: ['sales', 'business development', 'account executive'],
    matchTerms: ['sales', 'business development', 'account executive', 'sales development'],
    providerQueries: ['sales internship', 'business development internship'],
  },
  {
    key: 'human resources',
    triggers: ['human resources', 'hr', 'people operations', 'recruiting', 'talent acquisition'],
    matchTerms: ['human resources', 'hr', 'people operations', 'recruiting', 'talent acquisition'],
    providerQueries: ['human resources internship', 'recruiting internship'],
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
  'co',
  'op',
  'coop',
  'student',
  'students',
  'university',
  'college',
  'undergraduate',
  'undergrad',
  'campus',
  'early',
  'career',
  'careers',
  'job',
  'jobs',
  'position',
  'positions',
  'role',
  'roles',
  'opportunity',
  'opportunities',
  'paid',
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
  'at',
  'near',
  'the',
  'and',
  'or',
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
  'any',
  'all',
  'entry',
  'level',
]);

const TOO_BROAD_ROLE_MATCH_TERMS = new Set(['data', 'business', 'management', 'product']);

function roleQueryText(query: string): string {
  // Apply the same conservative spelling correction the UI reports.
  const corrected = correctRoleSpelling(query)?.corrected ?? query;
  return normalizeForMatch(corrected);
}

function triggerMatches(normalizedQuery: string, trigger: string): boolean {
  const phrase = escapeRegex(normalizeForMatch(trigger)).replace(/ /g, '\\s+');
  // Complete words, ordinary plurals allowed for longer triggers; prevents
  // abbreviations matching inside unrelated words (SWE inside Sweden).
  const plural = trigger.length > 3 ? 's?' : '';
  return new RegExp(`(?:^|\\s)${phrase}${plural}(?=\\s|$)`).test(normalizedQuery);
}

/** "product", "product intern(ship)" on their own mean product management. */
function isBareProductQuery(normalizedQuery: string): boolean {
  return /^product(?:\s+(?:intern|interns|internship|internships))?$/.test(normalizedQuery);
}

const roleIntentsForQuery = memoizeString(roleIntentsForQueryUncached, 500);

function roleIntentsForQueryUncached(query: string): RoleIntentDefinition[] {
  const normalized = roleQueryText(query);
  if (!normalized || isGenericInternshipQuery(query)) return [];
  let intents = ROLE_INTENT_DEFINITIONS.filter((intent) =>
    intent.triggers.some((trigger) => triggerMatches(normalized, trigger)),
  );
  if (isBareProductQuery(normalized)) {
    intents = ROLE_INTENT_DEFINITIONS.filter((intent) => intent.key === 'product management');
  }
  // "nuclear engineering": only the generic intent matched, so use the
  // discipline phrase (fallback terms) instead of every engineering job.
  if (intents.length === 1 && intents[0]?.key === 'engineering') {
    const modifier = normalized.match(/\b([a-z]{3,})\s+engineer(?:ing|s)?\b/)?.[1];
    if (modifier && !NON_ROLE_QUERY_TERMS.has(modifier)) return [];
  }
  // "mechanical engineering" must not also become generic "engineering"
  // (which matched every "Software Engineer Intern").
  if (intents.some((intent) => intent.engineeringDiscipline)) {
    intents = intents.filter((intent) => intent.key !== 'engineering');
    // "ASIC design" / "mechanical design" is engineering design, not UX design.
    intents = intents.filter(
      (intent) =>
        intent.key !== 'product design' ||
        intent.triggers.some(
          (trigger) =>
            !['design', 'designer'].includes(trigger) && triggerMatches(normalized, trigger),
        ),
    );
  }
  // Keep the user's order ("product management or data science" queries PM first).
  const position = (intent: RoleIntentDefinition) =>
    Math.min(
      ...intent.triggers
        .map((trigger) =>
          normalized.search(
            new RegExp(`(?:^|\\s)${escapeRegex(normalizeForMatch(trigger)).replace(/ /g, '\\s+')}`),
          ),
        )
        .filter((index) => index >= 0),
      Number.MAX_SAFE_INTEGER,
    );
  return [...intents].sort((a, b) => position(a) - position(b));
}

function interleave(lists: string[][]): string[] {
  const length = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length }, (_, index) => lists.flatMap((list) => list[index] ?? [])).flat();
}

const roleIntentForQuery = memoizeString(roleIntentForQueryUncached, 500);

function roleIntentForQueryUncached(query: string): CombinedRoleIntent | null {
  const intents = roleIntentsForQuery(query);
  if (intents.length === 0) return null;
  return {
    key: intents.map((intent) => intent.key).join(' / '),
    triggers: uniqueNormalized(intents.flatMap((intent) => intent.triggers)),
    matchTerms: uniqueNormalized(intents.flatMap((intent) => intent.matchTerms)),
    // Provider limits are small: visit every requested field before synonyms.
    providerQueries: uniqueNormalized(interleave(intents.map((intent) => intent.providerQueries))),
    intents,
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

/**
 * Terms for an unrecognized field.  "<x> engineering" keeps the discipline as
 * a phrase so "nuclear engineering" does not match every engineering job.
 */
function fallbackRoleTerms(query: string): string[] {
  const normalized = roleQueryText(stripSearchDecorators(query));
  const discipline = normalized.match(/\b([a-z]{3,})\s+engineer(?:ing|s)?\b/)?.[1];
  if (discipline && !NON_ROLE_QUERY_TERMS.has(discipline)) {
    return [`${discipline} engineering`, `${discipline} engineer`, discipline];
  }
  return uniqueNormalized(
    normalized
      .split(/\s+/)
      .filter(isUsableFallbackRoleTerm)
      .filter((term) => !['engineering', 'engineer'].includes(term)),
  );
}

export const roleMatchTermsFor = memoizeString((query: string): string[] => {
  const intent = roleIntentForQuery(query);
  if (intent) return intent.matchTerms;
  if (isGenericInternshipQuery(query)) return [];
  return fallbackRoleTerms(query);
}, 500);

/** Human-readable fields recognized in a query (for UI/diagnostics). */
export function recognizedRoleFields(query: string): string[] {
  return roleIntentsForQuery(query).map((intent) => intent.key);
}

/** A search page showing fewer cards than this is "thin" and may be widened. */
export const THIN_SEARCH_CARD_TARGET = 25;
/** Extra provider requests for a thin search start only with this much budget left. */
const WIDEN_MIN_REMAINING_MS = 5_000;
/** A listing shown only because of a related field never reads as a strong match. */
const RELATED_FIELD_SCORE_CAP = 55;

/**
 * Closely related fields used to widen a thin search.  Keys are role-intent
 * keys, or a plain phrase for a field with no intent of its own; every value
 * is a role-intent key, so related listings are matched with that field's terms.
 */
const RELATED_FIELDS: Record<string, string[]> = {
  'business technology': ['information systems', 'business analyst'],
  'information systems': ['business analyst', 'data analytics'],
  accounting: ['finance'],
  finance: ['accounting', 'business analyst'],
  quantitative: ['finance', 'data science'],
  'business analyst': ['data analytics', 'consulting'],
  consulting: ['business analyst', 'operations'],
  'data analytics': ['business analyst', 'data science'],
  'data science': ['data analytics', 'machine learning'],
  'machine learning': ['data science', 'software engineering'],
  'software engineering': ['machine learning', 'data science'],
  cybersecurity: ['information systems', 'software engineering'],
  'product management': ['business analyst'],
  marketing: ['sales'],
  sales: ['marketing'],
  'human resources': ['operations'],
  operations: ['business analyst'],
  'mechanical engineering': ['aerospace engineering', 'industrial engineering'],
  'aerospace engineering': ['mechanical engineering'],
  'industrial engineering': ['operations', 'mechanical engineering'],
  'electrical engineering': ['mechanical engineering'],
  'chemical engineering': ['biomedical engineering'],
  'biomedical engineering': ['chemical engineering'],
};

/** Up to two related fields for a query; none when the field is not in the table. */
export function relatedFieldsFor(query: string): string[] {
  const requested = roleIntentsForQuery(query).map((intent) => intent.key);
  const normalized = roleQueryText(query);
  const keys =
    requested.length > 0
      ? requested
      : Object.keys(RELATED_FIELDS).filter((key) => triggerMatches(normalized, key));
  const related = keys.flatMap((key) => RELATED_FIELDS[key] ?? []);
  return uniqueNormalized(related.filter((field) => !requested.includes(field))).slice(0, 2);
}

/** Widen only a thin search for a named field with no company filter. */
export function shouldWidenSearch(input: {
  cardCount: number;
  query: string;
  company?: string | null;
}): boolean {
  if (input.company?.trim()) return false;
  if (isGenericInternshipQuery(input.query)) return false;
  return input.cardCount < THIN_SEARCH_CARD_TARGET;
}

function isFocusedRoleSearch(query: string): boolean {
  return roleMatchTermsFor(query).length > 0;
}

function roleAliases(term: string): string[] {
  const aliases: Record<string, string[]> = {
    swe: ['software engineer', 'software engineering', 'developer', 'programmer'],
    sde: ['software development engineer', 'software engineer', 'software engineering'],
    software: ['software engineer', 'software engineering', 'developer', 'programmer'],
    frontend: ['front end', 'react', 'web'],
    backend: ['back end', 'server', 'api'],
    fullstack: ['full stack'],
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

/** Profile-signal expansion (resume/target-role keywords). Not used for role filtering. */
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

const GENERIC_QUERY_FILLER = new Set([
  'paid',
  'college',
  'undergraduate',
  'undergrad',
  'students',
  'student',
  'opportunities',
  'opportunity',
  'positions',
  'position',
  'roles',
  'role',
  'jobs',
  'job',
  'any',
  'all',
  'for',
  'the',
  'and',
  'or',
  'a',
  'an',
  'new',
  'remote',
  'hybrid',
  'onsite',
  'on',
  'site',
]);

function isGenericInternshipQuery(query: string): boolean {
  const remaining = normalizeForMatch(stripSearchDecorators(query))
    .split(/\s+/)
    .filter((token) => token && !GENERIC_QUERY_FILLER.has(token) && !/^\d+$/.test(token));
  return remaining.length === 0;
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

type Season = NonNullable<SearchOptions['season']>;

/** What a month range may contain between its two months: "June 7 to August 13, 2027". */
const RANGE_GAP =
  '(?:[\\s.-]+(?:\\d{1,4}(?:st|nd|rd|th)?|to|through|thru|until|early|mid|late|of))*[\\s.-]+';
const SUMMER_RANGE = new RegExp(
  `\\b(?:may|june|jun)${RANGE_GAP}(?:july|jul|august|aug|september|sept|sep)\\b`,
);
const FALL_RANGE = new RegExp(
  `\\b(?:august|aug|september|sept|sep)${RANGE_GAP}(?:october|oct|november|nov|december|dec)\\b`,
);
/** "Fall" is also a verb, so in running text it needs a word that makes it the season. */
const FALL_IN_TEXT =
  /\b(?:fall|autumn)\s+(?:20\d{2}|intern\w*|co-?ops?|semester|term|quarter|program|session)\b|\bautumn\b/;

/**
 * The seasons a listing says it is for.  Terms stated by the source or the
 * title win; the description is only read when neither names a season.
 */
function statedSeasons(
  result: Pick<InternshipSearchResult, 'title' | 'description' | 'applyUrl' | 'terms'>,
): Season[] {
  const seasonsIn = (text: string): Season[] => [
    ...(/\bsummer\b/.test(text) ? (['summer'] as const) : []),
    ...(/\b(?:fall|autumn)\b/.test(text) ? (['fall'] as const) : []),
  ];
  const terms = normalizeForMatch((result.terms ?? []).join(' '));
  if (/\b(?:summer|fall|autumn|spring|winter)\b/.test(terms)) return seasonsIn(terms);
  const named = seasonsIn(normalizeForMatch(`${result.title} ${postingPath(result.applyUrl)}`));
  if (named.length > 0) return named;
  const description = normalizeText(result.description ?? '');
  if (!description) return [];
  return [
    ...(/\bsummer\b/.test(description) || SUMMER_RANGE.test(description)
      ? (['summer'] as const)
      : []),
    ...(FALL_IN_TEXT.test(description) || FALL_RANGE.test(description) ? (['fall'] as const) : []),
  ];
}

function hasSeasonSignal(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  season?: SearchOptions['season'],
): boolean {
  return season ? statedSeasons(result).includes(season) : false;
}

function seasonSignalForResult(
  result: Omit<InternshipSearchResult, 'matchScore' | 'seasonMatch'>,
): Season | undefined {
  return statedSeasons(result)[0];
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
  if (season === 'fall' || season === 'autumn') return month >= 12;
  return false;
}

/** The path of a link; its query string is tracking or an ID, not a description of the job. */
function postingPath(applyUrl: string): string {
  try {
    return new URL(applyUrl).pathname;
  } catch {
    return applyUrl;
  }
}

/** Every "Summer 2027" or "2027 Summer" in a text, in either order. */
function statedCycles(text: string): Array<{ season: string; year: number }> {
  const folded = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  if (!/20\d{2}/.test(folded)) return [];
  const cycles: Array<{ season: string; year: number }> = [];
  for (const match of folded.matchAll(
    /\b(summer|fall|autumn|spring|winter) (20\d{2})\b|\b(20\d{2}) (summer|fall|autumn|spring|winter)\b(?! 20\d{2})/g,
  )) {
    cycles.push({
      season: (match[1] ?? match[4]) as string,
      year: Number(match[2] ?? match[3]),
    });
  }
  return cycles;
}

const REQUISITION_PREFIX = /^(?:jr|r|req|requisition|id|job|jobid|ref|no|num|pos|position)$/;

/**
 * Years that describe the job, not ones that belong to a requisition ID
 * ("JR-2026-10442") or a date path ("/2026/11/").  Employers keep last year's
 * number on a job that is still open.
 */
function statedYears(title: string, applyUrl: string): number[] {
  const years: number[] = [];
  const segments = postingPath(applyUrl).split('/');
  const parts = [title, ...segments];
  parts.forEach((part, partIndex) => {
    if (!/20\d{2}/.test(part)) return;
    if (partIndex > 0 && /^20\d{2}$/.test(part) && /^\d{1,2}$/.test(parts[partIndex + 1] ?? '')) {
      return;
    }
    const words = part
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    words.forEach((word, index) => {
      if (!/^20\d{2}$/.test(word)) return;
      const isNumber = (other: string | undefined) =>
        other !== undefined && /\d/.test(other) && !/^20\d{2}$/.test(other);
      if (isNumber(words[index - 1]) || isNumber(words[index + 1])) return;
      if (REQUISITION_PREFIX.test(words[index - 1] ?? '')) return;
      years.push(Number(word));
    });
  });
  return years;
}

export function isStaleInternshipResult(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  now = Date.now(),
): boolean {
  const isPast = (cycle: { season: string; year: number }) =>
    isPastSeasonCycle(cycle.season, cycle.year, now);

  // A stated season decides first: roles for next summer are often posted
  // more than six months ahead and stay open.
  const named = statedCycles(`${result.title} ${postingPath(result.applyUrl)}`);
  if (named.length > 0) return named.every(isPast);
  const terms = statedCycles((result.terms ?? []).join(', '));
  if (terms.length > 0) return terms.every(isPast);

  const years = statedYears(result.title, result.applyUrl);
  if (years.length > 0 && Math.max(...years) < new Date(now).getUTCFullYear()) return true;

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
      if (includesAnyNormalizedTerm(resumeHaystack, catalogItem.terms)) {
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
  return includesAnyNormalizedTerm(normalized, queryTerms);
}

function queryVariants(query: string): string[] {
  const intent = roleIntentForQuery(query);
  const variants = new Set<string>([query, normalizeQuery(query)]);
  if (!isFocusedRoleSearch(query)) variants.add('internship');
  // Expand only the fields that were actually requested.  (Previously any
  // "engineering" query, e.g. mechanical engineering, also searched
  // software-internship variants.)
  for (const providerQuery of intent?.providerQueries ?? []) variants.add(providerQuery);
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
  // Product management is an ordinary intent now, so "product management or
  // data science" keeps both fields instead of only product queries.
  const intent = roleIntentForQuery(query);
  return intent ? seasonallyPrioritizedVariants(intent.providerQueries, season) : [];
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

  // Curated internship-only list: every active entry is an internship even
  // when the employer's title omits the word ("Machine Learning Researcher").
  if (result.source === 'SimplifyJobs') return true;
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
  const titleHasInternship = hasStrongInternshipSignal(title);
  const seniorSignal =
    includesAnyNormalizedTerm(title, HARD_NON_INTERNSHIP_TERMS) ||
    (!titleHasInternship && includesAnyNormalizedTerm(title, SOFT_NON_INTERNSHIP_TITLE_TERMS));
  const fullTimeSignal =
    includesAnyNormalizedTerm(title, FULL_TIME_EXCLUSION_TERMS) ||
    includesAnyNormalizedTerm(applyUrl, FULL_TIME_EXCLUSION_TERMS);
  const descriptionFullTimeSignal =
    !explicitInternship && includesAnyNormalizedTerm(description, FULL_TIME_EXCLUSION_TERMS);

  return seniorSignal || (!explicitInternship && fullTimeSignal) || descriptionFullTimeSignal;
}

/**
 * Work arrangement from the title/location, plus only explicit statements in
 * the description.  Previously any "remote" in a description ("this role is
 * not remote") made an on-site job "remote" and let it through Remote filters.
 */
function inferModality(primary: string, description = ''): 'remote' | 'hybrid' | 'on-site' {
  const lower = primary.toLowerCase();
  if (/\bremote\b|work from home|\bwfh\b/.test(lower)) return 'remote';
  if (/\bhybrid\b/.test(lower)) return 'hybrid';
  if (!/remote|hybrid/i.test(description)) return 'on-site';
  const text = description.toLowerCase();
  const negated = /\b(not|non|no)[-\s]+(a\s+)?(remote|hybrid)\b/.test(text);
  if (!negated) {
    if (
      /\b(fully|100%|completely)\s+remote\b|\bremote[-\s](first|position|role|internship|opportunity|eligible)\b|\bthis (is a )?remote\b/.test(
        text,
      )
    ) {
      return 'remote';
    }
    if (/\bhybrid\s+(position|role|internship|schedule|work)\b/.test(text)) return 'hybrid';
  }
  return 'on-site';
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

const SOCIAL_LISTING_TERMS = [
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
];

function hasSocialListingSignal(text: string): boolean {
  const normalized = normalizeText(text);
  if (!hasInternshipSignal(normalized)) return false;
  return includesAnyNormalizedTerm(normalized, SOCIAL_LISTING_TERMS);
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

/** Match score of a listing that isOpenInternshipPosting has already accepted. */
function scoreResult(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  queryTerms: string[],
  filters: {
    location?: string | null;
    company?: string | null;
    season?: SearchOptions['season'];
    profileSignals?: ProfileSignal[];
    profileLocations?: string[];
    relevance?: 'title' | 'related' | null;
    modality?: InternshipSearchResult['modality'] | null;
  },
): number {
  const title = normalizeText(result.title);
  const location = normalizeText(result.location);
  const description = normalizeText(result.description ?? '');
  // The employer name is deliberately excluded: "Data Science Inc." posting a
  // sales internship must not rank as a data-science match.
  const haystack = `${title} ${location} ${description}`;
  let score = 24 + (SOURCE_QUALITY[result.source] ?? 0);
  if (isCompanyCareerResult(result)) score += 14;
  if (isThirdPartyBoardResult(result)) score -= 8;

  score += hasStrongInternshipSignal(haystack) ? 30 : 18;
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
  // Related-but-generic titles stay visible, ranked below explicit title matches.
  if (filters.relevance === 'related') score -= 6;
  if (filters.modality && result.modality === filters.modality) score += 6;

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
  // Seniority is judged from the title only ("you will lead..." in a
  // description, or "Product Manager Intern", is not a senior role).
  if (!hasStrongInternshipSignal(title) && includesAnyNormalizedTerm(title, NON_INTERNSHIP_TERMS)) {
    score -= 34;
  }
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

  if (!isHttpUrl(result.applyUrl) || isSearchPageUrl(result.applyUrl)) return false;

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

/** What a typed company name stands for, worked out once per name. */
const companyFilterFor = memoizeString((company: string) => {
  const entries = selectedCompanyEntries(company);
  return {
    entries,
    /** The typed name and every name of the directory companies it selects. */
    names: [normalizeText(company), ...entries.flatMap(companyNames)],
    matchesEmployer: memoizeString((employer) =>
      entries.some((entry) => companyEntryMatchesName(entry, employer)),
    ),
  };
}, 50);

export function matchesCompanyResult(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  company?: string | null,
): boolean {
  if (!company?.trim()) return true;
  const { entries, names, matchesEmployer } = companyFilterFor(company);
  if (entries.length > 0) {
    const employer = inferEmployerFromUrl(result.applyUrl);
    if (employer && matchesEmployer(employer)) return true;
  }
  return containsAnyNormalizedTerm(
    normalizeForMatch(
      `${result.company} ${result.title} ${result.description ?? ''} ${result.applyUrl}`,
    ),
    names,
  );
}

function usesTemporarilyDisabledHost(result: Omit<InternshipSearchResult, 'matchScore'>): boolean {
  if (isSocialWebResult(result)) return false;
  const host = resultHost(result);
  return Boolean(host && hostMatches(host, TEMPORARILY_DISABLED_RESULT_HOSTS));
}

/** Title words that say nothing about the field ("Summer 2027 Technology Intern"). */
const BROAD_TITLE_TOKENS = new Set([
  'intern',
  'interns',
  'internship',
  'internships',
  'co',
  'op',
  'coop',
  'student',
  'students',
  'university',
  'college',
  'undergraduate',
  'undergrad',
  'graduate',
  'program',
  'programme',
  'early',
  'career',
  'careers',
  'summer',
  'fall',
  'spring',
  'winter',
  'autumn',
  'technology',
  'technical',
  'tech',
  'engineering',
  'engineer',
  'business',
  'analyst',
  'associate',
  'general',
  'rotational',
  'rotation',
  'development',
  'trainee',
  'apprentice',
  'apprenticeship',
  'part',
  'time',
  'full',
  'year',
  'the',
  'of',
  'and',
  'for',
  'in',
  'at',
  'to',
  'a',
  'us',
  'usa',
  'remote',
  'hybrid',
  'onsite',
  'team',
  'it',
  'information',
  'corporate',
  'enterprise',
  'digital',
  'innovation',
  'emerging',
  'talent',
  'leadership',
  'scholar',
  'scholars',
  'fellow',
  'fellowship',
  'opportunity',
  'opportunities',
  'position',
  'positions',
  'role',
  'paid',
  'unpaid',
  'i',
  'ii',
  'hq',
  'headquarters',
  'office',
  'department',
  'group',
  'division',
  'jr',
  'junior',
]);

function isBroadTitle(normalizedTitle: string, company: string): boolean {
  const specific = normalizedTitle
    .split(' ')
    .filter((token) => token && !BROAD_TITLE_TOKENS.has(token) && !/^\d+$/.test(token));
  if (specific.length === 0) return true;
  const companyTokens = new Set(normalizeForMatch(company).split(' '));
  return specific.every((token) => companyTokens.has(token));
}

const PM_NEGATIVE_ROLES = [
  'product design',
  'product designer',
  'ux designer',
  'ui designer',
  'product marketing',
  'integrated product marketing',
  'product support',
];
const PM_EXPLICIT_TERMS = [
  'product management',
  'product manager',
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
const PM_CONTEXT_TERMS = [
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

/** The parts of a listing that say what the job is, normalized when first needed. */
class RoleText {
  private broad: boolean | undefined;
  private matchTitle: string | undefined;
  private matchDescription: string | undefined;

  constructor(
    private readonly title: string,
    private readonly company: string,
    private readonly description: string,
  ) {}

  get normalizedTitle(): string {
    this.matchTitle ??= normalizeForMatch(this.title);
    return this.matchTitle;
  }

  get normalizedDescription(): string {
    this.matchDescription ??= normalizeForMatch(this.description);
    return this.matchDescription;
  }

  get broadTitle(): boolean {
    this.broad ??= isBroadTitle(this.normalizedTitle, this.company);
    return this.broad;
  }
}

function productManagementRelevance(role: RoleText): 'title' | 'related' | null {
  const { normalizedTitle } = role;
  const hasExplicitTitle = containsAnyNormalizedTerm(normalizedTitle, PM_EXPLICIT_TERMS);
  if (hasExplicitTitle) return 'title';
  if (containsAnyNormalizedTerm(normalizedTitle, PM_NEGATIVE_ROLES)) return null;
  // "Product Intern", "Product Development Intern", "Product Analyst Intern",
  // "Intern - Product (Summer 2027)".  "Product" anywhere near "intern" is not
  // enough: "Software Engineer, Internship - Connectivity Platform and Product"
  // and "Product Regulatory and Privacy Intern" are not PM roles.
  const productIntern =
    /\bproduct(?:\s+(?:development|analyst|analytics|strategy|operations|ops|growth|owner))?\s+intern(?:ship)?s?\b/.test(
      normalizedTitle,
    ) ||
    /\bintern(?:ship)?s?\s+product\s*(?:$|\b(?:summer|fall|spring|winter|20\d\d)\b)/.test(
      normalizedTitle,
    );
  if (productIntern) return 'title';
  if (!role.broadTitle) return null;
  const text = `${normalizedTitle} ${role.normalizedDescription}`;
  const explicit = containsAnyNormalizedTerm(text, PM_EXPLICIT_TERMS);
  const context =
    containsNormalizedTerm(text, 'product') && containsAnyNormalizedTerm(text, PM_CONTEXT_TERMS);
  return explicit || context ? 'related' : null;
}

/**
 * How a listing relates to the requested field(s):
 * - 'title'   the title names a requested field (strongest evidence)
 * - 'related' the title is generic ("Summer 2027 Intern", "Technology Intern")
 *             and the description/department names a requested field
 * - null      not relevant.  A specific title for another field ("Marketing
 *             Intern") is never rescued by an incidental description phrase,
 *             and the employer name / location are never used as evidence.
 */
export function roleRelevanceForResult(
  result: Pick<InternshipSearchResult, 'title' | 'company'> & { description?: string },
  query: string,
): 'title' | 'related' | null {
  return roleRelevance(
    new RoleText(result.title ?? '', result.company ?? '', result.description ?? ''),
    query,
  );
}

function roleRelevance(role: RoleText, query: string): 'title' | 'related' | null {
  const intents = roleIntentsForQuery(query);
  const { normalizedTitle } = role;

  if (intents.length === 0) {
    const terms = roleMatchTermsFor(query);
    if (terms.length === 0) return 'title';
    if (containsAnyNormalizedTerm(normalizedTitle, terms)) return 'title';
    if (role.broadTitle && containsAnyNormalizedTerm(role.normalizedDescription, terms)) {
      return 'related';
    }
    return null;
  }

  let related = false;
  for (const intent of intents) {
    if (intent.key === 'product management') {
      const relevance = productManagementRelevance(role);
      if (relevance === 'title') return 'title';
      if (relevance === 'related') related = true;
      continue;
    }
    if (containsAnyNormalizedTerm(normalizedTitle, intent.matchTerms)) {
      return 'title';
    }
    if (
      role.broadTitle &&
      containsAnyNormalizedTerm(role.normalizedDescription, intent.matchTerms)
    ) {
      related = true;
    }
  }
  return related ? 'related' : null;
}

function isRelevantToSearch(
  result: Omit<InternshipSearchResult, 'matchScore'>,
  query: string,
  company?: string | null,
): boolean {
  if (!isFocusedRoleSearch(query)) return true;
  if (roleRelevanceForResult(result, query)) return true;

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
    modality: inferModality(`${title} ${location}`, description ?? ''),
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
          modality: inferModality(title, stringValue(job.description) ?? ''),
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
      modality: inferModality(title),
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
    modality: inferModality(`${title} ${location}`, description ?? ''),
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

const AGGREGATOR_SOURCES = new Set<InternshipSource>([
  'Adzuna',
  'Google Jobs',
  'JSearch',
  'TheirStack',
  'Web Search',
  'Social Web',
  'SimplifyJobs',
  'coawp',
]);

/** company|title key: one role at one employer, whatever the location. */
function roleKey(result: InternshipSearchResult): string {
  const company = normalizeForMatch(result.company)
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Title keeps season/year tokens so Summer 2027 and Fall 2027 stay distinct.
  const title = normalizeForMatch(result.title);
  return `${company}|${title}`;
}

/** company|title|location key used to recognise one posting re-listed by aggregators. */
function postingIdentityKey(result: InternshipSearchResult): string {
  const location = normalizeLocationText(splitLocationSegments(result.location)[0] ?? '');
  return `${roleKey(result)}|${location}`;
}

const MAX_LISTED_OTHER_LOCATIONS = 25;

/**
 * Fold copies of one role (same employer and title) into a single card.  The
 * input must already be sorted: the first copy becomes the card and keeps its
 * position; the rest are listed on it with their own location and apply link.
 */
function groupByRole(results: ScoredInternshipSearchResult[]): ScoredInternshipSearchResult[] {
  const cards: ScoredInternshipSearchResult[] = [];
  const folded = new Map<string, { index: number; others: ScoredInternshipSearchResult[] }>();
  for (const result of results) {
    const key = roleKey(result);
    const group = folded.get(key);
    if (group) {
      group.others.push(result);
    } else {
      folded.set(key, { index: cards.length, others: [] });
      cards.push(result);
    }
  }
  for (const { index, others } of folded.values()) {
    if (others.length === 0) continue;
    const card = cards[index] as ScoredInternshipSearchResult;
    cards[index] = {
      ...card,
      otherLocations: others
        .slice(0, MAX_LISTED_OTHER_LOCATIONS)
        .map(({ id, location, applyUrl }) => ({ id, location, applyUrl })),
      otherLocationCount: others.length,
    };
  }
  return cards;
}

function preferRepresentative(
  a: ScoredInternshipSearchResult,
  b: ScoredInternshipSearchResult,
): ScoredInternshipSearchResult {
  // A direct employer/ATS link beats an aggregator link; then completeness.
  const direct = (result: ScoredInternshipSearchResult) => (isCompanyCareerResult(result) ? 1 : 0);
  if (direct(a) !== direct(b)) return direct(a) > direct(b) ? a : b;
  return resultCompleteness(b) > resultCompleteness(a) ? b : a;
}

function mergeDuplicate(
  current: ScoredInternshipSearchResult,
  incoming: ScoredInternshipSearchResult,
): ScoredInternshipSearchResult {
  const chosen = preferRepresentative(current, incoming);
  const other = chosen === current ? incoming : current;
  const sources = [
    ...new Set<InternshipSource>([
      ...(chosen.sources ?? [chosen.source]),
      ...(other.sources ?? [other.source]),
    ]),
  ];
  return {
    ...chosen,
    // The better apply link wins even when the other copy is the fuller card.
    applyUrl:
      applyLinkRank(other.applyUrl) < applyLinkRank(chosen.applyUrl)
        ? other.applyUrl
        : chosen.applyUrl,
    // Keep facts the representative lacks, but never invent new ones.
    postedAt: chosen.postedAt ?? other.postedAt,
    ...(chosen.salaryMin || chosen.salaryMax || !(other.salaryMin || other.salaryMax)
      ? {}
      : {
          salaryMin: other.salaryMin,
          salaryMax: other.salaryMax,
          salaryPeriod: other.salaryPeriod,
        }),
    matchScore: Math.max(chosen.matchScore, other.matchScore),
    sources,
  };
}

/**
 * Cross-source dedupe.
 * 1. Same canonical posting URL (host + path + requisition id) => same posting.
 * 2. Same company + exact title + primary location => same posting, but only
 *    when at least one copy came from an aggregator.  Two different direct
 *    employer URLs (distinct requisitions, e.g. two locations or seasons that
 *    happen to share a title) are kept separate.
 */
function dedupe(results: ScoredInternshipSearchResult[]): ScoredInternshipSearchResult[] {
  const byUrl = new Map<string, ScoredInternshipSearchResult>();
  const passthrough: ScoredInternshipSearchResult[] = [];
  for (const result of results) {
    const key = canonicalPostingUrl(result.applyUrl);
    if (!key) {
      passthrough.push(result);
      continue;
    }
    const current = byUrl.get(key);
    byUrl.set(key, current ? mergeDuplicate(current, result) : result);
  }

  const merged: ScoredInternshipSearchResult[] = [];
  const byIdentity = new Map<string, number>();
  for (const result of [...byUrl.values(), ...passthrough]) {
    const identity = postingIdentityKey(result);
    const index = byIdentity.get(identity);
    if (index === undefined) {
      byIdentity.set(identity, merged.length);
      merged.push(result);
      continue;
    }
    const current = merged[index] as ScoredInternshipSearchResult;
    const involvesAggregator =
      AGGREGATOR_SOURCES.has(current.source) || AGGREGATOR_SOURCES.has(result.source);
    if (involvesAggregator) {
      merged[index] = mergeDuplicate(current, result);
    } else {
      merged.push(result);
    }
  }
  return merged.map((result) => {
    const { applyVia: _stale, ...rest } = result;
    const applyVia = applyViaFor(result.applyUrl);
    return applyVia ? { ...rest, applyVia } : rest;
  });
}

/** Dated listings this old are ranked lower and marked "older" on the card. */
const OLDER_LISTING_DAYS = 60;
/** Age at which the ranking adjustment stops growing. */
const OLDEST_PENALTY_DAYS = 120;
const AGGREGATOR_LINK_ADJUSTMENT = -8;
const OLDER_LISTING_ADJUSTMENT = -6;
const OLDEST_LISTING_ADJUSTMENT = -14;

function listingAgeDays(postedAt: string | null | undefined, now: number): number | null {
  const posted = postingDateTimestamp(postedAt);
  return posted > 0 ? (now - posted) / DAY_MS : null;
}

/**
 * Points added to a result's score for ordering only (the percent shown on
 * the card is unchanged): -8 when the only apply link is a job board or
 * aggregator; -6 for a dated listing at 60 days, growing evenly to -14 at 120
 * days and beyond.  Undated listings are not adjusted.
 */
export function rankAdjustment(
  result: { applyVia?: string; postedAt: string | null },
  now = Date.now(),
): number {
  let adjustment = result.applyVia ? AGGREGATOR_LINK_ADJUSTMENT : 0;
  const age = listingAgeDays(result.postedAt, now);
  if (age !== null && age >= OLDER_LISTING_DAYS) {
    const progress = Math.min(
      1,
      (age - OLDER_LISTING_DAYS) / (OLDEST_PENALTY_DAYS - OLDER_LISTING_DAYS),
    );
    adjustment +=
      OLDER_LISTING_ADJUSTMENT + (OLDEST_LISTING_ADJUSTMENT - OLDER_LISTING_ADJUSTMENT) * progress;
  }
  return Math.round(adjustment);
}

/** Mark dated listings that are at least 60 days old. Run after dedupe, on merged cards. */
function flagOlderListings(
  results: ScoredInternshipSearchResult[],
  now = Date.now(),
): ScoredInternshipSearchResult[] {
  return results.map((result) => {
    const age = listingAgeDays(result.postedAt, now);
    const { ageFlag: _stale, ...rest } = result;
    return age !== null && age >= OLDER_LISTING_DAYS
      ? { ...rest, ageFlag: 'older' as const }
      : rest;
  });
}

function sortResults(
  results: ScoredInternshipSearchResult[],
  sort: 'relevance' | 'newest' = 'relevance',
  now = Date.now(),
): ScoredInternshipSearchResult[] {
  if (sort === 'newest') {
    return results.sort((a, b) => {
      const dateDiff = postingDateTimestamp(b.postedAt) - postingDateTimestamp(a.postedAt);
      if (dateDiff !== 0) return dateDiff;
      return b.matchScore - a.matchScore;
    });
  }
  const rank = new Map(
    results.map((result) => [result, result.matchScore + rankAdjustment(result, now)]),
  );
  return results.sort((a, b) => {
    const rankDiff = (rank.get(b) ?? 0) - (rank.get(a) ?? 0);
    if (rankDiff !== 0) return rankDiff;
    return postingDateTimestamp(b.postedAt) - postingDateTimestamp(a.postedAt);
  });
}

async function searchAdzuna(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  const appId = providerSecret('ADZUNA_APP_ID');
  const appKey = providerSecret('ADZUNA_APP_KEY');
  if (!appId || !appKey) {
    markSourceNotConfigured();
    return [];
  }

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
    // Adzuna salaries are annual; predicted (estimated) salaries are dropped
    // rather than shown as if the employer had published them.
    ...(String(job.salary_is_predicted ?? '0') !== '1' && (job.salary_min || job.salary_max)
      ? { salaryMin: job.salary_min, salaryMax: job.salary_max, salaryPeriod: 'year' as const }
      : {}),
    postedAt: normalizePostingDate(job.created),
    modality: inferModality(
      `${job.title} ${job.location?.display_name ?? ''}`,
      job.description ?? '',
    ),
    source: 'Adzuna',
  }));
}

/**
 * A provider's answer is kept in memory for as long as a repeated search is, so
 * the next search on this instance does not download, parse and map it again.
 * Failures are never kept.  A remembered answer still counts as a lookup.
 */
const PROVIDER_MEMORY_TTL_MS = 30 * 60_000;

async function remembered<T>(
  cache: TtlCache<T>,
  key: string,
  load: () => Promise<T | null>,
): Promise<T | null> {
  const known = cache.get(key);
  if (known) {
    markSourceUsed();
    return known.value;
  }
  const value = await load();
  if (value !== null) cache.set(key, value);
  return value;
}

const boardMemory = createTtlCache<InternshipSearchResult[]>({
  ttlMs: PROVIDER_MEMORY_TTL_MS,
  maxEntries: 100,
});

/** Search pages and job pages of companies that are asked per query (Workday, Eightfold and others). */
const pageMemory = createTtlCache<unknown>({ ttlMs: PROVIDER_MEMORY_TTL_MS, maxEntries: 800 });

function rememberedPage<T>(key: string, load: () => Promise<T | null>): Promise<T | null> {
  return remembered(pageMemory as TtlCache<T>, key, load);
}

async function searchBoard<T>(
  url: string,
  companyName: string,
  toResults: (data: T) => InternshipSearchResult[],
  cacheDaily = true,
): Promise<InternshipSearchResult[]> {
  const results = await remembered(boardMemory, `${companyName}|${url}`, async () => {
    const data = await fetchJson<T>(url, cacheDaily);
    const listings = data ? toResults(data) : [];
    // An empty board is cheap to ask again, and may be a provider hiccup.
    return listings.length > 0 ? listings : null;
  });
  return results ?? [];
}

function searchGreenhouseBoard(
  board: string,
  companyName: string,
): Promise<InternshipSearchResult[]> {
  return searchBoard<{ jobs?: GreenhouseJob[] }>(
    `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=false`,
    companyName,
    (data) =>
      (data.jobs ?? []).map((job) => ({
        id: stableId('Greenhouse', job.id, job.title, board),
        title: job.title,
        company: companyName,
        location: job.location?.name ?? 'Unknown',
        description: stripHtml(job.departments?.map((department) => department.name).join(', ')),
        applyUrl: job.absolute_url ?? `https://boards.greenhouse.io/${board}`,
        postedAt: normalizePostingDate(job.first_published),
        modality: inferModality(`${job.title} ${job.location?.name ?? ''}`, job.content ?? ''),
        source: 'Greenhouse',
      })),
  );
}

function searchLeverBoard(company: string, companyName: string): Promise<InternshipSearchResult[]> {
  return searchBoard<LeverJob[]>(
    `https://api.lever.co/v0/postings/${company}?mode=json`,
    companyName,
    (data) =>
      data.map((job) => ({
        id: stableId('Lever', job.id ?? job.hostedUrl ?? job.text ?? '', job.text ?? '', company),
        title: job.text ?? 'Internship',
        company: companyName,
        location: job.categories?.location ?? 'Unknown',
        description: stripHtml(job.descriptionPlain),
        applyUrl: job.hostedUrl ?? `https://jobs.lever.co/${company}`,
        postedAt: normalizeUnixPostingDate(job.createdAt),
        modality: inferModality(
          `${job.text ?? ''} ${job.categories?.location ?? ''}`,
          job.descriptionPlain ?? '',
        ),
        source: 'Lever',
      })),
  );
}

function searchAshbyBoard(company: string, companyName: string): Promise<InternshipSearchResult[]> {
  return searchBoard<{ jobs?: AshbyJob[] }>(
    `https://api.ashbyhq.com/posting-api/job-board/${company}`,
    companyName,
    (data) =>
      (data.jobs ?? []).map((job) => ({
        id: stableId('Ashby', job.id ?? job.jobUrl ?? job.title ?? '', job.title ?? '', company),
        title: job.title ?? 'Internship',
        company: companyName,
        location: job.location ?? 'Unknown',
        description: stripHtml(job.descriptionPlain),
        applyUrl: job.jobUrl ?? `https://jobs.ashbyhq.com/${company}`,
        postedAt: normalizePostingDate(job.publishedAt),
        modality: inferModality(
          `${job.title ?? ''} ${job.location ?? ''}`,
          job.descriptionPlain ?? '',
        ),
        source: 'Ashby',
      })),
    false,
  );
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
  return (
    preferredApplyUrl(options) ??
    options.find((url) => !isTemporarilyDisabledApplyUrl(url)) ??
    options[0]
  );
}

/** ISO codes that are also U.S. state codes are spelled out so "Pune, IN" is never read as Indiana. */
const COUNTRY_NAMES_BY_CODE: Record<string, string> = {
  CA: 'Canada',
  IN: 'India',
  GB: 'United Kingdom',
  UK: 'United Kingdom',
  DE: 'Germany',
  FR: 'France',
  CO: 'Colombia',
  AR: 'Argentina',
  ID: 'Indonesia',
  IL: 'Israel',
  GA: 'Gabon',
  MA: 'Morocco',
  PA: 'Panama',
  AU: 'Australia',
  IE: 'Ireland',
  NL: 'Netherlands',
  ES: 'Spain',
  IT: 'Italy',
  SG: 'Singapore',
  JP: 'Japan',
  CN: 'China',
  MX: 'Mexico',
  BR: 'Brazil',
  PL: 'Poland',
  PH: 'Philippines',
  CH: 'Switzerland',
  SE: 'Sweden',
};

function jSearchLocation(job: JSearchJob): string {
  const countryCode = stringValue(job.job_country)?.toUpperCase();
  const country =
    countryCode && countryCode !== 'US'
      ? (COUNTRY_NAMES_BY_CODE[countryCode] ?? countryCode)
      : null;
  const withCountry = (place: string) =>
    country && !normalizeLocationText(place).includes(normalizeLocationText(country))
      ? `${place}, ${country}`
      : place;
  const location = stringValue(job.job_location);
  if (location) return withCountry(location);
  const cityState = [job.job_city, job.job_state].map(stringValue).filter(Boolean).join(', ');
  if (cityState) return withCountry(cityState);
  if (countryCode === 'US') return 'United States';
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
  const salaryPeriod = normalizeProviderPeriod(job.job_salary_period);
  const arrangement = stringValue(job.work_arrangement);
  const modality =
    job.job_is_remote || arrangement === 'remote'
      ? 'remote'
      : arrangement === 'hybrid'
        ? 'hybrid'
        : inferModality(`${title} ${location}`, job.job_description ?? '');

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
    // A pay amount without a stated period is ambiguous (hourly vs annual), so it is not shown.
    ...(salaryPeriod && (salaryMin || salaryMax) ? { salaryMin, salaryMax, salaryPeriod } : {}),
    modality,
    source: 'JSearch',
  };
}

async function searchGoogleJobs(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
  paging: ProviderPaging = {},
): Promise<InternshipSearchResult[]> {
  const serpApiKey = providerSecret('SERPAPI_API_KEY');
  if (!serpApiKey) {
    markSourceNotConfigured();
    return [];
  }

  // Google Jobs is its own vertical: web-search operators such as `site:`
  // make it return nothing, and it has no `num` parameter (10 per page).
  // Employer/ATS apply links are preferred below instead.
  const params = new URLSearchParams({
    engine: 'google_jobs',
    api_key: serpApiKey,
    q: normalizeQuery(query, company, season),
    hl: 'en',
    gl: 'us',
  });
  const providerLocation = providerLocationFilter(location);
  if (providerLocation) params.set('location', providerLocation);
  // Google Jobs pages only by token (the `start` offset was discontinued):
  // the next page's token is in serpapi_pagination.next_page_token.
  if (paging.token) params.set('next_page_token', paging.token);

  const data = await fetchJson<{
    jobs_results?: SerpApiJob[];
    serpapi_pagination?: { next_page_token?: string };
    error?: string;
  }>(`https://serpapi.com/search.json?${params.toString()}`);
  if (data?.error) noteSource(redactProviderMessage(data.error));
  const nextToken = data?.serpapi_pagination?.next_page_token;
  if (nextToken) paging.onNextToken?.(nextToken);

  const mapped = (data?.jobs_results ?? []).flatMap((job): InternshipSearchResult[] => {
    const salary = parseSalaryText(job.detected_extensions?.salary);
    // Prefer an actual application page (employer/ATS first).  Google search
    // and share links are search pages, not postings, and are not used.
    const applyUrl = preferredApplyUrl([
      ...(job.apply_options ?? []).map((option) => option.link),
      ...(job.related_links ?? [])
        .filter((link) => /apply|job|career/i.test(link.text ?? ''))
        .map((link) => link.link),
    ]);
    if (!applyUrl || !job.title || !job.company_name) return [];

    return [
      {
        id: stableId('Google Jobs', job.job_id ?? applyUrl, job.title, job.company_name),
        title: job.title,
        company: job.company_name,
        // Never substitute the requested location for a missing one.
        location: job.location?.trim() || 'See posting',
        description: stripHtml([job.via, job.description].filter(Boolean).join(' - ')),
        applyUrl,
        ...salary,
        postedAt: normalizePostingDate(job.detected_extensions?.posted_at),
        modality: inferModality(`${job.title} ${job.location ?? ''}`, job.description ?? ''),
        source: 'Google Jobs',
      },
    ];
  });
  const returned = data?.jobs_results?.length ?? 0;
  if (returned > 0 && mapped.length === 0) {
    noteSource(`${returned} returned, none had a usable apply link`);
  }
  return mapped;
}

/** Hosts whose links are search/listing pages rather than a specific posting. */
const SEARCH_PAGE_HOSTS = ['google.com', 'bing.com', 'duckduckgo.com', 'yahoo.com'];

function isSearchPageUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (!hostMatches(host, SEARCH_PAGE_HOSTS)) return false;
    // google.com also hosts real postings (google.com/about/careers/...); only
    // its search/redirect pages are search pages.
    if (host === 'google.com' || host.endsWith('.google.com')) {
      if (/^\/about\/careers\//i.test(url.pathname)) return false;
      return (
        url.pathname === '/' ||
        /^\/(search|url|webhp|imgres)\b/i.test(url.pathname) ||
        url.searchParams.has('q')
      );
    }
    return true;
  } catch {
    return true;
  }
}

/**
 * Pick the best application URL: direct employer/ATS pages first, then
 * third-party boards; never search pages or temporarily disabled hosts.
 */
function preferredApplyUrl(candidates: Array<string | undefined | null>): string | undefined {
  const usable = candidates.filter(
    (url): url is string =>
      Boolean(url) && isHttpUrl(url as string) && !isSearchPageUrl(url as string),
  );
  return [...usable].sort((a, b) => applyLinkRank(a) - applyLinkRank(b))[0];
}

/**
 * How good an apply link is: 0 employer or ATS page, 1 any other site,
 * 2 a job board or aggregator, 3 a host whose links are currently not used.
 */
function applyLinkRank(url: string): 0 | 1 | 2 | 3 {
  if (isTemporarilyDisabledApplyUrl(url)) return 3;
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return 3;
  }
  if (
    hostMatches(host, COMPANY_CAREER_HOSTS) ||
    host.startsWith('careers.') ||
    host.startsWith('jobs.') ||
    host.includes('myworkdayjobs')
  ) {
    return 0;
  }
  if (hostMatches(host, THIRD_PARTY_BOARD_HOSTS) || hostMatches(host, AGGREGATOR_HOSTS)) return 2;
  return 1;
}

/** The job board or aggregator an apply link points at, or undefined for employer/other links. */
function applyViaFor(url: string): string | undefined {
  if (applyLinkRank(url) < 2) return undefined;
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    const known = [
      ...AGGREGATOR_HOSTS,
      ...THIRD_PARTY_BOARD_HOSTS,
      ...TEMPORARILY_DISABLED_RESULT_HOSTS,
    ].find((domain) => host === domain || host.endsWith(`.${domain}`));
    return known ?? host;
  } catch {
    return undefined;
  }
}

const AGGREGATOR_HOSTS = [
  'ziprecruiter.com',
  'monster.com',
  'simplyhired.com',
  'talent.com',
  'jooble.org',
  'careerbuilder.com',
  'adzuna.com',
  'builtin.com',
  // Measured on production 2026-12-15: about 1 result in 8 linked to one of these.
  'linkedin.com',
  'jobleads.com',
  'interninsider.me',
  'vaia.com',
  'bebee.com',
  'jobilize.com',
  'dice.com',
  'lensa.com',
];

function isHttpUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function looksLikeJSearchJob(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && ('job_title' in value || 'job_id' in value));
}

export function jSearchJobsFrom(data: unknown): JSearchJob[] | null {
  if (Array.isArray(data)) return data as JSearchJob[];
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  for (const key of ['jobs', 'data', 'results', 'items']) {
    if (Array.isArray(record[key])) return record[key] as JSearchJob[];
  }
  for (const value of Object.values(record)) {
    if (Array.isArray(value) && (value.length === 0 || looksLikeJSearchJob(value[0]))) {
      return value as JSearchJob[];
    }
  }
  return null;
}

async function searchJSearch(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
  paging: ProviderPaging = {},
): Promise<InternshipSearchResult[]> {
  const apiKey = providerSecret('JSEARCH_API_KEY');
  if (!apiKey) {
    markSourceNotConfigured();
    return [];
  }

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
  // search-v2 pages with the cursor from the previous response (it ignores `page`);
  // each page is billed as one request.
  if (paging.token) params.set('cursor', paging.token);

  const payload = await trackedFetchJson<{ data?: unknown }>(
    `https://api.openwebninja.com/jsearch/search-v2?${params.toString()}`,
    {
      cache: 'force-cache',
      next: { revalidate: PROVIDER_REVALIDATE_SECONDS },
      headers: {
        accept: 'application/json',
        'x-api-key': apiKey,
      },
    },
  );
  // search-v2 answers { status, request_id, parameters, data: { cursor, <jobs array> } };
  // the original endpoint answered data: JSearchJob[].  Accept either.
  const jobs = jSearchJobsFrom(payload?.data);
  const cursor =
    payload?.data && typeof payload.data === 'object'
      ? (payload.data as { cursor?: unknown }).cursor
      : null;
  if (typeof cursor === 'string' && cursor) paging.onNextToken?.(cursor);
  if (payload && !jobs) {
    const data = payload.data;
    const keys =
      data && typeof data === 'object'
        ? Object.keys(data as object)
            .slice(0, 8)
            .join(', ')
        : typeof data;
    noteSource(`unexpected response (data: ${keys})`);
  }
  const mapped = (jobs ?? [])
    .map(mapJSearchJob)
    .filter((job): job is InternshipSearchResult => Boolean(job));
  const returned = jobs?.length ?? 0;
  if (returned > 0 && mapped.length === 0) {
    noteSource(`${returned} returned, none usable (missing title, company or apply link)`);
  }
  return mapped;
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
      : inferModality(`${title} ${location ?? ''}`, job.description ?? '');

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
    ...(typeof job.min_annual_salary_usd === 'number' ||
    typeof job.max_annual_salary_usd === 'number'
      ? { salaryPeriod: 'year' as const }
      : {}),
    modality,
    source: 'TheirStack',
  };
}

async function searchTheirStack(
  query: string,
  location?: string | null,
  company?: string | null,
): Promise<InternshipSearchResult[]> {
  const apiKey = providerSecret('THEIRSTACK_API_KEY');
  if (!apiKey) {
    markSourceNotConfigured();
    return [];
  }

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

  const payload = await postProviderJson<{ data?: TheirStackJob[] }>(
    'https://api.theirstack.com/v1/jobs/search',
    body,
    { authorization: `Bearer ${apiKey}` },
  );
  return (payload?.data ?? [])
    .map(mapTheirStackJob)
    .filter((job): job is InternshipSearchResult => Boolean(job));
}

async function searchWebResults(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  const serpApiKey = providerSecret('SERPAPI_API_KEY');
  if (!serpApiKey) {
    markSourceNotConfigured();
    return [];
  }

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
    api_key: serpApiKey,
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
      const inferredCompany = webResultEmployer({
        applyUrl,
        title,
        siteName: result.source,
        company,
      });
      if (!inferredCompany) return null;
      return {
        id: stableId('Web Search', applyUrl, title, inferredCompany),
        title,
        company: inferredCompany,
        // Location comes only from the listing itself, never from the search filter.
        location: locationFromListingTitle(title) ?? 'See posting',
        description,
        applyUrl,
        postedAt: null,
        modality: inferModality(title, description),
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

/**
 * Extract an explicit "City, ST" from a listing title such as
 * "Software Intern - Austin, TX | Acme".  Returns null when absent.
 */
export function locationFromListingTitle(title: string): string | null {
  const match = title.match(
    /(?:\s[-–—|]\s*|\(\s*)([A-Z][A-Za-z .'-]{1,40},\s*(?:[A-Z]{2}|[A-Z][a-z]+(?: [A-Z][a-z]+)?))(?=\s*(?:$|[)|–—-]|,\s))/,
  );
  if (!match?.[1]) return null;
  const candidate = match[1].trim();
  return classifyLocation(candidate) === 'unknown' ? null : candidate;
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

/** Sites that list other employers' jobs; their name is never the employer. */
const JOB_SITE_HOSTS = [
  ...AGGREGATOR_HOSTS,
  ...THIRD_PARTY_BOARD_HOSTS,
  ...TEMPORARILY_DISABLED_RESULT_HOSTS,
  'wellfound.com',
  'handshake.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'smartrecruiters.com',
  'myworkdayjobs.com',
  'workday.com',
  'icims.com',
  'workable.com',
];

const JOB_SITE_NAMES = new Set([
  ...JOB_SITE_HOSTS.map((host) => host.split('.')[0] as string),
  'handshake',
  'publicweb',
  'unknowncompany',
]);

/** True for "LinkedIn", "linkedin.com", "Built In" and other job-site names. */
export function isJobSiteName(name: string): boolean {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\.(com|org|io|co|me|net)\b.*$/, '')
    .replace(/[^a-z0-9]/g, '');
  return normalized.length > 0 && JOB_SITE_NAMES.has(normalized);
}

/** Words that open an announcement, a question or a list, never an employer's name. */
const NOT_EMPLOYER_WORDS = new Set([
  'we',
  "we're",
  'were',
  'i',
  "i'm",
  'im',
  'now',
  'who',
  "who's",
  'whos',
  'is',
  'are',
  'still',
  'currently',
  'actively',
  'urgently',
  'our',
  'my',
  'your',
  'their',
  'they',
  "they're",
  'you',
  'this',
  'these',
  'those',
  'top',
  'best',
  'companies',
  'company',
  'startups',
  'employers',
  'firms',
  'recruiters',
  'team',
  'teams',
  'anyone',
  'someone',
  'everyone',
  'nobody',
  'people',
  'why',
  'how',
  'what',
  'where',
  'when',
  'which',
  'not',
  'no',
  'just',
  'also',
  'always',
  'jobs',
  'internships',
  'interns',
]);

/**
 * A captured phrase is taken as an employer only when it reads like a name:
 * a few words, the first with a capital letter or digit, and none of the words
 * that open "We're hiring", "Who is hiring?" or "Top 10 companies hiring".
 */
function looksLikeEmployerName(name: string): boolean {
  if (/[?!:]/.test(name) || /\s-\s/.test(name)) return false;
  const words = name.split(/\s+/);
  if (words.length > 5) return false;
  if (!/[A-Z0-9]/.test(words[0] ?? '')) return false;
  return !words.some((word) => NOT_EMPLOYER_WORDS.has(word.toLowerCase().replace(/[.,]/g, '')));
}

/**
 * Employer stated in a job-site listing title: "Acme hiring Data Intern in
 * Austin, TX | LinkedIn" or "Data Intern at Acme | Wellfound".  Returns null
 * when the title does not state one.
 */
export function employerFromListingTitle(title: string): string | null {
  const clean = (value: string | undefined) => {
    const name = value?.trim().replace(/\s+/g, ' ') ?? '';
    return name.length >= 2 &&
      name.length <= 60 &&
      !isJobSiteName(name) &&
      looksLikeEmployerName(name)
      ? name
      : null;
  };
  const hiring = title.match(/^(.{2,60}?)\s+(?:is\s+)?hiring\b/i);
  if (hiring) return clean(hiring[1]);
  // "… at Employer | Site": only trusted when a job-site name closes the title.
  const at = title.match(/\bat\s+([^|•·–—]{2,60}?)\s*[|•·–—-]\s*([^|•·–—-]+)$/);
  if (at && isJobSiteName(at[2] ?? '')) return clean(at[1]);
  return null;
}

/**
 * Employer for a web or social search result, from (in order) the person's
 * company filter, the link's own site, the listing title, or the result's
 * site name when the link is not on a job site.  Null when none states one.
 */
function webResultEmployer(input: {
  applyUrl: string;
  title: string;
  siteName?: string;
  company?: string | null;
}): string | null {
  const filtered = input.company?.trim();
  if (filtered) return filtered;
  const fromUrl = inferEmployerFromUrl(input.applyUrl);
  if (fromUrl) return fromUrl;
  const fromTitle = employerFromListingTitle(input.title);
  if (fromTitle) return fromTitle;
  let host = '';
  try {
    host = new URL(input.applyUrl).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
  const siteName = input.siteName?.trim();
  if (!siteName || hostMatches(host, JOB_SITE_HOSTS) || isJobSiteName(siteName)) return null;
  return siteName;
}

function mapSocialWebResult(
  result: SocialOrganicResult,
  _location?: string | null,
  company?: string | null,
): InternshipSearchResult | null {
  const applyUrl = result.link ?? result.url;
  const title = result.title;
  if (!applyUrl || !title) return null;
  const description = stripHtml(result.snippet ?? result.description) ?? 'Found on the public web.';
  const inferredCompany = webResultEmployer({
    applyUrl,
    title,
    siteName: result.source,
    company,
  });
  // No employer stated anywhere: showing the site's name as the employer would be made up.
  if (!inferredCompany) return null;
  return {
    id: stableId('Social Web', applyUrl, title, inferredCompany),
    title,
    company: inferredCompany,
    location: locationFromListingTitle(title) ?? 'See posting',
    description,
    applyUrl,
    postedAt: normalizePostingDate(result.date),
    modality: inferModality(title, description),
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
  const serpApiKey = providerSecret('SERPAPI_API_KEY');
  if (!serpApiKey) {
    markSourceNotConfigured();
    return [];
  }

  const params = new URLSearchParams({
    engine: 'google',
    api_key: serpApiKey,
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

async function searchSocialWebResults(
  query: string,
  location?: string | null,
  company?: string | null,
  season?: SearchOptions['season'],
): Promise<InternshipSearchResult[]> {
  if (!shouldSearchSocialWeb(query, company)) return [];
  return searchSerpApiSocialWebResults(query, location, company, season);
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
    listUrls.map((url) =>
      rememberedPage(url, () => fetchJson<{ content?: SmartRecruitersPosting[] }>(url)),
    ),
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
        ? rememberedPage(detailUrl, () => fetchJson<SmartRecruitersPostingDetails>(detailUrl))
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
        modality: inferModality(`${title} ${location}`, description ?? ''),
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
      const url = `https://www.amazon.jobs/en/search.json?${params.toString()}`;
      return rememberedPage(url, () => fetchJson<{ jobs?: AmazonJob[] }>(url));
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
      modality: inferModality(`${title} ${location}`, description ?? ''),
      source: 'Company Site',
    };
  });
}

interface CompanyAddress {
  /** Position in the directory: the first company listed wins. */
  position: number;
  name: string;
  /** Path the link must start with; '/' for any. */
  path: string;
  /** Also matches subdomains of the host. */
  subdomains: boolean;
}

/** Every host name in the company directory, so a link is looked up instead of compared with each. */
const COMPANY_ADDRESSES = (() => {
  const addresses = new Map<string, CompanyAddress[]>();
  const add = (host: string, address: CompanyAddress) => {
    const known = addresses.get(host);
    if (known) known.push(address);
    else addresses.set(host, [address]);
  };
  COMPANY_DIRECTORY.forEach(({ name, workday, domains }, position) => {
    if (workday) {
      add(workday.host.toLowerCase(), { position, name, path: '/', subdomains: false });
    }
    for (const domain of domains) {
      const [host = '', ...pathParts] = domain.toLowerCase().split('/');
      const path = `/${pathParts.filter(Boolean).join('/')}`;
      add(host, { position, name, path, subdomains: true });
    }
  });
  return addresses;
})();

function directoryCompanyAt(hostname: string, pathname: string): string | null {
  let best: CompanyAddress | null = null;
  const path = pathname.toLowerCase();
  // "a.b.com", then "b.com", then "com".
  for (let host = hostname; ; host = host.slice(host.indexOf('.') + 1)) {
    for (const address of COMPANY_ADDRESSES.get(host) ?? []) {
      if (
        (address.subdomains || host === hostname) &&
        (address.path === '/' || path.startsWith(address.path)) &&
        (!best || address.position < best.position)
      ) {
        best = address;
      }
    }
    if (!host.includes('.')) return best?.name ?? null;
  }
}

/** Asked again for the same links by every company search, so the answer is kept. */
export const inferEmployerFromUrl = memoizeString(inferEmployerFromUrlUncached);

function inferEmployerFromUrlUncached(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.replace(/^www\./, '').toLowerCase();
    const configuredCompany = directoryCompanyAt(hostname, url.pathname);
    if (configuredCompany) return configuredCompany;

    const workdayTenant = hostname.match(/^([a-z0-9_-]+)\.wd\d+\.myworkdayjobs\.com$/i)?.[1];
    const sharedBoardTenant =
      hostname === 'jobs.ashbyhq.com' ||
      hostname === 'jobs.lever.co' ||
      hostname === 'boards.greenhouse.io' ||
      hostname === 'job-boards.greenhouse.io'
        ? url.pathname.split('/').filter(Boolean)[0]
        : null;
    // An embedded Greenhouse form names its board in ?for=, not in the path.
    const tenant =
      sharedBoardTenant === 'embed'
        ? url.searchParams.get('for')
        : (workdayTenant ?? sharedBoardTenant);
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

/**
 * node:https request (Workday needs cookie handling that fetch hides).  The
 * timeout covers the *whole* exchange including the body: the previous
 * req.setTimeout() was a socket-idle timer, so a slowly trickling body could
 * keep a search open indefinitely.
 */
function requestText(
  url: string,
  options: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string | number>;
    body?: string;
  } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; text: string }> {
  return runLimited(
    (signal) =>
      new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason ?? new Error('Search source timed out'));
          return;
        }
        const req = httpsRequest(
          url,
          {
            method: options.method ?? 'GET',
            headers: options.headers,
            signal,
          },
          (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              text += chunk;
              if (text.length > 5_000_000) req.destroy(new Error('Response too large'));
            });
            res.on('error', reject);
            res.on('end', () => {
              resolve({
                status: res.statusCode ?? 0,
                headers: res.headers,
                text,
              });
            });
          },
        );
        req.on('error', reject);
        if (options.body) req.write(options.body);
        req.end();
      }),
  );
}

interface WorkdayRequest {
  body?: unknown;
  /** Asked only when the request is really sent. */
  cookie: () => Promise<string | undefined>;
  referer: string;
}

/** Workday JSON request: POST when `body` is given, GET otherwise. */
function workdayJson<T>(url: string, request: WorkdayRequest): Promise<T | null> {
  const payload = request.body === undefined ? undefined : JSON.stringify(request.body);
  return rememberedPage(`${url} ${payload ?? ''}`, () =>
    sendWorkdayRequest<T>(url, payload, request),
  );
}

async function sendWorkdayRequest<T>(
  url: string,
  payload: string | undefined,
  { cookie: sessionCookie, referer }: WorkdayRequest,
): Promise<T | null> {
  const cookie = await sessionCookie();
  try {
    const response = await requestText(url, {
      ...(payload === undefined ? {} : { method: 'POST', body: payload }),
      headers: {
        accept: 'application/json',
        ...(payload === undefined
          ? {}
          : {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
            }),
        'user-agent': 'Mozilla/5.0',
        ...(cookie ? { cookie } : {}),
        referer,
      },
    });
    if (response.status < 200 || response.status >= 300) {
      recordFailure(failureKindForStatus(response.status), url, response.status);
      return null;
    }
    return JSON.parse(response.text) as T;
  } catch (error) {
    recordFailure(failureKindForError(error), url);
    return null;
  }
}

function matchesRequestedRole(query: string, title: string, description: string): boolean {
  if (!isFocusedRoleSearch(query)) return true;
  return roleRelevanceForResult({ title, company: '', description }, query) !== null;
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
    matchesRequestedRole(query, title, description)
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
  let session: Promise<string | undefined> | undefined;
  const cookie = () => {
    session ??= requestText(sessionUrl, {
      headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0' },
    }).then(
      (response) => cookieHeader(nodeSetCookieValues(response.headers)),
      () => undefined,
    );
    return session;
  };
  const pageCount = fullCompanyScan ? 4 : 2;
  const pageSize = 20;
  // Fetch page 1 of every variant in parallel; only fetch further pages when a
  // page came back full.  (Previously every variant fetched every page up
  // front: 8 variants x 2-4 pages of mostly empty requests per employer.)
  const searchVariant = async (variant: string): Promise<WorkdayJob[]> => {
    const collected: WorkdayJob[] = [];
    for (let page = 0; page < pageCount; page += 1) {
      const response = await workdayJson<{ jobPostings?: WorkdayJob[] }>(url, {
        body: { appliedFacets: {}, limit: pageSize, offset: page * pageSize, searchText: variant },
        cookie,
        referer: sessionUrl,
      });
      const postings = response?.jobPostings ?? [];
      collected.push(...postings);
      if (postings.length < pageSize) break;
    }
    return collected;
  };
  const searchResults = await Promise.allSettled(
    workdaySearchVariants(query).slice(0, 5).map(searchVariant),
  );
  const uniqueJobs = new Map<string, WorkdayJob>();
  for (const result of searchResults) {
    if (result.status !== 'fulfilled') continue;
    for (const job of result.value) {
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
        ? workdayJson<{ jobPostingInfo?: WorkdayJobPostingInfo }>(detailUrl, {
            cookie,
            referer: sessionUrl,
          })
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
    const salary = parseSalaryText(description);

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
        ...salary,
        applyUrl,
        postedAt: normalizeWorkdayPostedAt(job),
        modality: inferModality(`${title} ${location}`, description),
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

  const eightfold = entry.eightfold;
  // Variants run in parallel; pages within a variant stay sequential because
  // each page decides whether another is needed.  (Previously all variants
  // and pages were sequential: up to 20 x 6.5s for a company search.)
  const searchVariant = async (variant: string): Promise<EightfoldJob[]> => {
    const collected: EightfoldJob[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({
        domain: eightfold.domain,
        start: String(page * 10),
      });

      let url: string;
      if (eightfold.api === 'pcsx') {
        params.set('query', normalizeQuery(variant));
        params.set('location', '');
        url = `${eightfold.baseUrl}/api/pcsx/search?${params.toString()}`;
      } else {
        params.set('hl', 'en');
        params.set('query', normalizeQuery(variant));
        url = `${eightfold.baseUrl}/api/apply/v2/jobs?${params.toString()}`;
      }

      const data = await rememberedPage(url, () =>
        fetchJson<{
          data?: { positions?: EightfoldJob[] };
          positions?: EightfoldJob[];
        }>(url, false),
      );
      const pageJobs = data?.data?.positions ?? data?.positions ?? [];
      collected.push(...pageJobs);
      if (pageJobs.length < 10) break;
    }
    return collected;
  };
  const settled = await Promise.allSettled(
    internshipFocusedQueryVariants(query).slice(0, 5).map(searchVariant),
  );
  const jobs = settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));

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

// ---------------------------------------------------------------------------
// Curated public internship lists (SimplifyJobs, coawp)
// ---------------------------------------------------------------------------

const CURATED_RESULT_CAP = 250;

type CuratedSource = Extract<InternshipSource, 'SimplifyJobs' | 'coawp'>;

/** Kept in memory per instance: filtering them again costs no request. */
const CURATED_LISTS: Record<CuratedSource, () => Promise<CuratedLoad>> = {
  SimplifyJobs: () => loadSimplifyListings(),
  coawp: () => loadCoawpListings(),
};
const CURATED_SOURCES = Object.keys(CURATED_LISTS) as CuratedSource[];

function isCuratedSource(source: string): source is CuratedSource {
  return (CURATED_SOURCES as string[]).includes(source);
}

/** The season and year a list's term names ("Summer 2027"), or null. */
const termCycle = memoizeString((term: string): { season: string; year: number } | null => {
  const match = normalizeText(term).match(/\b(summer|fall|spring|winter)\s+(20\d{2})\b/);
  return match?.[1] && match[2] ? { season: match[1], year: Number(match[2]) } : null;
}, 1000);

function termIsPastCycle(term: string, now: number): boolean {
  const cycle = termCycle(term);
  return cycle ? isPastSeasonCycle(cycle.season, cycle.year, now) : false;
}

/** A listing with the facts every search asks of it, worked out once per copy of the list. */
interface PreparedListing {
  listing: CuratedListing;
  terms: string[];
  location: string;
  modality: InternshipSearchResult['modality'];
  roleText: RoleText;
  result: InternshipSearchResult | null;
}

const preparedLists = new WeakMap<CuratedListing[], PreparedListing[]>();

function preparedListings(listings: CuratedListing[]): PreparedListing[] {
  let prepared = preparedLists.get(listings);
  if (!prepared) {
    prepared = listings.map((listing) => {
      const location = listing.locations.join('; ') || 'See posting';
      return {
        listing,
        terms: listing.terms.filter((term) => term && term !== 'N/A'),
        location,
        modality: listing.modality ?? inferModality(`${listing.title} ${location}`),
        roleText: new RoleText(listing.title, listing.company, listing.category ?? ''),
        result: null,
      };
    });
    preparedLists.set(listings, prepared);
  }
  return prepared;
}

function preparedResult(source: CuratedSource, prepared: PreparedListing): InternshipSearchResult {
  // A date still in the future reads as unknown, so it is looked at again next time.
  if (!prepared.result || (!prepared.result.postedAt && prepared.listing.datePosted)) {
    prepared.result = curatedListingToResult(source, prepared);
  }
  return prepared.result;
}

function curatedListingToResult(
  source: CuratedSource,
  { listing, terms, location, modality }: PreparedListing,
): InternshipSearchResult {
  const details = [
    terms.length > 0 ? `${terms.join(', ')} internship` : 'Internship',
    listing.category,
    listing.sponsorship && listing.sponsorship !== 'Other' ? listing.sponsorship : undefined,
  ].filter(Boolean);
  return {
    id: stableId(source, listing.id, listing.title, listing.company),
    title: listing.title,
    company: listing.company,
    location,
    description: `${details.join(' · ')}.`,
    applyUrl: listing.url,
    postedAt: normalizeUnixPostingDate(listing.datePosted),
    modality,
    source,
    ...(terms.length > 0 ? { terms } : {}),
  };
}

async function searchCuratedListings(
  source: CuratedSource,
  query: string,
  options: {
    location?: string | null;
    includeNonUs?: boolean;
    company?: string | null;
    season?: SearchOptions['season'];
  },
): Promise<InternshipSearchResult[]> {
  const load = await CURATED_LISTS[source]();
  if (load.state === 'pending') return []; // cold instance: reported as skipped
  markSourceUsed();
  if (load.state === 'failed') {
    recordFailure('error', 'raw.githubusercontent.com');
    return [];
  }
  const now = Date.now();
  const focused = isFocusedRoleSearch(query);
  const policy = { location: options.location, includeNonUs: options.includeNonUs };
  const matches: InternshipSearchResult[] = [];
  for (const prepared of preparedListings(load.listings)) {
    const { terms } = prepared;
    if (terms.length > 0 && terms.every((term) => termIsPastCycle(term, now))) continue;
    if (options.season) {
      const seasonal = terms.filter((term) => /\b(summer|fall|spring|winter)\b/i.test(term));
      if (
        seasonal.length > 0 &&
        !seasonal.some((term) => normalizeText(term).includes(options.season as string))
      ) {
        continue;
      }
    }
    if (!matchesSearchLocationPolicy(prepared.location, policy, prepared.modality)) continue;
    if (focused && !roleRelevance(prepared.roleText, query)) continue;
    const result = preparedResult(source, prepared);
    if (options.company && !matchesCompanyResult(result, options.company)) continue;
    matches.push(result);
  }
  return newestFirst(matches).slice(0, CURATED_RESULT_CAP);
}

/** Sorted by posting date, reading each date once. */
function newestFirst(results: InternshipSearchResult[]): InternshipSearchResult[] {
  return results
    .map((result) => ({ result, posted: postingDateTimestamp(result.postedAt) }))
    .sort((a, b) => b.posted - a.posted)
    .map(({ result }) => result);
}

// ---------------------------------------------------------------------------
// Natural-language query interpretation
// ---------------------------------------------------------------------------

export interface QueryInterpretation {
  original: string;
  /** Role/keyword text used for matching and provider queries. */
  roleQuery: string;
  corrections: Array<{ from: string; to: string }>;
  /** Location found in the text ("... in Austin, TX"), applied only when no location filter was chosen. */
  location: string | null;
  season: 'summer' | 'fall' | null;
  modality: 'remote' | 'hybrid' | 'on-site' | null;
  /** Recognized fields, e.g. ["software engineering", "data science"]. */
  fields: string[];
  /** Constraints we understood but cannot filter on (e.g. pay). */
  ignored: string[];
  /** Related fields whose listings were added because the search was thin. */
  widenedWith?: string[];
}

function isRecognizedPlace(candidate: string): boolean {
  const normalized = normalizeLocationText(candidate);
  if (!normalized) return false;
  if (isWorldwideLocationFilter(candidate) || isUsLocationFilter(candidate)) return true;
  if (US_CITY_SHORTHANDS[normalized]) return true;
  if (/^[A-Z]{2}$/.test(candidate.trim())) return US_STATE_CODE_ALIASES.has(normalized);
  if (stateAliasesForFilter(candidate).length > 0) return true;
  if (classifyLocation(candidate) !== 'unknown') return true;
  return false;
}

/** Large cities people type that need no entry in US_CITY_STATES (listings write their state). */
const MORE_QUERY_CITIES = [
  'albuquerque',
  'arlington',
  'baltimore',
  'boulder',
  'brooklyn',
  'buffalo',
  'cincinnati',
  'cleveland',
  'colorado springs',
  'columbus',
  'coral gables',
  'fort worth',
  'hartford',
  'irvine',
  'jacksonville',
  'kansas city',
  'las vegas',
  'louisville',
  'manhattan',
  'memphis',
  'milwaukee',
  'new haven',
  'new orleans',
  'oakland',
  'oklahoma city',
  'omaha',
  'richmond',
  'sacramento',
  'san antonio',
  'santa monica',
  'stamford',
  'tucson',
  'tulsa',
  'west palm beach',
];
const QUERY_CITIES = new Set([...Object.keys(US_CITY_STATES), ...MORE_QUERY_CITIES, 'new york']);
const QUERY_PLACES = new Set([
  ...QUERY_CITIES,
  ...Object.keys(US_CITY_SHORTHANDS),
  ...Object.keys(US_STATE_ALIASES),
]);
/** State codes that are not also a role word ("PR", "IT" and "ME" are). */
const QUERY_STATE_CODES = new Set(['NY', 'NJ', 'CA', 'TX', 'FL', 'IL']);
const QUERY_FILLER =
  /^(?:interns?|internships?|co-?ops?|jobs?|roles?|opportunities|summer|fall|autumn|spring|winter|20\d{2})$/i;
/** "University of Miami", "Bank of New York": the place belongs to a name. */
const NAME_BEFORE_PLACE =
  /^(?:of|at|the|and|or|&|university|college|bank|port|state|greater|central|north|northern|south|southern|east|eastern|west|western)$/i;
const NAME_AFTER_PLACE =
  /^(?:group|company|co|inc|llc|corp|corporation|partners|university|college|state)$/i;
const MAX_PLACE_WORDS = 4;

function isQueryPlace(words: string[]): boolean {
  // A dash or bracket around the place is punctuation, not part of it.
  if (words.some((word) => !/^[a-z]/i.test(word))) return false;
  const text = words.join(' ').replace(/[^a-z]+$/i, '');
  if (QUERY_PLACES.has(normalizeLocationText(text))) return true;
  if (words.length === 1) return QUERY_STATE_CODES.has(text);
  const code = normalizeLocationText(words[words.length - 1] ?? '');
  return (
    code.length === 2 &&
    US_STATE_CODE_ALIASES.has(code) &&
    QUERY_CITIES.has(normalizeLocationText(words.slice(0, -1).join(' ')))
  );
}

/** True when the words open with a role ("product management ..."), not with the rest of a name. */
function opensWithRole(words: string[]): boolean {
  if (words.some((word) => NAME_AFTER_PLACE.test(word))) return false;
  for (let length = 1; length <= Math.min(3, words.length); length++) {
    if (recognizedRoleFields(words.slice(0, length).join(' ')).length === 0) continue;
    // "Scientific marketing" is recognized without its first word, so that word is a name.
    return length === 1 || recognizedRoleFields(words.slice(1, length).join(' ')).length === 0;
  }
  return false;
}

/**
 * A U.S. place typed without "in": "product management miami", "NYC marketing
 * internship".  Only known places at the end or the start of the query count,
 * and never one that is part of an employer or school name.
 */
function findBarePlace(text: string): { place: string; rest: string } | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const isFiller = (word: string | undefined) =>
    word !== undefined && (QUERY_FILLER.test(word.replace(/,$/, '')) || /^[^a-z0-9]+$/i.test(word));
  let start = 0;
  let end = words.length;
  while (start < end && isFiller(words[start])) start++;
  while (end > start && isFiller(words[end - 1])) end--;

  const without = (from: number, to: number) => ({
    place: words
      .slice(from, to)
      .join(' ')
      .replace(/[^a-z]+$/i, ''),
    rest: [...words.slice(0, from), ...words.slice(to)]
      .join(' ')
      .replace(/[\s,\u2013\u2014-]+$/, ''),
  });
  for (let length = Math.min(MAX_PLACE_WORDS, end - start); length >= 1; length--) {
    const from = end - length;
    if (!isQueryPlace(words.slice(from, end))) continue;
    const before = from > start ? (words[from - 1] ?? '') : '';
    if (NAME_BEFORE_PLACE.test(before) || QUERY_STATE_CODES.has(before)) return null;
    return without(from, end);
  }
  for (let length = Math.min(MAX_PLACE_WORDS, end - start - 1); length >= 1; length--) {
    const to = start + length;
    if (!isQueryPlace(words.slice(start, to))) continue;
    const rest = words.slice(to, end);
    const isBostonConsulting =
      /^boston$/i.test(words[start] ?? '') && /^consulting$/i.test(rest[0] ?? '');
    return !isBostonConsulting && opensWithRole(rest) ? without(start, to) : null;
  }
  return null;
}

export function interpretSearchQuery(raw: string): QueryInterpretation {
  const original = raw.trim();
  let text = ` ${original} `;
  const ignored: string[] = [];
  let modality: QueryInterpretation['modality'] = null;
  let location: string | null = null;
  let season: QueryInterpretation['season'] = null;

  const pay = text.match(
    /\$\s?\d[\d,]*(?:\.\d+)?\s*k?\+?(?:\s*(?:\/|per|a|an)\s*(?:hour|hr|month|mo|year|yr|week|wk))?/i,
  );
  if (pay) {
    ignored.push(`pay "${pay[0].trim()}" (pay is shown when listed but not used as a filter)`);
    text = text.replace(pay[0], ' ');
  }

  if (/\b(fully\s+)?remote\b/i.test(text)) {
    modality = 'remote';
    text = text.replace(/\b(fully\s+)?remote\b/gi, ' ');
  } else if (/\bhybrid\b/i.test(text)) {
    modality = 'hybrid';
    text = text.replace(/\bhybrid\b/gi, ' ');
  } else if (/\b(on[-\s]?site|in[-\s]?person|in[-\s]office)\b/i.test(text)) {
    modality = 'on-site';
    text = text.replace(/\b(on[-\s]?site|in[-\s]?person|in[-\s]office)\b/gi, ' ');
  }

  const placePattern =
    /\b(?:in|near|around|based in)\s+([A-Za-z][A-Za-z.' -]*?(?:,\s*[A-Za-z]{2,}(?:\s[A-Za-z]+)?)?)(?=\s*(?:[,;()]|$|\s(?:for|with|starting|during|summer|fall|spring|winter|20\d\d)\b))/i;
  const place = text.match(placePattern);
  if (place?.[1]) {
    const candidate = place[1].trim().replace(/[.,]+$/, '');
    if (isRecognizedPlace(candidate)) {
      location = candidate;
      text = text.replace(place[0], ' ');
    }
  }
  if (!location) {
    const bare = findBarePlace(text);
    if (bare) {
      location = bare.place;
      text = bare.rest;
    }
  }

  const seasonMatch = text.match(/\b(summer|fall|autumn)\b/i);
  if (seasonMatch?.[1]) season = seasonMatch[1].toLowerCase() === 'summer' ? 'summer' : 'fall';

  text = text
    .replace(/\s+/g, ' ')
    .replace(/[,;]+\s*$/g, '')
    .replace(/\s+(in|near|for|with|at)\s*$/i, '')
    .trim();
  const correction = correctRoleSpelling(text);
  const roleQuery = (correction?.corrected ?? text).trim() || 'internship';

  return {
    original,
    roleQuery,
    corrections: correction?.changes ?? [],
    location,
    season,
    modality,
    fields: recognizedRoleFields(roleQuery),
    ignored,
  };
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

/** Everything scoring needs besides the listings themselves. */
interface ScoringContext {
  options: SearchOptions;
  query: string;
  queryTerms: string[];
  profileSignals: ProfileSignal[];
  profileLocations: string[];
  modalityPreference?: InternshipSearchResult['modality'] | null;
  /**
   * One search's answers to passesListingFilters.  Every pass of a search (the main
   * field, each related field, a re-score after more results) asks about the same
   * place and employer, and the place check is the costly part of a pass.
   */
  eligibility?: WeakMap<InternshipSearchResult, boolean>;
}

/** Lowest shown score a listing needs to appear in results. */
const MIN_MATCH_SCORE = 28;

let scoringPasses = 0;
let eligibilityChecks = 0;

/** The filters that do not depend on the field searched: link, host, place and employer. */
function passesListingFilters(result: InternshipSearchResult, options: SearchOptions): boolean {
  eligibilityChecks += 1;
  if (!isHttpUrl(result.applyUrl)) return false;
  if (usesTemporarilyDisabledHost(result)) return false;
  if (
    !matchesSearchLocationPolicy(
      result.location,
      { location: options.location, includeNonUs: options.includeNonUs },
      result.modality,
    )
  ) {
    return false;
  }
  return matchesCompanyResult(result, options.company);
}

/** Whether a listing is an internship with a real posting link. No search changes the answer. */
const openPostings = new WeakMap<InternshipSearchResult, boolean>();

function isOpenInternshipPosting(result: InternshipSearchResult): boolean {
  let open = openPostings.get(result);
  if (open === undefined) {
    open = isInternshipFocused(result) && isActionablePosting(result);
    openPostings.set(result, open);
  }
  return open;
}

/** Each raw listing that passes the search's filters, paired with its scored copy. */
function scoreCandidates(
  raw: InternshipSearchResult[],
  context: ScoringContext,
  minScore = MIN_MATCH_SCORE,
): Array<{ original: InternshipSearchResult; candidate: ScoredInternshipSearchResult }> {
  const {
    options,
    query: effectiveQuery,
    queryTerms,
    profileSignals,
    profileLocations,
    modalityPreference = null,
  } = context;
  scoringPasses += 1;
  const focused = isFocusedRoleSearch(effectiveQuery);
  const scored: Array<{
    original: InternshipSearchResult;
    candidate: ScoredInternshipSearchResult;
  }> = [];
  for (const result of raw) {
    if (!result.title || !result.company || !result.applyUrl) continue;
    // Most of a company board is ordinary jobs: leave those out before anything else.
    if (!isOpenInternshipPosting(result)) continue;
    let eligible = context.eligibility?.get(result);
    if (eligible === undefined) {
      eligible = passesListingFilters(result, options);
      context.eligibility?.set(result, eligible);
    }
    if (!eligible) continue;
    if (
      (focused || shouldRequireRoleRelevance(result)) &&
      !isRelevantToSearch(result, effectiveQuery, options.company)
    ) {
      continue;
    }
    const relevance = focused ? roleRelevanceForResult(result, effectiveQuery) : null;
    const matchScore = scoreResult(result, queryTerms, {
      location: options.location,
      company: options.company,
      season: options.season,
      profileSignals,
      profileLocations,
      relevance,
      modality: modalityPreference,
    });
    const candidate: ScoredInternshipSearchResult = {
      ...result,
      seasonMatch: seasonSignalForResult(result),
      fitReasons: fitReasonsForResult(result, profileSignals, options.profile),
      ...(relevance ? { relevance } : {}),
      matchScore,
    };
    if (matchScore >= minScore && !isStaleInternshipResult(candidate)) {
      scored.push({ original: result, candidate });
    }
  }
  return scored;
}

function scoreAndFilterResults(
  raw: InternshipSearchResult[],
  context: ScoringContext,
): ScoredInternshipSearchResult[] {
  return scoreCandidates(raw, context).map((entry) => entry.candidate);
}

/**
 * One pass over the pool: the scored results to show, and every original that
 * passes the search's non-personal filters whatever its score (what a repeat
 * search needs to keep, since another caller's profile may score it higher).
 */
function scorePool(
  raw: InternshipSearchResult[],
  context: ScoringContext,
): { scored: ScoredInternshipSearchResult[]; passing: InternshipSearchResult[] } {
  const entries = scoreCandidates(raw, context, Number.NEGATIVE_INFINITY);
  return {
    scored: entries
      .filter((entry) => entry.candidate.matchScore >= MIN_MATCH_SCORE)
      .map((entry) => entry.candidate),
    passing: entries.map((entry) => entry.original),
  };
}

/** Repeat searches reuse provider results for this long. */
export const SEARCH_CACHE_TTL_MS = 30 * 60_000;
export const SEARCH_CACHE_MAX_ENTRIES = 20;
/** A broad search's pool is too large to hold in memory; it is fetched each time. */
const SEARCH_CACHE_MAX_RESULTS = 2000;

interface CachedSearch {
  /** Provider listings that pass the search's non-personal filters (never scores or fit reasons). */
  raw: InternshipSearchResult[];
  diagnostics: SourceDiagnostic[];
  /** The search that filled this entry was thin and showed related fields. */
  widened: boolean;
}

const searchCache = createTtlCache<CachedSearch>({
  ttlMs: SEARCH_CACHE_TTL_MS,
  maxEntries: SEARCH_CACHE_MAX_ENTRIES,
});

/** Identifies the listings a search fetches.  Never the profile, sort order or limit. */
export function searchCacheKey(options: SearchOptions): string {
  // Raw text, lower-cased: stripping to Latin letters would give every Cyrillic or
  // Chinese query the same key, and "c++", "c#" and "c" must stay distinct.
  const text = (value?: string | null) => (value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  return JSON.stringify([
    text(options.query),
    text(options.location),
    text(options.company),
    options.season ?? '',
    Boolean(options.includeNonUs),
    Boolean(options.widen),
  ]);
}

/**
 * The listings worth keeping for a repeat search: those that passed the main
 * query's non-personal filters, plus (on a widened search) those that pass a
 * related field's, judged without any profile and without the score cutoff.
 */
function cacheablePool(
  raw: InternshipSearchResult[],
  passing: InternshipSearchResult[],
  context: ScoringContext,
  relatedFields: string[],
): InternshipSearchResult[] {
  if (relatedFields.length === 0) return passing;
  const neutral: ScoringContext = {
    ...context,
    options: { ...context.options, profile: null },
    profileSignals: [],
    profileLocations: [],
  };
  const keep = new Set<InternshipSearchResult>(passing);
  for (const query of relatedFields) {
    const entries = scoreCandidates(
      raw,
      { ...neutral, query, queryTerms: roleMatchTermsFor(query) },
      Number.NEGATIVE_INFINITY,
    );
    for (const entry of entries) keep.add(entry.original);
  }
  return raw.filter((result) => keep.has(result));
}

/**
 * Listings that match a related field by title but not the search itself.
 * They are labelled, capped below a strong match and shown after direct matches.
 */
function relatedFieldMatches(
  raw: InternshipSearchResult[],
  context: ScoringContext,
  fields: string[],
  direct: ScoredInternshipSearchResult[],
): ScoredInternshipSearchResult[] {
  if (fields.length === 0) return [];
  const takenIds = new Set(direct.map((result) => result.id));
  const takenPostings = new Set(direct.map(postingIdentityKey));
  const related: ScoredInternshipSearchResult[] = [];
  for (const field of fields) {
    const matches = scoreAndFilterResults(raw, {
      ...context,
      query: field,
      queryTerms: roleMatchTermsFor(field),
    });
    for (const match of matches) {
      if (match.relevance !== 'title') continue;
      if (takenIds.has(match.id) || takenPostings.has(postingIdentityKey(match))) continue;
      takenIds.add(match.id);
      related.push({
        ...match,
        relevance: 'related',
        relatedField: field,
        matchScore: Math.min(match.matchScore, RELATED_FIELD_SCORE_CAP),
      });
    }
  }
  return related;
}

/** Dedupe, order and (optionally) group: direct matches first, related-field matches after. */
function assembleCards(
  direct: ScoredInternshipSearchResult[],
  related: ScoredInternshipSearchResult[],
  options: SearchOptions,
  now = Date.now(),
): ScoredInternshipSearchResult[] {
  const ordered = (results: ScoredInternshipSearchResult[]) =>
    sortResults(flagOlderListings(dedupe(results)), options.sort, now).map((result) => ({
      ...result,
      rankScore: result.matchScore + rankAdjustment(result, now),
    }));
  const all = [...ordered(direct), ...ordered(related)];
  return options.groupLocations ? groupByRole(all) : all;
}

export interface SearchDiagnostics {
  outcome: SearchOutcome;
  durationMs: number;
  sources: SourceDiagnostic[];
  failedSources: string[];
  unconfiguredSources: string[];
  /** Present when the caller allowed the repeat-search cache. */
  cache?: { status: 'hit' | 'miss'; ageMs?: number };
}

export interface InternshipSearchResponse {
  results: InternshipSearchResult[];
  diagnostics: SearchDiagnostics;
  interpretation: QueryInterpretation;
}

export interface SearchRunOptions {
  /** Cancels outbound requests (e.g. the HTTP client disconnected). */
  signal?: AbortSignal | null;
  /** Overall budget for the primary provider phase. */
  deadlineMs?: number;
  /** Reuse provider results from an identical search in the last 30 minutes (search page only). */
  useCache?: boolean;
}

/** Applies the query interpretation (location, season, modality, spelling) to the request. */
function deriveEffectiveSearch(options: SearchOptions): {
  interpretation: QueryInterpretation;
  effective: SearchOptions;
  modalityPreference: InternshipSearchResult['modality'] | null;
} {
  const interpretation = interpretSearchQuery(options.query.trim() || 'internship');
  const interpretedWorldwide = isWorldwideLocationFilter(interpretation.location);
  const explicitLocation = options.location?.trim() || null;
  const location =
    explicitLocation ??
    (interpretedWorldwide
      ? null
      : (interpretation.location ?? (interpretation.modality === 'remote' ? 'Remote' : null)));
  const effective: SearchOptions = {
    ...options,
    query: interpretation.roleQuery,
    location,
    season: options.season ?? interpretation.season,
    includeNonUs: options.includeNonUs || (!explicitLocation && interpretedWorldwide),
  };
  const modalityPreference =
    interpretation.modality && interpretation.modality !== 'remote'
      ? interpretation.modality
      : null;
  return { interpretation, effective, modalityPreference };
}

/**
 * Full search with per-source diagnostics.  Every provider runs under one
 * deadline; a slow source is reported as timed out instead of holding the
 * whole response, and results from completed sources are still returned.
 */
export async function searchInternshipsDetailed(
  options: SearchOptions,
  runOptions: SearchRunOptions = {},
): Promise<InternshipSearchResponse> {
  const started = Date.now();
  const { interpretation, effective, modalityPreference } = deriveEffectiveSearch(options);

  const effectiveQuery = effective.query.trim() || 'internship';
  const providerQueries = generalQueryVariants(effectiveQuery, effective.season);
  const primaryProviderQuery =
    providerQueries[0] ?? queryWithSeason(effectiveQuery, effective.season);
  const providerLocation = effectiveProviderLocation(effective);
  const queryTerms = roleMatchTermsFor(effectiveQuery);
  const profileSignals = profileSignalsFor(effective.profile);
  const profileLocations = profileLocationTerms(effective.profile);

  const cacheKey = runOptions.useCache ? searchCacheKey(effective) : null;
  const cached = cacheKey ? searchCache.get(cacheKey) : undefined;

  const run = createSearchRun({
    deadlineMs: runOptions.deadlineMs ?? SEARCH_DEADLINE_MS,
    signal: runOptions.signal,
  });

  try {
    return await withSearchRun(run, async () => {
      const flat = async (tasks: Array<Promise<InternshipSearchResult[]>>) =>
        (await Promise.allSettled(tasks)).flatMap((result) =>
          result.status === 'fulfilled' ? result.value : [],
        );
      // Next-page tokens from the first query of each keyed provider (used only when widening).
      const nextPage = new Map<'Google Jobs' | 'JSearch', string>();
      // A cache hit skips every provider call; scoring, ranking and grouping below
      // still run for this caller (profile, sort order and limit are never cached).
      const sourceRuns = cached
        ? []
        : await Promise.all([
            runSource('Company career sites', () =>
              searchCompanyDirectFeeds(primaryProviderQuery, effective.company),
            ),
            runSource('Company job boards', () => searchCompanyBoards(effective.company)),
            runSource(
              'Company site pages',
              () => searchCompanySitePages(primaryProviderQuery, effective.company),
              { bestEffort: true },
            ),
            runSource(
              'Company sitemaps',
              () => searchCompanySitemapPages(primaryProviderQuery, effective.company),
              { bestEffort: true },
            ),
            ...CURATED_SOURCES.map((source) =>
              runSource(
                source,
                () =>
                  searchCuratedListings(source, effectiveQuery, {
                    location: effective.location,
                    includeNonUs: effective.includeNonUs,
                    company: effective.company,
                    season: effective.season,
                  }),
                // Mostly the same jobs as the other sources: an outage of this
                // list alone should not warn people or stop answers being reused.
                { bestEffort: source === 'coawp' },
              ),
            ),
            runSource('Google Jobs', () =>
              flat(
                providerQueries
                  .slice(0, 2)
                  .map((query, index) =>
                    searchGoogleJobs(
                      query,
                      providerLocation,
                      effective.company,
                      effective.season,
                      index === 0
                        ? { onNextToken: (token) => nextPage.set('Google Jobs', token) }
                        : {},
                    ),
                  ),
              ),
            ),
            runSource('JSearch', () =>
              // One request per search: the plan allows only so many a month.  A thin
              // search asks for more below.
              searchJSearch(
                primaryProviderQuery,
                providerLocation,
                effective.company,
                effective.season,
                { onNextToken: (token) => nextPage.set('JSearch', token) },
              ),
            ),
            runSource('Adzuna', () =>
              flat(
                providerQueries
                  .slice(0, 2)
                  .map((query) =>
                    searchAdzuna(query, providerLocation, effective.company, effective.season),
                  ),
              ),
            ),
            runSource('Social web', () =>
              searchSocialWebResults(
                effectiveQuery,
                providerLocation,
                effective.company,
                effective.season,
              ),
            ),
            runSource('Web search', () =>
              searchWebResults(
                effectiveQuery,
                providerLocation,
                effective.company,
                effective.season,
              ),
            ),
          ]);

      const diagnostics = cached
        ? cached.value.diagnostics.map((entry) => ({ ...entry }))
        : sourceRuns.map((entry) => entry.diagnostic);
      let raw = cached ? cached.value.raw : sourceRuns.flatMap((entry) => entry.results);
      const scoring: ScoringContext = {
        options: effective,
        query: effectiveQuery,
        queryTerms,
        profileSignals,
        profileLocations,
        modalityPreference,
        eligibility: new WeakMap(),
      };
      let { scored, passing } = scorePool(raw, scoring);

      if (!cached && shouldUseTheirStackBoost(effectiveQuery, effective.company, scored.length)) {
        if (remainingRunTime() > BOOST_MIN_REMAINING_MS) {
          const boost = await runSource('TheirStack', () =>
            searchTheirStack(effectiveQuery, providerLocation, effective.company),
          );
          diagnostics.push(boost.diagnostic);
          if (boost.results.length > 0) {
            raw = [...raw, ...boost.results];
            ({ scored, passing } = scorePool(raw, scoring));
          }
        } else {
          diagnostics.push({
            source: 'TheirStack',
            status: 'skipped',
            results: 0,
            requests: 0,
            failedRequests: 0,
            durationMs: 0,
          });
        }
      }

      let related: ScoredInternshipSearchResult[] = [];
      let widenedWith: string[] = [];
      let widenFields: string[] = [];
      // The cheap checks (company filter, bare "internship") come before counting cards.
      const mayWiden =
        effective.widen &&
        shouldWidenSearch({ cardCount: 0, query: effectiveQuery, company: effective.company });
      // A repeat follows the search that filled the cache: its pool already holds the
      // extra page, which can lift the direct matches past the "thin" mark.
      const widening =
        mayWiden &&
        (cached
          ? cached.value.widened
          : shouldWidenSearch({
              cardCount: assembleCards(scored, [], effective).length,
              query: effectiveQuery,
              company: effective.company,
            }));
      if (widening) {
        // 1. Related fields among the listings already fetched, plus the curated lists
        //    held in memory (they are filtered by field when read): no extra requests.
        const fields = relatedFieldsFor(effectiveQuery);
        widenFields = fields;
        const loadedLists = CURATED_SOURCES.filter((source) =>
          diagnostics.some(
            (entry) => entry.source === source && ['ok', 'empty'].includes(entry.status),
          ),
        );
        if (!cached && loadedLists.length > 0 && fields.length > 0) {
          const fromLists = await flat(
            loadedLists.flatMap((source) =>
              fields.map((field) =>
                searchCuratedListings(source, field, {
                  location: effective.location,
                  includeNonUs: effective.includeNonUs,
                  company: effective.company,
                  season: effective.season,
                }),
              ),
            ),
          );
          raw = [...raw, ...fromLists];
        }
        related = relatedFieldMatches(raw, scoring, fields, scored);
        // 2. Still thin: one more page of the main query, and the related fields on JSearch.
        if (
          !cached &&
          assembleCards(scored, related, effective).length < THIN_SEARCH_CARD_TARGET &&
          remainingRunTime() > WIDEN_MIN_REMAINING_MS
        ) {
          const answered = (source: string) =>
            diagnostics.some(
              (entry) =>
                entry.source === source && ['ok', 'partial', 'empty'].includes(entry.status),
            );
          const googleToken = nextPage.get('Google Jobs');
          const jSearchToken = nextPage.get('JSearch');
          const jSearchExtra = answered('JSearch')
            ? [
                ...(jSearchToken
                  ? [
                      () =>
                        searchJSearch(
                          primaryProviderQuery,
                          providerLocation,
                          effective.company,
                          effective.season,
                          { token: jSearchToken },
                        ),
                    ]
                  : []),
                ...fields.map(
                  (field) => () =>
                    searchJSearch(`${field} internship`, providerLocation, null, effective.season),
                ),
              ]
            : [];
          const more = await Promise.all([
            ...(googleToken
              ? [
                  runSource(
                    'Google Jobs (more results)',
                    () =>
                      searchGoogleJobs(
                        primaryProviderQuery,
                        providerLocation,
                        effective.company,
                        effective.season,
                        { token: googleToken },
                      ),
                    { bestEffort: true },
                  ),
                ]
              : []),
            ...(jSearchExtra.length > 0
              ? [
                  runSource(
                    'JSearch (more results)',
                    () => flat(jSearchExtra.map((request) => request())),
                    { bestEffort: true },
                  ),
                ]
              : []),
          ]);
          diagnostics.push(...more.map((entry) => entry.diagnostic));
          const added = more.flatMap((entry) => entry.results);
          if (added.length > 0) {
            raw = [...raw, ...added];
            ({ scored, passing } = scorePool(raw, scoring));
            related = relatedFieldMatches(raw, scoring, fields, scored);
          }
        }
        widenedWith = fields.filter((field) =>
          related.some((result) => result.relatedField === field),
        );
      }

      const cards = assembleCards(scored, related, effective);
      const results = typeof effective.limit === 'number' ? cards.slice(0, effective.limit) : cards;
      const summary = summarizeDiagnostics(
        diagnostics,
        results.length,
        Boolean(runOptions.signal?.aborted),
      );
      if (cacheKey && !cached) {
        // Keep only a complete answer: a failed source may succeed next time, and a
        // cold instance skips the curated lists on its first search.
        const skipped = diagnostics.some(
          (entry) => isCuratedSource(entry.source) && entry.status === 'skipped',
        );
        const storable =
          summary.failedSources.length === 0 &&
          !skipped &&
          !runOptions.signal?.aborted &&
          passing.length <= SEARCH_CACHE_MAX_RESULTS;
        const pool = storable ? cacheablePool(raw, passing, scoring, widenFields) : null;
        if (pool && pool.length <= SEARCH_CACHE_MAX_RESULTS) {
          searchCache.set(cacheKey, {
            raw: pool,
            diagnostics: diagnostics.map((entry) => ({ ...entry })),
            widened: Boolean(widening),
          });
        }
      }
      const cache = cacheKey
        ? cached
          ? { status: 'hit' as const, ageMs: cached.ageMs }
          : { status: 'miss' as const }
        : undefined;
      return {
        results,
        diagnostics: {
          ...summary,
          durationMs: Date.now() - started,
          sources: diagnostics,
          ...(cache ? { cache } : {}),
        },
        interpretation:
          widenedWith.length > 0 ? { ...interpretation, widenedWith } : interpretation,
      };
    });
  } finally {
    run.dispose();
    // Stop any request still in flight once the response is decided.
    run.controller.abort(new DOMException('Search finished', 'AbortError'));
  }
}

/** Exposed for regression tests. */
export const __testing = {
  clearSearchCache: () => {
    searchCache.clear();
    boardMemory.clear();
    pageMemory.clear();
  },
  /** How many times the pool was scored since the last reset (performance guard). */
  scoringPasses: () => scoringPasses,
  /** How many listings were run through the location and employer filters since the last reset. */
  eligibilityChecks: () => eligibilityChecks,
  resetScoringPasses: () => {
    scoringPasses = 0;
    eligibilityChecks = 0;
  },
  dedupe: (results: InternshipSearchResult[]) =>
    dedupe(results.map((result) => ({ ...result, matchScore: result.matchScore ?? 50 }))),
  generalQueryVariants,
  groupByRole: (results: InternshipSearchResult[]) =>
    groupByRole(results.map((result) => ({ ...result, matchScore: result.matchScore ?? 50 }))),
  mapSocialWebResult,
  webResultEmployer,
  isActionablePosting,
  stripHtml,
  seasonSignalForResult,
  hasFullTimeCareerSignal,
  inferModality,
  scoreAndFilterResults: (raw: InternshipSearchResult[], options: SearchOptions) =>
    scoreAndFilterResults(raw, {
      options,
      query: options.query,
      queryTerms: roleMatchTermsFor(options.query),
      profileSignals: [],
      profileLocations: [],
    }),
  /** Same interpretation, filtering, dedupe and ordering the live search applies, minus provider calls. */
  filterLikeSearch: (raw: InternshipSearchResult[], options: SearchOptions) => {
    const { effective, modalityPreference } = deriveEffectiveSearch(options);
    const effectiveQuery = effective.query.trim() || 'internship';
    const scoring: ScoringContext = {
      options: effective,
      query: effectiveQuery,
      queryTerms: roleMatchTermsFor(effectiveQuery),
      profileSignals: [],
      profileLocations: [],
      modalityPreference,
    };
    const scored = scoreAndFilterResults(raw, scoring);
    const widen =
      effective.widen &&
      shouldWidenSearch({
        cardCount: assembleCards(scored, [], effective).length,
        query: effectiveQuery,
        company: effective.company,
      });
    const related = widen
      ? relatedFieldMatches(raw, scoring, relatedFieldsFor(effectiveQuery), scored)
      : [];
    return assembleCards(scored, related, effective);
  },
};
