import { z } from 'zod';

export const SearchQuerySchema = z.object({
  query: z.string().min(1).max(500),
});

export const SearchFiltersSchema = z.object({
  role: z.string().optional(),
  location: z.string().optional(),
  company: z.string().optional(),
  season: z.enum(['summer', 'fall']).optional(),
  profileMatch: z.boolean().optional(),
  includeNonUs: z.boolean().optional(),
  sort: z.enum(['relevance', 'newest']).optional(),
  salaryMin: z.number().optional(),
  modality: z.enum(['remote', 'hybrid', 'on-site']).optional(),
  keywords: z.array(z.string()).default([]),
});

export const InternshipResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  company: z.string(),
  location: z.string(),
  salaryMin: z.number().optional(),
  salaryMax: z.number().optional(),
  salaryPeriod: z.enum(['hour', 'week', 'month', 'year']).optional(),
  modality: z.enum(['remote', 'hybrid', 'on-site']).optional(),
  applyUrl: z.string().url(),
  postedAt: z.string().nullable(),
  matchScore: z.number().min(0).max(100).optional(),
  seasonMatch: z.enum(['summer', 'fall']).optional(),
  fitReasons: z.array(z.string()).optional(),
  description: z.string().optional(),
  source: z.string().optional(),
  sources: z.array(z.string()).optional(),
  relevance: z.enum(['title', 'related']).optional(),
  terms: z.array(z.string()).optional(),
  applyVia: z.string().optional(),
  ageFlag: z.enum(['older']).optional(),
  otherLocations: z
    .array(z.object({ id: z.string(), location: z.string(), applyUrl: z.string().url() }))
    .optional(),
  otherLocationCount: z.number().optional(),
  relatedField: z.string().optional(),
  rankScore: z.number().optional(),
});

export const SearchOutcomeSchema = z.enum([
  'results',
  'no_matches',
  'partial',
  'all_failed',
  'timeout',
]);

export const SourceDiagnosticSchema = z.object({
  source: z.string(),
  status: z.enum([
    'ok',
    'partial',
    'empty',
    'error',
    'timeout',
    'auth',
    'quota',
    'not_configured',
    'skipped',
  ]),
  results: z.number(),
  requests: z.number(),
  failedRequests: z.number(),
  durationMs: z.number(),
  bestEffort: z.boolean().optional(),
  detail: z.string().optional(),
  failures: z
    .array(
      z.object({
        target: z.string(),
        kind: z.enum(['error', 'timeout', 'auth', 'quota']),
        status: z.number().optional(),
        count: z.number(),
      }),
    )
    .optional(),
});

export const SearchDiagnosticsSchema = z.object({
  outcome: SearchOutcomeSchema,
  durationMs: z.number(),
  sources: z.array(SourceDiagnosticSchema),
  failedSources: z.array(z.string()),
  unconfiguredSources: z.array(z.string()),
  cache: z.object({ status: z.enum(['hit', 'miss']), ageMs: z.number().optional() }).optional(),
});

export const QueryInterpretationSchema = z.object({
  original: z.string(),
  roleQuery: z.string(),
  corrections: z.array(z.object({ from: z.string(), to: z.string() })),
  location: z.string().nullable(),
  season: z.enum(['summer', 'fall']).nullable(),
  modality: z.enum(['remote', 'hybrid', 'on-site']).nullable(),
  fields: z.array(z.string()),
  ignored: z.array(z.string()),
  widenedWith: z.array(z.string()).optional(),
});

export const SearchResponseSchema = z.object({
  results: z.array(InternshipResultSchema),
  filters: SearchFiltersSchema,
  total: z.number(),
  diagnostics: SearchDiagnosticsSchema.optional(),
  interpretation: QueryInterpretationSchema.optional(),
});

/** Body of a 503/504 when no source could be searched (not a "no matches" answer). */
export const SearchUnavailableResponseSchema = z.object({
  error: z.enum(['sources_unavailable', 'search_timeout']),
  diagnostics: SearchDiagnosticsSchema,
});

export type SearchQuery = z.infer<typeof SearchQuerySchema>;
export type SearchFilters = z.infer<typeof SearchFiltersSchema>;
export type InternshipResult = z.infer<typeof InternshipResultSchema>;
export type SearchResponse = z.infer<typeof SearchResponseSchema>;
export type SearchDiagnostics = z.infer<typeof SearchDiagnosticsSchema>;
export type QueryInterpretation = z.infer<typeof QueryInterpretationSchema>;
