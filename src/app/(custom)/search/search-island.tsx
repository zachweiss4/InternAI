'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { apiFetch } from '@/lib/api-client';
import { ApplicationResponse, ApplicationsListResponse } from '@/lib/contracts/applications';
import { SavedInternshipListResponse, SavedInternshipResponse } from '@/lib/contracts/saved';
import {
  type InternshipResult,
  type QueryInterpretation,
  type SearchDiagnostics,
  SearchResponseSchema,
  SearchUnavailableResponseSchema,
} from '@/lib/contracts/search';
import {
  appliedKeys,
  appliedTarget,
  groupIds,
  isGroupApplied,
  isGroupMarked,
  sortForDisplay,
} from '@/lib/search/result-groups';
import { formatPostingAge } from '@/lib/search/result-normalization';
import { formatSalary } from '@/lib/search/salary';

/** Client-side ceiling; the server answers within ~30s (20s provider budget + boost). */
const CLIENT_SEARCH_TIMEOUT_MS = 45_000;

type SearchFailure =
  | { kind: 'all_failed'; diagnostics: SearchDiagnostics }
  | { kind: 'timeout'; diagnostics?: SearchDiagnostics }
  | { kind: 'error' };

const UNVERIFIED_LOCATIONS = new Set(['', 'see posting', 'unknown', 'not specified', 'n/a']);

/** These lists are free to use with credit. */
function isFromSharedList(result: InternshipResult): boolean {
  return [result.source, ...(result.sources ?? [])].some(
    (source) => source === 'coawp' || source === 'SimplifyJobs',
  );
}

function displayLocation(location: string): { text: string; unverified: boolean } {
  const unverified = UNVERIFIED_LOCATIONS.has(location.trim().toLowerCase());
  return { text: unverified ? 'Location not listed — check posting' : location, unverified };
}

function describeFailedSources(diagnostics?: SearchDiagnostics): string {
  if (!diagnostics) return '';
  const failed = diagnostics.sources.filter(
    (source) => !source.bestEffort && ['error', 'timeout', 'auth', 'quota'].includes(source.status),
  );
  if (failed.length === 0) return '';
  const label = (status: string) =>
    status === 'timeout'
      ? 'timed out'
      : status === 'auth'
        ? 'rejected our credentials'
        : status === 'quota'
          ? 'hit its usage limit'
          : 'failed';
  return failed.map((source) => `${source.source} (${label(source.status)})`).join(', ');
}

type PaywallReason = 'unauthenticated' | 'quota_exceeded' | null;

const EXAMPLE_QUERIES = [
  'Remote frontend internship in React',
  'Data science internship in New York, $5000+/month',
  'Machine learning internship on-site',
];

const ANY_FILTER = '__any';
const WORLDWIDE_LOCATION_FILTER = 'Worldwide';

const SEASON_FILTERS = [
  { value: 'summer', label: 'Summer' },
  { value: 'fall', label: 'Fall' },
] as const;

const ROLE_FILTERS = [
  'Software Engineering',
  'Data Analytics',
  'Data Science',
  'Machine Learning',
  'Product Management',
  'Product Design',
  'Marketing',
  'Finance',
  'Business Analyst',
  'Cybersecurity',
  'Mechanical Engineering',
  'Biomedical Engineering',
  'Research',
];

const LOCATION_FILTERS = [
  WORLDWIDE_LOCATION_FILTER,
  'Remote',
  'New York',
  'San Francisco',
  'Los Angeles',
  'Seattle',
  'Boston',
  'Chicago',
  'Austin',
  'Washington DC',
  'Atlanta',
  'United States',
];

const COMPANY_FILTERS = [
  'Microsoft',
  'Google',
  'Amazon',
  'Apple',
  'Meta',
  'NVIDIA',
  'Adobe',
  'Oracle',
  'Cisco',
  'Intel',
  'Dell Technologies',
  'HP Inc.',
  'OpenAI',
  'Anthropic',
  'Cohere',
  'Scale AI',
  'Databricks',
  'Snowflake',
  'Palantir Technologies',
  'Salesforce',
  'ServiceNow',
  'Workday',
  'SAP',
  'Atlassian',
  'HubSpot',
  'Intuit',
  'Zoom Communications',
  'Accenture',
  'Deloitte',
  'PwC',
  'EY',
  'KPMG',
  'Booz Allen Hamilton',
  'Capgemini',
  'Slalom',
  'JPMorgan Chase',
  'Goldman Sachs',
  'Morgan Stanley',
  'Capital One',
  'American Express',
  'Visa',
  'Mastercard',
  'Fidelity Investments',
  'Charles Schwab',
  'Robinhood',
  'SoFi',
  'Stripe',
  'Block',
  'Plaid',
  'PayPal',
  'Nike',
  'PepsiCo',
  'The Coca-Cola Company',
  'Johnson & Johnson',
  'Procter & Gamble',
  'Unilever',
  "L'Oréal",
  'Delta Air Lines',
  'United Airlines',
  'American Airlines',
  'Marriott International',
  'Hilton',
  'Walmart',
  'Target',
  'Costco Wholesale',
  'Kaseya',
  'Chewy',
  'Ryder System',
  'Royal Caribbean Group',
  'Norwegian Cruise Line Holdings',
  'Lennar',
  'Airbnb',
  'Coinbase',
  'Discord',
  'DoorDash',
  'Figma',
  'Perplexity',
  'Ramp',
];

const QUICK_COMPANY_FILTERS = [
  'Microsoft',
  'Google',
  'Amazon',
  'Apple',
  'Meta',
  'OpenAI',
  'Anthropic',
  'NVIDIA',
  'JPMorgan Chase',
  'Capital One',
  'Nike',
  'Kaseya',
  'Chewy',
  'Stripe',
  'Databricks',
];

function ModalityBadge({ modality }: { modality?: InternshipResult['modality'] }) {
  if (!modality) return null;
  const styles: Record<NonNullable<InternshipResult['modality']>, string> = {
    remote:
      'border-[var(--editorial-moss)]/35 bg-[var(--editorial-sage)] text-[var(--editorial-moss-deep)]',
    hybrid:
      'border-[var(--editorial-coral)]/40 bg-[var(--editorial-coral-soft)]/45 text-[var(--editorial-ink)]',
    'on-site':
      'border-[var(--editorial-line)] bg-[var(--editorial-cream-deep)] text-[var(--editorial-ink)]',
  };
  const labels: Record<NonNullable<InternshipResult['modality']>, string> = {
    remote: 'Remote',
    hybrid: 'Hybrid',
    'on-site': 'On-site',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[modality]}`}
    >
      {labels[modality]}
    </span>
  );
}

function ScoreBadge({ score }: { score: number }) {
  const color =
    score >= 80
      ? 'border-[var(--editorial-moss)]/40 bg-[var(--editorial-sage)] text-[var(--editorial-moss-deep)]'
      : score >= 60
        ? 'border-[var(--editorial-coral)]/40 bg-[var(--editorial-coral-soft)]/45 text-[var(--editorial-ink)]'
        : 'border-[var(--editorial-line)] bg-[var(--editorial-cream-deep)] text-[var(--editorial-muted)]';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${color}`}
    >
      <span className="inline-block h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {score}% match
    </span>
  );
}

interface ResultActions {
  onApply: (result: InternshipResult, target: { id: string; applyUrl: string }) => Promise<void>;
  onSave: (result: InternshipResult) => Promise<void>;
  onUnsave: (result: InternshipResult) => Promise<void>;
}

/** Memoized: a search can show hundreds of cards, and saving one must not redo the rest. */
const ResultCard = memo(function ResultCard({
  result,
  isApplied,
  isSaved,
  onApply,
  onSave,
  onUnsave,
}: ResultActions & {
  result: InternshipResult;
  isApplied: boolean;
  isSaved: boolean;
}) {
  const [applying, setApplying] = useState(false);
  const [saving, setSaving] = useState(false);
  // Salary is labelled with the provider's pay period; it was previously always "/mo",
  // which mislabelled annual (Adzuna, TheirStack) and hourly amounts.
  const salary = formatSalary(result.salaryMin, result.salaryMax, result.salaryPeriod);
  // The apply link the person opened last on this card; "Mark as Applied" records
  // that listing (the card's own, or one of its other locations).
  const [openedId, setOpenedId] = useState<string | null>(null);
  const openedLocation = result.otherLocations?.find((entry) => entry.id === openedId)?.location;
  const posted = `${formatPostingAge(result.postedAt)}${result.ageFlag === 'older' ? ', may be closed' : ''}`;
  const location = displayLocation(result.location);
  const otherLocations = result.otherLocations ?? [];
  const otherLocationCount = result.otherLocationCount ?? otherLocations.length;
  const unlistedLocations = otherLocationCount - otherLocations.length;
  const sourceLabel =
    result.sources && result.sources.length > 1 ? result.sources.join(' + ') : result.source;

  async function handleApply() {
    setApplying(true);
    try {
      await onApply(result, appliedTarget(result, openedId));
    } catch {
      toast.error('Could not mark this as applied. Please try again.');
    } finally {
      setApplying(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      await onSave(result);
    } catch {
      toast.error('Could not save this internship. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUnsave() {
    setSaving(true);
    try {
      await onUnsave(result);
    } catch {
      toast.error('Could not remove this internship. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="internai-result-card group border-[var(--editorial-line)] bg-[var(--editorial-cream)] text-[var(--editorial-ink)] shadow-[0_12px_34px_rgb(31_43_34_/_0.08)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--editorial-moss)] hover:shadow-md">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <CardTitle className="text-h4 leading-snug text-[var(--editorial-ink)] transition-colors group-hover:text-[var(--editorial-moss-deep)]">
              {result.title}
            </CardTitle>
            <p className="mt-1 text-body font-medium text-[var(--editorial-ink)]">
              {result.company}
            </p>
          </div>
          <ScoreBadge score={result.matchScore ?? 50} />
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--editorial-muted)]">
          <span className="flex items-center gap-1">
            <svg
              className="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 16 16"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M8 1.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM2 6a6 6 0 1 1 10.84 3.553l2.803 2.804a.75.75 0 1 1-1.06 1.06l-2.804-2.803A6 6 0 0 1 2 6Z"
                clipRule="evenodd"
              />
            </svg>
            <span className={location.unverified ? 'italic' : undefined}>{location.text}</span>
            {otherLocationCount > 0 && (
              <span>
                + {otherLocationCount} more {otherLocationCount === 1 ? 'location' : 'locations'}
              </span>
            )}
          </span>
          <ModalityBadge modality={result.modality} />
          {salary && (
            <Badge
              variant="outline"
              className="border-[var(--editorial-line)] bg-[var(--editorial-paper)]/70 text-xs font-medium text-[var(--editorial-ink)]"
            >
              {salary}
            </Badge>
          )}
          {result.seasonMatch && (
            <Badge
              variant="outline"
              className="border-[var(--editorial-line)] bg-[var(--editorial-paper)]/70 text-xs font-medium text-[var(--editorial-ink)]"
            >
              {result.seasonMatch === 'summer' ? 'Summer' : 'Fall'}
            </Badge>
          )}
          <span className="text-xs text-[var(--editorial-muted)]">{posted}</span>
          {sourceLabel && (
            <Badge
              variant="outline"
              className="border-[var(--editorial-line)] bg-[var(--editorial-paper)]/70 text-xs font-medium text-[var(--editorial-ink)]"
              title="Where this listing was found"
            >
              {sourceLabel}
            </Badge>
          )}
          {result.relatedField ? (
            <span
              className="text-xs text-[var(--editorial-muted)]"
              title="Shown because few listings matched your search directly"
            >
              Related field: {result.relatedField}
            </span>
          ) : (
            result.relevance === 'related' && (
              <span
                className="text-xs text-[var(--editorial-muted)]"
                title="The title is general; the listing's description or team matches your search"
              >
                Related role
              </span>
            )
          )}
        </div>
        {otherLocations.length > 0 && (
          <details className="text-sm text-[var(--editorial-muted)]">
            <summary className="cursor-pointer text-xs font-medium text-[var(--editorial-moss-deep)]">
              Show other locations
            </summary>
            <ul className="mt-2 space-y-1">
              {otherLocations.map((entry) => (
                <li key={entry.id}>
                  <a
                    href={entry.applyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setOpenedId(entry.id)}
                    className="underline underline-offset-2 hover:text-[var(--editorial-ink)]"
                  >
                    {displayLocation(entry.location).text}
                  </a>
                </li>
              ))}
              {unlistedLocations > 0 && <li>and {unlistedLocations} more</li>}
            </ul>
          </details>
        )}
        {result.description && (
          <p className="line-clamp-2 text-sm leading-relaxed text-[var(--editorial-muted)]">
            {result.description}
          </p>
        )}
        {result.fitReasons && result.fitReasons.length > 0 && (
          <div className="space-y-1.5 rounded-md border border-[var(--editorial-moss)]/30 bg-[var(--editorial-sage)]/55 p-3">
            {result.fitReasons.map((reason) => (
              <p key={reason} className="text-xs font-medium text-[var(--editorial-moss-deep)]">
                {reason}
              </p>
            ))}
          </div>
        )}
        <div className="pt-1 flex flex-wrap gap-2">
          <Button
            asChild
            size="sm"
            variant="outline"
            className="border-[var(--editorial-moss)]/40 bg-[var(--editorial-paper)] text-[var(--editorial-moss-deep)] hover:bg-[var(--editorial-sage)] hover:text-[var(--editorial-ink)]"
          >
            <a
              href={result.applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpenedId(result.id)}
            >
              {result.applyVia ? `Apply on ${result.applyVia} →` : 'Apply now →'}
            </a>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isApplied ? 'secondary' : 'ghost'}
            disabled={isApplied || applying}
            onClick={handleApply}
            title={openedLocation ? `Records the ${openedLocation} listing` : undefined}
            className={
              isApplied
                ? 'border border-[var(--editorial-moss)]/35 bg-[var(--editorial-sage)] text-[var(--editorial-moss-deep)] hover:bg-[var(--editorial-sage)]'
                : 'border border-[var(--editorial-line)] text-[var(--editorial-muted)] hover:bg-[var(--editorial-paper)] hover:text-[var(--editorial-ink)]'
            }
          >
            {isApplied ? 'Applied ✓' : applying ? 'Saving…' : 'Mark as Applied'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={isSaved ? handleUnsave : handleSave}
            className={
              isSaved
                ? 'border border-[var(--editorial-coral)]/40 bg-[var(--editorial-coral-soft)]/45 text-[var(--editorial-ink)] hover:bg-[var(--editorial-coral-soft)]/55'
                : 'border border-[var(--editorial-line)] text-[var(--editorial-muted)] hover:bg-[var(--editorial-paper)] hover:text-[var(--editorial-ink)]'
            }
            title={isSaved ? 'Remove from saved' : 'Save internship'}
          >
            {saving ? (
              '…'
            ) : isSaved ? (
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
              </svg>
            ) : (
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
              </svg>
            )}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
});

/** Enough to fill the window and what can be scrolled to while the rest is added. */
const FIRST_CARDS = 20;

/** Memoized: typing in the search form must not render the results again. */
const ResultList = memo(function ResultList({
  results: allResults,
  applied,
  savedJobIds,
  ...actions
}: ResultActions & {
  results: InternshipResult[];
  applied: ReadonlySet<string>;
  savedJobIds: ReadonlySet<string>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // Show the first cards at once and add the rest right after, without blocking the page.
  const results = useDeferredValue(allResults, allResults.slice(0, FIRST_CARDS));
  const appliedIds = useMemo(
    () => new Set(results.filter((result) => isGroupApplied(result, applied)).map(({ id }) => id)),
    [results, applied],
  );

  // The list is mounted once per search. Its cards rise into place, the first ones
  // one after another. Not a CSS animation: those replay when sorting moves a card.
  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const items = [...(listRef.current?.children ?? [])];
    // Cards more than two screens below the window are out of reach in that time.
    const farBelow = window.innerHeight * 3;
    const end = items.findIndex((item) => item.getBoundingClientRect().top > farBelow);
    for (const [index, item] of items.slice(0, end === -1 ? undefined : end).entries()) {
      item.animate(
        [
          { opacity: 0, transform: 'translateY(18px)' },
          { opacity: 1, transform: 'none' },
        ],
        {
          duration: 420,
          delay: Math.min(index * 40, 240),
          easing: 'ease-out',
          fill: 'backwards',
        },
      );
    }
  }, []);

  return (
    <div ref={listRef} className="grid gap-4">
      {results.map((result) => (
        <div key={result.id}>
          <ResultCard
            result={result}
            isApplied={appliedIds.has(result.id)}
            isSaved={isGroupMarked(result, savedJobIds)}
            {...actions}
          />
        </div>
      ))}
    </div>
  );
});

function SkeletonCard() {
  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-3/5" />
            <Skeleton className="h-4 w-2/5" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-3">
        <div className="flex gap-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-8 w-24 rounded-md" />
      </CardContent>
    </Card>
  );
}

export function SearchIsland() {
  const searchParams = useSearchParams();
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [location, setLocation] = useState('');
  const [company, setCompany] = useState('');
  const [season, setSeason] = useState<'summer' | 'fall' | ''>('');
  const [sort, setSort] = useState<'relevance' | 'newest'>('relevance');
  const [profileMatch, setProfileMatch] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<InternshipResult[] | null>(null);
  const [total, setTotal] = useState(0);
  const [activeQuery, setActiveQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState({
    location: '',
    company: '',
    season: '',
    profileMatch: false,
    includeNonUs: false,
  });
  const [paywallReason, setPaywallReason] = useState<PaywallReason>(null);
  const [failure, setFailure] = useState<SearchFailure | null>(null);
  const [diagnostics, setDiagnostics] = useState<SearchDiagnostics | null>(null);
  const [interpretation, setInterpretation] = useState<QueryInterpretation | null>(null);
  const lastSearchRef = useRef<Parameters<typeof handleSearch>[0] | null>(null);
  // Only the newest search may update state; older responses are ignored and aborted.
  const searchSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // URL-driven auto-search runs once per distinct URL query, never in a loop.
  const autoSearchKeyRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );
  // Ids and posting links (see appliedKeys) of the jobs marked as applied.
  const [applied, setApplied] = useState<Set<string>>(new Set());
  const [savedJobIds, setSavedJobIds] = useState<Set<string>>(new Set());
  // Only read when a job is unsaved, so it does not need to be state.
  const savedIdByJobIdRef = useRef<Map<string, string>>(new Map());
  const sortedResults = useMemo(() => {
    if (!results) return results;
    return sortForDisplay(results, sort);
  }, [results, sort]);

  useEffect(() => {
    async function load() {
      try {
        const [savedData, appliedData] = await Promise.all([
          apiFetch('/api/saved', { method: 'GET', schema: SavedInternshipListResponse }).catch(
            () => null,
          ),
          apiFetch('/api/applications', { method: 'GET', schema: ApplicationsListResponse }).catch(
            () => null,
          ),
        ]);
        if (savedData?.saved) {
          setSavedJobIds(new Set(savedData.saved.map((s) => s.jobId)));
          savedIdByJobIdRef.current = new Map(savedData.saved.map((s) => [s.jobId, s.id]));
        }
        if (appliedData?.applications) {
          setApplied(new Set(appliedData.applications.flatMap(appliedKeys)));
        }
      } catch {
        // Not logged in - silently skip
      }
    }
    load();
  }, []);

  const handleSearch = useCallback(
    async (
      filters: {
        query?: string;
        role?: string;
        location?: string;
        company?: string;
        season?: 'summer' | 'fall' | '';
        profileMatch?: boolean;
      } = {},
    ) => {
      const roleFilter = (filters.role ?? role).trim();
      const keywordQuery = (filters.query ?? query).trim();
      const locationFilter = (filters.location ?? location).trim();
      const includeNonUs = locationFilter === WORLDWIDE_LOCATION_FILTER;
      const companyFilter = (filters.company ?? company).trim();
      const searchQuery =
        [roleFilter, keywordQuery].filter(Boolean).join(' ') || (companyFilter ? 'internship' : '');
      if (!searchQuery && !companyFilter) return;
      const seasonFilter = filters.season ?? season;
      const profileMatchFilter = filters.profileMatch ?? profileMatch;
      lastSearchRef.current = filters;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++searchSeqRef.current;
      const timeout = setTimeout(
        () => controller.abort(new DOMException('Search timed out', 'TimeoutError')),
        CLIENT_SEARCH_TIMEOUT_MS,
      );
      setLoading(true);
      setActiveQuery(
        roleFilter ||
          keywordQuery ||
          (companyFilter ? `internships at ${companyFilter}` : searchQuery),
      );
      setActiveFilters({
        location: includeNonUs ? WORLDWIDE_LOCATION_FILTER : locationFilter,
        company: companyFilter,
        season: seasonFilter,
        profileMatch: profileMatchFilter,
        includeNonUs,
      });
      setPaywallReason(null);
      setFailure(null);
      setDiagnostics(null);
      setInterpretation(null);
      try {
        const params = new URLSearchParams({ q: searchQuery.trim() });
        if (locationFilter && !includeNonUs) params.set('location', locationFilter);
        if (includeNonUs) params.set('includeNonUs', 'true');
        if (companyFilter) params.set('company', companyFilter);
        if (seasonFilter) params.set('season', seasonFilter);
        if (profileMatchFilter) params.set('profileMatch', 'true');
        params.set('sort', sort);
        const data = await apiFetch(`/api/search?${params.toString()}`, {
          method: 'GET',
          schema: SearchResponseSchema,
          signal: controller.signal,
        });
        if (seq !== searchSeqRef.current) return;
        setResults(data.results);
        setTotal(data.total);
        setDiagnostics(data.diagnostics ?? null);
        setInterpretation(data.interpretation ?? null);
        if (data.interpretation?.location && !locationFilter) {
          setActiveFilters((current) => ({
            ...current,
            location: data.interpretation?.location ?? current.location,
          }));
        }
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        const cause = (err instanceof Error ? err.cause : null) as Record<string, unknown> | null;
        const reason = cause?.paywallReason as PaywallReason | undefined;
        const unavailable = SearchUnavailableResponseSchema.safeParse(cause);
        const abortReason = controller.signal.reason as { name?: string } | undefined;
        if (reason === 'unauthenticated' || reason === 'quota_exceeded') {
          setPaywallReason(reason);
          setResults(null);
        } else if (unavailable.success) {
          setFailure(
            unavailable.data.error === 'search_timeout'
              ? { kind: 'timeout', diagnostics: unavailable.data.diagnostics }
              : { kind: 'all_failed', diagnostics: unavailable.data.diagnostics },
          );
          setResults(null);
        } else if (
          abortReason?.name === 'TimeoutError' ||
          (err instanceof Error && err.name === 'TimeoutError')
        ) {
          setFailure({ kind: 'timeout' });
          setResults(null);
        } else if (controller.signal.aborted) {
          // Replaced by a newer search or the page unmounted: nothing to show.
          return;
        } else {
          setFailure({ kind: 'error' });
          setResults(null);
          toast.error('Search failed. Please try again.');
        }
      } finally {
        clearTimeout(timeout);
        if (seq === searchSeqRef.current) setLoading(false);
      }
    },
    [company, location, profileMatch, query, role, season, sort],
  );

  useEffect(() => {
    const q = searchParams.get('q');
    if (!q) return;
    // Run once per distinct URL. Previously this re-fired whenever results were
    // null, so a paywall (402) or failed response triggered an endless loop of
    // repeat requests.
    const key = searchParams.toString();
    if (autoSearchKeyRef.current === key) return;
    autoSearchKeyRef.current = key;
    const seasonParam = searchParams.get('season');
    const nextSeason = seasonParam === 'summer' || seasonParam === 'fall' ? seasonParam : '';
    const nextProfileMatch = searchParams.get('profileMatch') === 'true';
    const nextLocation = searchParams.get('location') ?? '';
    const nextCompany = searchParams.get('company') ?? '';
    setQuery(q);
    setSeason(nextSeason);
    setProfileMatch(nextProfileMatch);
    setLocation(nextLocation);
    setCompany(nextCompany);
    handleSearch({
      query: q,
      role: '',
      location: nextLocation,
      company: nextCompany,
      season: nextSeason,
      profileMatch: nextProfileMatch,
    });
  }, [searchParams, handleSearch]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    handleSearch();
  }

  const handleApply = useCallback<ResultActions['onApply']>(async (result, target) => {
    await apiFetch('/api/applications', {
      method: 'POST',
      body: JSON.stringify({
        jobId: target.id,
        jobTitle: result.title,
        company: result.company,
        applyUrl: target.applyUrl,
      }),
      schema: ApplicationResponse,
    });
    setApplied(
      (prev) => new Set([...prev, ...appliedKeys({ jobId: target.id, applyUrl: target.applyUrl })]),
    );
  }, []);

  const handleSave = useCallback<ResultActions['onSave']>(async (result) => {
    const saved = await apiFetch('/api/saved', {
      method: 'POST',
      body: JSON.stringify({
        jobId: result.id,
        jobData: {
          title: result.title,
          company: result.company,
          location: result.location,
          applyUrl: result.applyUrl,
          salaryMin: result.salaryMin,
          salaryMax: result.salaryMax,
          salaryPeriod: result.salaryPeriod,
          modality: result.modality,
          description: result.description,
          matchScore: result.matchScore,
        },
      }),
      schema: SavedInternshipResponse,
    });
    setSavedJobIds((prev) => new Set([...prev, result.id]));
    // Without its id, removing it again would do nothing until a reload.
    savedIdByJobIdRef.current.set(result.id, saved.id);
  }, []);

  const handleUnsave = useCallback<ResultActions['onUnsave']>(async (result) => {
    // A grouped card counts as saved when any of its locations was
    // saved, so removing it removes every saved copy in the group.
    const savedIds = savedIdByJobIdRef.current;
    const jobIds = groupIds(result).filter((id) => savedIds.has(id));
    if (jobIds.length === 0) return;
    for (const jobId of jobIds) {
      await apiFetch(`/api/saved/${savedIds.get(jobId)}`, {
        method: 'DELETE',
      });
    }
    setSavedJobIds((prev) => {
      const next = new Set(prev);
      for (const jobId of jobIds) next.delete(jobId);
      return next;
    });
  }, []);

  // A link can name a place that the menu doesn't list, such as an alert's own location.
  const locationOptions =
    !location || LOCATION_FILTERS.includes(location)
      ? LOCATION_FILTERS
      : [location, ...LOCATION_FILTERS];

  return (
    <div className="space-y-8">
      {/* Search form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row">
          <div className="grid flex-1 gap-3 md:grid-cols-[220px_1fr]">
            <Select
              value={role || ANY_FILTER}
              onValueChange={(value) => setRole(value === ANY_FILTER ? '' : value)}
              disabled={loading}
            >
              <SelectTrigger className="h-12 border-border/70">
                <SelectValue placeholder="Select role" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY_FILTER}>Any role</SelectItem>
                {ROLE_FILTERS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Extra keywords, e.g. React, summer 2027, biology"
              className="h-12 text-base border-border/70 focus-visible:ring-brand-500"
              disabled={loading}
            />
          </div>
          <Button
            type="submit"
            size="lg"
            disabled={loading || (!query.trim() && !role && !company.trim())}
            className="h-12 rounded-[10px] bg-[var(--editorial-ink)] px-6 text-[var(--editorial-paper)] shadow-none hover:bg-[var(--editorial-moss-deep)] lg:w-auto"
          >
            {loading ? (
              <span className="flex items-center gap-2">
                <svg
                  className="h-4 w-4 animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
                Searching…
              </span>
            ) : (
              'Search'
            )}
          </Button>
        </div>
        <div className="grid gap-3 lg:grid-cols-[1fr_180px_180px_1fr]">
          <Select
            value={location || ANY_FILTER}
            onValueChange={(value) => setLocation(value === ANY_FILTER ? '' : value)}
            disabled={loading}
          >
            <SelectTrigger className="h-11 border-border/70">
              <SelectValue placeholder="Location" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_FILTER}>Any U.S. location</SelectItem>
              {locationOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  {option === WORLDWIDE_LOCATION_FILTER
                    ? 'Worldwide (include outside U.S.)'
                    : option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={season || ANY_FILTER}
            onValueChange={(value) =>
              setSeason(value === ANY_FILTER ? '' : (value as 'summer' | 'fall'))
            }
            disabled={loading}
          >
            <SelectTrigger className="h-11 border-border/70">
              <SelectValue placeholder="Season" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_FILTER}>Any season</SelectItem>
              {SEASON_FILTERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={sort}
            onValueChange={(value) => setSort(value as 'relevance' | 'newest')}
            disabled={loading}
          >
            <SelectTrigger className="h-11 border-border/70">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="relevance">Most relevant</SelectItem>
              <SelectItem value="newest">Newest first</SelectItem>
            </SelectContent>
          </Select>
          <Input
            value={company}
            onChange={(event) => setCompany(event.target.value)}
            placeholder="Any company, e.g. Nike, Tesla, Spotify"
            className="h-11 border-border/70"
            disabled={loading}
            list="company-options"
          />
          <datalist id="company-options">
            {COMPANY_FILTERS.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        </div>
        <div className="flex items-center gap-3 rounded-[10px] border border-[var(--editorial-line)] bg-[var(--editorial-paper)]/60 px-3 py-2.5">
          <Switch
            id="profile-match"
            checked={profileMatch}
            onCheckedChange={setProfileMatch}
            disabled={loading}
          />
          <label
            htmlFor="profile-match"
            className="text-sm font-medium text-[var(--editorial-ink)]"
          >
            Resume match
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          {QUICK_COMPANY_FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setCompany(option)}
              disabled={loading}
              className="rounded-full border border-[var(--editorial-line)] bg-[var(--editorial-paper)] px-3 py-1.5 text-xs font-medium text-[var(--editorial-muted)] transition-colors hover:border-[var(--editorial-moss)] hover:bg-[var(--editorial-sage)] hover:text-[var(--editorial-ink)] disabled:opacity-50"
            >
              {option}
            </button>
          ))}
        </div>
      </form>

      {/* Paywall prompt */}
      {paywallReason && !loading && (
        <div className="space-y-4 rounded-xl border border-[var(--editorial-line)] bg-[var(--editorial-cream)] p-8 text-center text-[var(--editorial-ink)]">
          {paywallReason === 'unauthenticated' ? (
            <>
              <p className="text-h4 font-semibold text-[var(--editorial-ink)]">
                Sign in to search internships
              </p>
              <p className="text-body text-[var(--editorial-muted)]">
                Create a free account to get 3 searches per day - or upgrade for unlimited access.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Button asChild>
                  <Link href="/signup">Create free account</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/login">Sign in</Link>
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-h4 font-semibold text-[var(--editorial-ink)]">
                Daily free limit reached
              </p>
              <p className="text-body text-[var(--editorial-muted)]">
                You&apos;ve used your 3 free searches for today. Upgrade to Basic or Premium for
                unlimited searches.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Button asChild>
                  <Link href="/pricing">View plans</Link>
                </Button>
              </div>
              <p className="text-sm text-[var(--editorial-muted)]">
                Free quota resets at midnight UTC.
              </p>
            </>
          )}
        </div>
      )}

      {/* Example queries */}
      {results === null && !paywallReason && !loading && !failure && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-[var(--editorial-muted)]">Try an example:</p>
          <div className="flex flex-wrap gap-2">
            {EXAMPLE_QUERIES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => {
                  setQuery(example);
                  setRole('');
                  setLocation('');
                  setCompany('');
                  setSeason('');
                  handleSearch({ query: example, role: '', location: '', company: '', season: '' });
                }}
                className="rounded-full border border-[var(--editorial-line)] bg-[var(--editorial-cream)] px-3 py-1.5 text-sm text-[var(--editorial-muted)] transition-colors hover:border-[var(--editorial-moss)] hover:bg-[var(--editorial-sage)] hover:text-[var(--editorial-ink)]"
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div className="space-y-4">
          <Skeleton className="h-4 w-40" />
          {[1, 2, 3, 4].map((n) => (
            <SkeletonCard key={n} />
          ))}
        </div>
      )}

      {/* Search could not be completed (distinct from "no matching internships") */}
      {!loading && failure && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--editorial-coral)]/45 bg-[var(--editorial-coral-soft)]/35 p-6 text-[var(--editorial-ink)]"
        >
          <p className="font-semibold">
            {failure.kind === 'timeout'
              ? 'The search took too long to finish.'
              : failure.kind === 'all_failed'
                ? "We couldn't reach any internship sources just now."
                : 'Search failed.'}
          </p>
          <p className="mt-1 text-sm text-[var(--editorial-muted)]">
            {failure.kind === 'error'
              ? 'Something went wrong while searching. This is not a "no results" answer.'
              : failure.diagnostics
                ? 'This is not a "no results" answer, and it did not use one of your free searches.'
                : // Browser-side timeout: the server may still have finished, so make no quota claim.
                  'This is not a "no results" answer. Please try again.'}
            {'diagnostics' in failure && describeFailedSources(failure.diagnostics)
              ? ` Sources: ${describeFailedSources(failure.diagnostics)}.`
              : ''}
          </p>
          <Button
            type="button"
            size="sm"
            className="mt-4"
            onClick={() => handleSearch(lastSearchRef.current ?? {})}
          >
            Try again
          </Button>
        </div>
      )}

      {/* Results */}
      {!loading && results !== null && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-[var(--editorial-muted)]">
              <span className="font-semibold text-[var(--editorial-ink)]">{total}</span>{' '}
              {total === 1 ? 'result' : 'results'} for{' '}
              <span className="italic">&ldquo;{activeQuery}&rdquo;</span>
              {activeFilters.location && <> in {activeFilters.location}</>}
              {activeFilters.season && (
                <> for {activeFilters.season === 'summer' ? 'Summer' : 'Fall'}</>
              )}
              {activeFilters.company && <> at {activeFilters.company}</>}
              {activeFilters.profileMatch && <> with resume match</>}
            </p>
          </div>

          {interpretation &&
            (interpretation.corrections.length > 0 || interpretation.ignored.length > 0) && (
              <p className="text-sm text-[var(--editorial-muted)]">
                {interpretation.corrections.length > 0 && (
                  <>
                    Searched for{' '}
                    <span className="font-medium text-[var(--editorial-ink)]">
                      &ldquo;{interpretation.roleQuery}&rdquo;
                    </span>{' '}
                    (corrected{' '}
                    {interpretation.corrections
                      .map((change) => `“${change.from}” → “${change.to}”`)
                      .join(', ')}
                    ).{' '}
                  </>
                )}
                {interpretation.ignored.length > 0 && (
                  <>Not filtered: {interpretation.ignored.join('; ')}.</>
                )}
              </p>
            )}

          {interpretation?.widenedWith && interpretation.widenedWith.length > 0 && (
            <p className="text-sm text-[var(--editorial-muted)]">
              Few direct matches. Also showing: {interpretation.widenedWith.join(', ')}.
            </p>
          )}

          {diagnostics?.outcome === 'partial' && describeFailedSources(diagnostics) && (
            <div
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--editorial-coral)]/40 bg-[var(--editorial-coral-soft)]/30 px-4 py-3 text-sm text-[var(--editorial-ink)]"
            >
              <span>
                Some sources didn&apos;t respond: {describeFailedSources(diagnostics)}. Results may
                be incomplete.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => handleSearch(lastSearchRef.current ?? {})}
              >
                Retry
              </Button>
            </div>
          )}

          {sortedResults?.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--editorial-line)] bg-[var(--editorial-cream-deep)]/45 p-12 text-center">
              <p className="text-body text-[var(--editorial-muted)]">
                {diagnostics?.outcome === 'partial'
                  ? 'No matching internships from the sources that responded.'
                  : 'No matching internships found for this search.'}
              </p>
              <p className="mt-1 text-sm text-[var(--editorial-muted)]">
                Try broadening your search or removing location filters. Coverage is never
                exhaustive, so checking employer career pages directly can still help.
              </p>
            </div>
          ) : (
            <>
              <Separator className="my-2" />
              {sortedResults && (
                <ResultList
                  results={sortedResults}
                  applied={applied}
                  savedJobIds={savedJobIds}
                  onApply={handleApply}
                  onSave={handleSave}
                  onUnsave={handleUnsave}
                />
              )}
              {sortedResults?.some(isFromSharedList) && (
                <p className="text-xs text-[var(--editorial-muted)]">
                  Includes listings from{' '}
                  <a
                    href="https://coawp.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    coawp.com
                  </a>{' '}
                  (CC BY 4.0) and{' '}
                  <a
                    href="https://github.com/SimplifyJobs"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    SimplifyJobs
                  </a>
                  .
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
