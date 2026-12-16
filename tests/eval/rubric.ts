/**
 * Independent "auditor" rubric used to label the evaluation snapshot.
 *
 * It is deliberately written separately from the production matcher (plain
 * title regexes, no shared code) so the evaluation does not grade the search
 * with its own logic. It is still a heuristic written by the same author, not
 * human relevance judgments: treat precision/recall numbers as indicative.
 *
 * Labels: 'relevant' | 'irrelevant' | 'ambiguous'. Ambiguous items (e.g. a
 * bare "Engineering Intern" for a mechanical search) are excluded from both
 * the numerator and denominator of precision and from pooled recall.
 *
 * v2 (2026-12-14, after reviewing v1 output by hand): bare two-letter codes no
 * longer outrank a named foreign place ("DE-Berlin-…", "Montreal, QC, CA" were
 * read as Delaware/California), and cross-field matches were moved from
 * relevant to ambiguous (bare "data"/"analyst" for analytics, data science
 * for ML and vice versa, generic "hardware" for mechanical).
 */

export type Label = 'relevant' | 'irrelevant' | 'ambiguous';

export interface EvalListing {
  id: string;
  title: string;
  company: string;
  location: string;
  source: string;
  applyUrl: string;
  modality?: 'remote' | 'hybrid' | 'on-site';
  postedAt?: string;
  salaryMin?: number;
  salaryMax?: number;
  description?: string;
  /** Host of the apply link production returned (the replay URL is synthesised from it). */
  host?: string;
  /** Age of the posting in days when the snapshot was captured; null when undated. */
  ageDays?: number | null;
}

const INTERN_SIGNAL =
  /\b(intern|interns|internship|co-?op|apprentice|apprenticeship|student|trainee|summer|placement|university|graduate program)\b/i;
const SENIOR_SIGNAL =
  /\b(senior|sr\.?|staff|principal|director|head of|vice president|vp|lead|manager|architect)\b/i;

const RULES: Record<string, { relevant: RegExp; ambiguous?: RegExp }> = {
  swe: {
    relevant:
      /\b(software|swe|sde|developer|front[- ]?end|back[- ]?end|full[- ]?stack|web|mobile|ios|android|devops|site reliability|sre|platform|infrastructure|cloud|programmer|programming|application engineer|systems? engineer(ing)?|computer science|coding)\b/i,
    ambiguous:
      /\b(engineering|engineer|technology|tech|it|machine learning|data engineer|security)\b/i,
  },
  frontend: {
    relevant: /\b(front[- ]?end|frontend|web|ui|full[- ]?stack|javascript|react|user interface)\b/i,
    ambiguous: /\b(software|developer|swe|sde|mobile|ios|android|engineer)\b/i,
  },
  analytics: {
    relevant:
      /\b(analytics?|data analy\w*|business intelligence|bi|insights?|reporting|tableau|power bi|dashboard)\b/i,
    ambiguous: /\b(data|analyst|research|operations|strategy)\b/i,
  },
  datascience: {
    relevant: /\b(data scien\w*|statistic\w*|decision science)\b/i,
    ambiguous:
      /\b(scientist|machine learning|ml|analytics|data analy\w*|quantitative research|applied scien\w*|ai|data|research|artificial intelligence|deep learning|data engineer\w*)\b/i,
  },
  ml: {
    relevant:
      /\b(machine learning|ml|ai|artificial intelligence|deep learning|computer vision|nlp|natural language|llm|genai|generative|applied scien\w*|perception|neural|reinforcement learning)\b/i,
    ambiguous: /\b(data scien\w*|research|data|robotics|autonomy|algorithm)\b/i,
  },
  pm: {
    relevant:
      /\b(product manag\w*|apm|associate product manager|product owner|technical product|product intern|product management)\b/i,
    ambiguous: /\b(program manag\w*|product analyst|product operations|product strategy)\b/i,
  },
  mechanical: {
    relevant:
      /\b(mechanical|mechatronics?|manufacturing|thermal|structural|structures|propulsion|aerospace|materials|hvac|cad|design engineer\w*|product design engineer\w*|robotics|vehicle|automotive|test engineer\w*|process engineer\w*|quality engineer\w*|industrial engineer\w*)\b/i,
    ambiguous: /\b(hardware|engineering|engineer|technician|operations|systems)\b/i,
  },
  electrical: {
    relevant:
      /\b(electrical|electronics?|circuits?|pcb|power|embedded|firmware|rf|analog|asic|fpga|semiconductor|silicon|signal|controls?|hardware|chip|vlsi|validation|substation|energy)\b/i,
    ambiguous: /\b(engineering|engineer|technician|systems|test)\b/i,
  },
  finance: {
    relevant:
      /\b(financ\w*|accounting|accountant|investment|banking|treasury|audit|tax|fp&a|equity|capital markets|credit|risk|wealth|quant\w*|asset management|trading|trader|private equity|venture|actuar\w*|economics?)\b/i,
    ambiguous: /\b(analyst|business|operations|strategy|insurance)\b/i,
  },
  accounting: {
    relevant:
      /\b(accounting|accountant|audit|tax|assurance|controller|bookkeep\w*|financial reporting|payroll)\b/i,
    ambiguous: /\b(financ\w*|fp&a|treasury)\b/i,
  },
  marketing: {
    relevant:
      /\b(marketing|brand\w*|social media|content|communications?|growth|digital media|advertising|seo|public relations|pr|campaigns?|creative|events?|influencer)\b/i,
    ambiguous: /\b(media|sales|business development|partnerships)\b/i,
  },
  ux: {
    relevant:
      /\b(ux|user experience|ui|product design\w*|interaction design\w*|visual design\w*|designer|user research\w*|ui\/ux|ux\/ui|graphic design\w*)\b/i,
    ambiguous: /\b(design|creative|front[- ]?end)\b/i,
  },
  businesstech: {
    relevant:
      /\b(business technology|information systems?|management information|mis|it|information technology|technology analyst|business systems?|systems? analyst|digital technology)\b/i,
    ambiguous: /\b(technology|tech|business analyst|data|digital|analyst|systems?)\b/i,
  },
  security: {
    relevant:
      /\b(security|cyber\w*|infosec|threat|soc|penetration|vulnerability|identity|offensive|defensive|incident response|grc)\b/i,
    ambiguous: /\b(risk|compliance|network|infrastructure)\b/i,
  },
};

export const QUERY_RUBRIC: Record<string, string[]> = {
  'software engineering': ['swe'],
  swe: ['swe'],
  sde: ['swe'],
  'sofware enginering': ['swe'],
  'front-end developer': ['frontend'],
  'data analytics': ['analytics'],
  'business intelligence': ['analytics'],
  'data science': ['datascience'],
  'machine learning': ['ml'],
  ai: ['ml'],
  'product management': ['pm'],
  apm: ['pm'],
  'mechanical engineering': ['mechanical'],
  'electrical engineering': ['electrical'],
  finance: ['finance'],
  accounting: ['accounting'],
  marketing: ['marketing'],
  'ux design': ['ux'],
  cybersecurity: ['security'],
  'business technology': ['businesstech'],
  'product management or data science': ['pm', 'datascience'],
  internship: [],
};

export function roleLabel(query: string, listing: EvalListing): Label {
  const title = listing.title;
  if (!INTERN_SIGNAL.test(title) && SENIOR_SIGNAL.test(title)) return 'irrelevant';
  const rules = QUERY_RUBRIC[query];
  if (!rules) throw new Error(`No rubric for query "${query}"`);
  if (rules.length === 0) return INTERN_SIGNAL.test(title) ? 'relevant' : 'ambiguous';
  if (rules.some((rule) => RULES[rule]?.relevant.test(title))) return 'relevant';
  if (rules.some((rule) => RULES[rule]?.ambiguous?.test(title))) return 'ambiguous';
  return 'irrelevant';
}

// --- Location rubric (independent word lists; not the production classifier) ---

const US_STATES = [
  'alabama',
  'alaska',
  'arizona',
  'arkansas',
  'california',
  'colorado',
  'connecticut',
  'delaware',
  'florida',
  'georgia',
  'hawaii',
  'idaho',
  'illinois',
  'indiana',
  'iowa',
  'kansas',
  'kentucky',
  'louisiana',
  'maine',
  'maryland',
  'massachusetts',
  'michigan',
  'minnesota',
  'mississippi',
  'missouri',
  'montana',
  'nebraska',
  'nevada',
  'new hampshire',
  'new jersey',
  'new mexico',
  'new york',
  'north carolina',
  'north dakota',
  'ohio',
  'oklahoma',
  'oregon',
  'pennsylvania',
  'rhode island',
  'south carolina',
  'south dakota',
  'tennessee',
  'texas',
  'utah',
  'vermont',
  'virginia',
  'washington',
  'west virginia',
  'wisconsin',
  'wyoming',
  'district of columbia',
];
const US_ABBR =
  /(?:,|\s-)\s*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b(?!\s*,\s*(india|canada|ind|can)\b)/;
const US_WORDS = /\b(united states|usa|u\.s\.a?\.?|us|nationwide)\b/i;
const FOREIGN =
  /\b(canada|toronto|vancouver|montreal|ontario|quebec|british columbia|alberta|calgary|ottawa|waterloo|india|bengaluru|bangalore|hyderabad|pune|mumbai|chennai|delhi|gurgaon|gurugram|noida|ind|united kingdom|uk|england|london|gbr|ireland|dublin|germany|berlin|munich|deu|france|paris|netherlands|amsterdam|poland|warsaw|krakow|romania|bucharest|spain|madrid|barcelona|italy|milan|switzerland|zurich|sweden|stockholm|denmark|copenhagen|norway|finland|israel|tel aviv|singapore|japan|tokyo|china|shanghai|beijing|hong kong|taiwan|taipei|korea|seoul|australia|sydney|melbourne|brazil|são paulo|sao paulo|mexico city|guadalajara|argentina|colombia|bogota|chile|philippines|manila|vietnam|indonesia|malaysia|thailand|armenia|yerevan|sri lanka|lk|luxembourg|belgium|brussels|austria|vienna|czech|prague|hungary|budapest|portugal|lisbon|greece|turkey|istanbul|egypt|nigeria|kenya|south africa|uae|dubai|saudi|qatar|pakistan|bangladesh|emea|apac|latam|europe)\b/i;

export type LocationLabel = 'us' | 'foreign' | 'unknown';

export function locationLabel(location: string): LocationLabel {
  const lower = location.toLowerCase();
  // Strong U.S. evidence wins (multi-location lists with a U.S. option count as U.S.).
  const strongUs =
    US_WORDS.test(location) ||
    /\bUS[-,]\s*[A-Z]{2}\b/.test(location) ||
    US_STATES.some((state) => new RegExp(`\\b${state}\\b`).test(lower));
  if (strongUs) return 'us';
  // A named foreign place beats a bare two-letter code ("Montreal, QC, CA", "DE-Berlin").
  if (FOREIGN.test(location)) return 'foreign';
  if (US_ABBR.test(location)) return 'us';
  return 'unknown';
}

const PLACE_RULES: Record<string, RegExp> = {
  Florida:
    /\b(florida|miami|orlando|tampa|jacksonville|tallahassee|fort lauderdale|boca raton|gainesville)\b|,\s*FL\b/i,
  Texas:
    /\b(texas|austin|dallas|houston|san antonio|plano|irving|fort worth|richardson)\b|,\s*TX\b/i,
  'New York': /\b(new york|nyc|brooklyn|manhattan|queens|bronx)\b|,\s*NY\b/i,
  'Miami, FL': /\bmiami\b/i,
};

/** Whether a listing satisfies the requested location filter, per the rubric. */
export function locationMatches(
  location: string,
  filter: string | undefined,
  includeNonUs: boolean,
): Label {
  if (filter === 'Remote') {
    if (!/\bremote\b|anywhere|work from home/i.test(location)) return 'irrelevant';
    const label = locationLabel(location.replace(/\bremote\b/gi, ''));
    return label === 'foreign' ? 'irrelevant' : 'relevant';
  }
  if (filter && PLACE_RULES[filter]) {
    if (PLACE_RULES[filter].test(location)) return 'relevant';
    return locationLabel(location) === 'unknown' ? 'ambiguous' : 'irrelevant';
  }
  if (includeNonUs) return 'relevant';
  const label = locationLabel(location);
  return label === 'us' ? 'relevant' : label === 'foreign' ? 'irrelevant' : 'ambiguous';
}

// ---------------------------------------------------------------------------
// Presentation metrics (how results are shown, not whether they are relevant)
// ---------------------------------------------------------------------------

/** Job boards and aggregators: a link there is not the employer's own posting. */
const AGGREGATOR_HOSTS = [
  'linkedin.com',
  'indeed.com',
  'glassdoor.com',
  'ziprecruiter.com',
  'monster.com',
  'jobleads.com',
  'interninsider.me',
  'vaia.com',
  'bebee.com',
  'jobilize.com',
  'dice.com',
  'lensa.com',
  'simplyhired.com',
  'talent.com',
  'jooble.org',
  'careerbuilder.com',
  'adzuna.com',
  'builtin.com',
];

/** Names of job sites that must never appear as a posting's employer. */
const JOB_SITE_NAME =
  /^(linkedin|indeed|glassdoor|ziprecruiter|monster|jobleads|handshake|wellfound|reddit|twitter|x|public web)(\.com)?$/i;

const OLDER_DAYS = 60;

export interface PresentationMetrics {
  /** Of the first 50 results, how many link to a job board or aggregator. */
  aggregatorTop50: number;
  /** Results whose "company" is the name of a job site. */
  siteNameCompany: number;
  /** Extra copies of the same company + title (one per additional location). */
  roleRepeats: number;
  /** Of the first 50 results, how many are dated and at least 60 days old. */
  olderTop50: number;
}

export function presentationMetrics(listings: EvalListing[]): PresentationMetrics {
  const top = listings.slice(0, 50);
  const isAggregator = (listing: EvalListing) => {
    const host = (listing.host ?? '').replace(/^www\./, '').toLowerCase();
    return AGGREGATOR_HOSTS.some((known) => host === known || host.endsWith(`.${known}`));
  };
  const roles = new Set(
    listings.map(
      (listing) => `${listing.company.trim().toLowerCase()}|${listing.title.trim().toLowerCase()}`,
    ),
  );
  return {
    aggregatorTop50: top.filter(isAggregator).length,
    siteNameCompany: listings.filter((listing) => JOB_SITE_NAME.test(listing.company.trim()))
      .length,
    roleRepeats: listings.length - roles.size,
    olderTop50: top.filter(
      (listing) => typeof listing.ageDays === 'number' && listing.ageDays >= OLDER_DAYS,
    ).length,
  };
}
