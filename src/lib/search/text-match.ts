/**
 * Text normalization and term matching shared by search, ranking, and alerts.
 *
 * Matching is word-bounded: "swe" does not match "Sweden", "tax" does not
 * match "taxidermy", and "meta" does not match "metadata".  Hyphens, slashes
 * and similar separators are treated as spaces so "front-end", "front end"
 * and "Front/End" compare equal; compact forms ("frontend") are listed
 * explicitly in the role vocabulary where they are common.
 */

export function normalizeText(text: string): string {
  return stripAccents(text)
    .toLowerCase()
    .replace(/[^a-z0-9+#.-]+/g, ' ')
    .trim();
}

/** Accented letters to plain ones; text without any (nearly all of it) is returned as it is. */
export function stripAccents(text: string): string {
  if (!/[\u0080-\uffff]/.test(text)) return text;
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/** normalizeText plus separator folding, for term matching. */
export function normalizeForMatch(text: string): string {
  const normalized = normalizeText(text);
  // Only hyphens and dots are left to fold; most text has neither.
  if (!/[-.]/.test(normalized)) return normalized;
  return normalized
    .replace(/-+/g, ' ')
    .replace(/(^|\s)\.+|\.+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The pattern for one term without its word boundaries, or null for an empty term. */
function termSource(term: string): string | null {
  const normalized = normalizeForMatch(term);
  if (!normalized) return null;
  const phrase = escapeRegex(normalized).replace(/ /g, '\\s+');
  // Allow plurals (analyst -> analysts) and engineer -> engineering, but not
  // open-ended suffixes ("staff" must not match "staffing").
  const lastToken = normalized.split(' ').at(-1) ?? '';
  const isWord = /^[a-z]+$/.test(lastToken);
  const suffix =
    isWord && lastToken.endsWith('eer')
      ? '(?:s|ing)?' // engineer -> engineers / engineering
      : isWord && lastToken.length >= 4
        ? '(?:s|es)?'
        : 's?';
  return `${phrase}${suffix}`;
}

function wholeWords(source: string): RegExp {
  return new RegExp(`(?:^|[^a-z0-9+#])(?:${source})(?=$|[^a-z0-9+#])`);
}

const termPatternCache = new Map<string, RegExp | null>();

function termPattern(term: string): RegExp | null {
  const cached = termPatternCache.get(term);
  if (cached !== undefined) return cached;
  const source = termSource(term);
  const pattern = source ? wholeWords(source) : null;
  if (termPatternCache.size >= 5000) termPatternCache.clear();
  termPatternCache.set(term, pattern);
  return pattern;
}

/** One combined pattern per list of terms, kept for as long as the list itself. */
const anyTermPatternCache = new WeakMap<readonly string[], RegExp | null>();

/**
 * True when any of `terms` appears in a haystack already passed through
 * normalizeForMatch.  Same answer as asking for each term in turn, in one scan.
 */
export function containsAnyNormalizedTerm(
  normalizedHaystack: string,
  terms: readonly string[],
): boolean {
  let pattern = anyTermPatternCache.get(terms);
  if (pattern === undefined) {
    const sources = terms.map(termSource).filter((source) => source !== null);
    pattern = sources.length > 0 ? wholeWords(sources.join('|')) : null;
    anyTermPatternCache.set(terms, pattern);
  }
  return pattern ? pattern.test(normalizedHaystack) : false;
}

/**
 * True when `term` appears in `text` as a whole word/phrase.  `text` may be
 * raw or already normalized; it is normalized for matching either way.
 */
export function containsTerm(text: string, term: string): boolean {
  const pattern = termPattern(term);
  if (!pattern) return false;
  return pattern.test(normalizeForMatch(text));
}

/** Same as containsTerm but for a haystack already passed through normalizeForMatch. */
export function containsNormalizedTerm(normalizedHaystack: string, term: string): boolean {
  const pattern = termPattern(term);
  return pattern ? pattern.test(normalizedHaystack) : false;
}

// ---------------------------------------------------------------------------
// Conservative spelling correction
// ---------------------------------------------------------------------------

/** Explicit, common misspellings in internship searches. */
const MISSPELLINGS: Record<string, string> = {
  sofware: 'software',
  softwear: 'software',
  sotware: 'software',
  softare: 'software',
  sftware: 'software',
  enginering: 'engineering',
  engeneering: 'engineering',
  engineeing: 'engineering',
  engieering: 'engineering',
  enginnering: 'engineering',
  engeering: 'engineering',
  enginer: 'engineer',
  engeneer: 'engineer',
  enginneer: 'engineer',
  developper: 'developer',
  devloper: 'developer',
  analist: 'analyst',
  anaylst: 'analyst',
  analsyt: 'analyst',
  analyts: 'analyst',
  anayltics: 'analytics',
  analtyics: 'analytics',
  analytcs: 'analytics',
  anlytics: 'analytics',
  sciense: 'science',
  scince: 'science',
  scienece: 'science',
  sceince: 'science',
  scientst: 'scientist',
  lerning: 'learning',
  learing: 'learning',
  machien: 'machine',
  machin: 'machine',
  inteligence: 'intelligence',
  intellegence: 'intelligence',
  managment: 'management',
  mangement: 'management',
  managemnt: 'management',
  managemt: 'management',
  manegement: 'management',
  manger: 'manager',
  maneger: 'manager',
  marketting: 'marketing',
  markting: 'marketing',
  finanace: 'finance',
  finanance: 'finance',
  fiance: 'finance',
  acounting: 'accounting',
  accouting: 'accounting',
  mechnical: 'mechanical',
  mechancial: 'mechanical',
  mechanicl: 'mechanical',
  electical: 'electrical',
  eletrical: 'electrical',
  electricial: 'electrical',
  cybersecuirty: 'cybersecurity',
  cybersecurty: 'cybersecurity',
  secuirty: 'security',
  biomedial: 'biomedical',
  biomedecal: 'biomedical',
  reserch: 'research',
  reasearch: 'research',
  consultng: 'consulting',
  consluting: 'consulting',
  stratergy: 'strategy',
  operatons: 'operations',
  desgin: 'design',
  desing: 'design',
  internhsip: 'internship',
  internshp: 'internship',
  intership: 'internship',
  interships: 'internships',
  internsip: 'internship',
  internsihp: 'internship',
};

/** Role words eligible for single-edit correction (length >= 7 only). */
const CORRECTION_VOCABULARY = [
  'software',
  'engineering',
  'engineer',
  'developer',
  'analytics',
  'analyst',
  'science',
  'scientist',
  'machine',
  'learning',
  'intelligence',
  'management',
  'manager',
  'product',
  'marketing',
  'finance',
  'financial',
  'accounting',
  'mechanical',
  'electrical',
  'cybersecurity',
  'security',
  'biomedical',
  'research',
  'consulting',
  'strategy',
  'operations',
  'business',
  'frontend',
  'backend',
  'fullstack',
  'internship',
  'internships',
  'investment',
  'banking',
  'quantitative',
  'hardware',
  'embedded',
  'designer',
  'robotics',
  'aerospace',
  'chemical',
  'civil',
];

function damerauLevenshteinWithin1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i + 1);
  const restB = b.slice(i + 1);
  if (a.length === b.length) {
    // substitution or adjacent transposition
    if (restA === restB) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  // insertion / deletion
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

export interface SpellingCorrection {
  corrected: string;
  changes: Array<{ from: string; to: string }>;
}

/**
 * Correct only known misspellings and single-edit typos of long role words.
 * Returns null when nothing changed.  Callers must surface the correction to
 * the user (never silently change intent).
 */
export function correctRoleSpelling(query: string): SpellingCorrection | null {
  const changes: Array<{ from: string; to: string }> = [];
  const corrected = query.replace(/[A-Za-z]+/g, (word) => {
    const lower = word.toLowerCase();
    if (CORRECTION_VOCABULARY.includes(lower)) return word;
    // Ordinary plurals/singulars of known words are not misspellings.
    if (
      CORRECTION_VOCABULARY.includes(lower.replace(/e?s$/, '')) ||
      CORRECTION_VOCABULARY.includes(`${lower}s`)
    ) {
      return word;
    }
    let replacement = MISSPELLINGS[lower];
    if (!replacement && lower.length >= 7) {
      const candidates = CORRECTION_VOCABULARY.filter(
        (candidate) => candidate.length >= 7 && damerauLevenshteinWithin1(lower, candidate),
      );
      if (candidates.length === 1) replacement = candidates[0];
    }
    if (!replacement || replacement === lower) return word;
    changes.push({ from: word, to: replacement });
    return replacement;
  });
  return changes.length > 0 ? { corrected, changes } : null;
}
