import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-search runtime for outbound provider requests.
 *
 * Every provider call made during one search runs inside a "run" (overall
 * deadline + cancellation + a concurrency limit) and inside a "source" (a
 * user-facing provider name).  The fetch helpers record each request's outcome
 * against the current source so the search can tell "no matching internships"
 * apart from "the provider failed / timed out / rejected our key".
 *
 * Nothing here logs URLs, headers, or credentials: diagnostics carry only the
 * source name, counts, durations, and an outcome category.
 */

export type SourceStatus =
  | 'ok'
  | 'partial'
  | 'empty'
  | 'error'
  | 'timeout'
  | 'auth'
  | 'quota'
  | 'not_configured'
  | 'skipped';

export type FailureKind = 'error' | 'timeout' | 'auth' | 'quota';

export interface SourceDiagnostic {
  source: string;
  status: SourceStatus;
  /** Raw results the source returned before relevance/location filtering. */
  results: number;
  requests: number;
  failedRequests: number;
  durationMs: number;
  /** Best-effort sources (speculative crawls) do not make a search "partial". */
  bestEffort?: boolean;
  /** Short, redacted provider message for a rejected key or exhausted quota. */
  detail?: string;
  /** Which hosts failed and how (at most 10, most failures first). Never a full URL. */
  failures?: SourceFailure[];
}

export interface SourceFailure {
  /** Host name of the failed request (no path, query or credentials). */
  target: string;
  kind: FailureKind;
  /** HTTP status when the host answered. */
  status?: number;
  count: number;
}

const MAX_REPORTED_FAILURES = 10;

interface SourceState {
  name: string;
  requests: number;
  failed: number;
  failures: Record<FailureKind, number>;
  failedTargets: Map<string, SourceFailure>;
  notConfigured: boolean;
  detail?: string;
}

class Limiter {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const index = this.queue.indexOf(start);
          if (index >= 0) this.queue.splice(index, 1);
          reject(signal?.reason ?? new Error('aborted'));
        };
        const start = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
        this.queue.push(start);
      });
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.queue.shift()?.();
    }
  }
}

interface RunState {
  signal: AbortSignal;
  deadline: number;
  limiter: Limiter;
}

const storage = new AsyncLocalStorage<{ run: RunState; source?: SourceState }>();

export const DEFAULT_REQUEST_TIMEOUT_MS = 6500;
const MAX_CONCURRENT_REQUESTS = 48;

export function createSearchRun(options: {
  deadlineMs: number;
  signal?: AbortSignal | null;
}): RunState & { controller: AbortController; dispose: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('Search deadline reached', 'TimeoutError')),
    options.deadlineMs,
  );
  const onParentAbort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) controller.abort(options.signal.reason);
  else options.signal?.addEventListener('abort', onParentAbort, { once: true });
  return {
    controller,
    signal: controller.signal,
    deadline: Date.now() + options.deadlineMs,
    limiter: new Limiter(MAX_CONCURRENT_REQUESTS),
    dispose: () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onParentAbort);
    },
  };
}

export function withSearchRun<T>(run: RunState, fn: () => Promise<T>): Promise<T> {
  return storage.run({ run }, fn);
}

function currentRun(): RunState | undefined {
  return storage.getStore()?.run;
}

function currentSource(): SourceState | undefined {
  return storage.getStore()?.source;
}

/** Milliseconds left before the current run's deadline (Infinity outside a run). */
export function remainingRunTime(): number {
  const run = currentRun();
  return run ? run.deadline - Date.now() : Number.POSITIVE_INFINITY;
}

/** Providers call this when their API key is missing, so the UI can say so. */
export function markSourceNotConfigured(): void {
  const source = currentSource();
  if (source) source.notConfigured = true;
}

/** Count a lookup that needed no network call (e.g. an in-memory cached list). */
/**
 * Run work that must outlive the current search (e.g. a shared cache refresh)
 * outside the run context, so the run's deadline and abort do not cancel it.
 */
export function runOutsideSearch<T>(fn: () => T): T {
  return storage.exit(fn);
}

export function markSourceUsed(): void {
  recordRequest();
}

function recordRequest(): void {
  const source = currentSource();
  if (source) source.requests += 1;
}

/** Reduce a URL or host to a bare host name, so no path, query or key is ever reported. */
function failureTarget(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '').toLowerCase() || 'unknown';
  } catch {
    return /^[a-z0-9.-]+$/i.test(raw) ? raw.replace(/^www\./, '').toLowerCase() : 'unknown';
  }
}

/**
 * Count a failed request on the current source.  `target` (a URL or host) and
 * `status` feed the per-host failure list in the source's diagnostic.
 */
export function recordFailure(kind: FailureKind, target?: string, status?: number): void {
  const source = currentSource();
  if (!source) return;
  source.failed += 1;
  source.failures[kind] += 1;
  if (!target) return;
  const host = failureTarget(target);
  const key = `${host}|${kind}|${status ?? ''}`;
  const entry = source.failedTargets.get(key);
  if (entry) entry.count += 1;
  else {
    source.failedTargets.set(key, {
      target: host,
      kind,
      ...(status === undefined ? {} : { status }),
      count: 1,
    });
  }
}

/**
 * Reads a provider secret from the environment, tolerating the two common
 * dashboard paste mistakes: surrounding whitespace/newlines and wrapping quotes
 * (copied from a `.env` line such as KEY="abc").  Returns undefined when empty.
 */
export function providerSecret(name: string): string | undefined {
  let value = process.env[name]?.trim();
  if (!value) return undefined;
  const quoted = /^(['"`])([\s\S]*)\1$/.exec(value);
  if (quoted) value = quoted[2]?.trim() ?? '';
  return value || undefined;
}

/**
 * A short provider error message safe to return to browsers: long token-like
 * strings (keys, ids) and URL query strings are removed.
 */
export function redactProviderMessage(text: string): string | undefined {
  let message = text;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      const candidate = record.error ?? record.message ?? record.detail ?? record.errors;
      if (typeof candidate === 'string') message = candidate;
      else if (candidate && typeof candidate === 'object') {
        const nested = (candidate as Record<string, unknown>).message;
        if (typeof nested === 'string') message = nested;
      }
    }
  } catch {
    // not JSON: use the raw text
  }
  const cleaned = message
    .replace(/<[^>]+>/g, ' ')
    .replace(/\?[^\s"']*/g, '')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  return cleaned || undefined;
}

/** Attach a short, already-safe note to the current source (first note wins). */
export function noteSource(detail: string | undefined): void {
  recordFailureDetail(detail);
}

function recordFailureDetail(detail: string | undefined): void {
  const source = currentSource();
  if (source && detail && !source.detail) source.detail = detail;
}

export function failureKindForStatus(status: number): FailureKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402 || status === 429) return 'quota';
  return 'error';
}

export function failureKindForError(error: unknown): FailureKind {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (name === 'TimeoutError' || name === 'AbortError' || /timed out|deadline/i.test(message)) {
    return 'timeout';
  }
  return 'error';
}

/** Combines the per-request timeout with the run's deadline/cancellation. */
export function requestSignal(timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): AbortSignal {
  const run = currentRun();
  const remaining = run ? Math.max(1, run.deadline - Date.now()) : timeoutMs;
  const timeout = AbortSignal.timeout(Math.min(timeoutMs, remaining));
  return run ? AbortSignal.any([timeout, run.signal]) : timeout;
}

export interface TrackedFetchOptions {
  timeoutMs?: number;
  /** Treat 404/410 as an empty answer instead of a provider failure (speculative crawls). */
  notFoundIsEmpty?: boolean;
}

/**
 * fetch() + full body read under one abort signal, with outcome tracking.
 * Returns null for any failure; the failure is recorded on the current source.
 */
export async function trackedFetchText(
  url: string,
  init: RequestInit & { next?: { revalidate?: number } },
  options: TrackedFetchOptions = {},
): Promise<{ status: number; headers: Headers; text: string } | null> {
  const run = currentRun();
  const exec = async () => {
    recordRequest();
    const signal = requestSignal(options.timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal });
      if (!res.ok) {
        if (options.notFoundIsEmpty && (res.status === 404 || res.status === 410)) {
          await res.body?.cancel().catch(() => undefined);
          return null;
        }
        recordFailure(failureKindForStatus(res.status), url, res.status);
        const body = await res.text().catch(() => '');
        recordFailureDetail(
          `HTTP ${res.status}: ${redactProviderMessage(body.slice(0, 2000)) ?? ''}`.trim(),
        );
        return null;
      }
      // The same signal covers body consumption, so a stalled body cannot hang the search.
      const text = await res.text();
      return { status: res.status, headers: res.headers, text };
    } catch (error) {
      const kind = failureKindForError(error);
      recordFailure(kind, url);
      recordFailureDetail(
        kind === 'timeout' ? 'request timed out' : redactProviderMessage(String(error)),
      );
      return null;
    }
  };
  if (!run) return exec();
  try {
    return await run.limiter.run(exec, run.signal);
  } catch (error) {
    // Aborted while queued for a slot.
    recordRequest();
    recordFailure(failureKindForError(error), url);
    return null;
  }
}

export async function trackedFetchJson<T>(
  url: string,
  init: RequestInit & { next?: { revalidate?: number } },
  options: TrackedFetchOptions = {},
): Promise<T | null> {
  const response = await trackedFetchText(url, init, options);
  if (!response) return null;
  try {
    return JSON.parse(response.text) as T;
  } catch {
    recordFailure('error', url);
    return null;
  }
}

/** Run a node:https style request under the current run's limiter. */
export async function runLimited<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const run = currentRun();
  const exec = () => {
    recordRequest();
    return task(requestSignal());
  };
  if (!run) return exec();
  return run.limiter.run(exec, run.signal);
}

function statusFor(state: SourceState, results: number, timedOut: boolean): SourceStatus {
  if (timedOut) return 'timeout';
  if (state.requests === 0) {
    if (results > 0) return 'ok';
    return state.notConfigured ? 'not_configured' : 'skipped';
  }
  if (state.failed >= state.requests) {
    const { auth, quota, timeout } = state.failures;
    if (auth > 0) return 'auth';
    if (quota > 0) return 'quota';
    if (timeout > 0) return 'timeout';
    return 'error';
  }
  if (state.failed > 0) return results > 0 ? 'partial' : 'error';
  return results > 0 ? 'ok' : 'empty';
}

/**
 * Run one provider inside the current search run.  If the run deadline passes
 * first, the source is reported as timed out and contributes no results
 * (in-flight requests are aborted by the run signal).
 */
export async function runSource<T>(
  name: string,
  task: () => Promise<T[]>,
  options: { bestEffort?: boolean } = {},
): Promise<{ results: T[]; diagnostic: SourceDiagnostic }> {
  const store = storage.getStore();
  const state: SourceState = {
    name,
    requests: 0,
    failed: 0,
    failures: { error: 0, timeout: 0, auth: 0, quota: 0 },
    failedTargets: new Map(),
    notConfigured: false,
  };
  const started = Date.now();
  const run = store?.run;

  let timedOut = false;
  let results: T[] = [];
  const work = storage.run({ run: run as RunState, source: state }, async () => {
    try {
      return await task();
    } catch (error) {
      state.requests = Math.max(state.requests, 1);
      state.failed = state.requests;
      state.failures[failureKindForError(error)] += 1;
      return [] as T[];
    }
  });

  if (run) {
    const deadline = new Promise<'deadline'>((resolve) => {
      if (run.signal.aborted) return resolve('deadline');
      run.signal.addEventListener('abort', () => resolve('deadline'), { once: true });
    });
    const outcome = await Promise.race([work, deadline]);
    if (outcome === 'deadline') {
      timedOut = true;
      work.catch(() => undefined);
    } else {
      results = outcome;
    }
  } else {
    results = await work;
  }

  return {
    results,
    diagnostic: {
      source: name,
      status: statusFor(state, results.length, timedOut),
      results: results.length,
      requests: state.requests,
      failedRequests: state.failed,
      durationMs: Date.now() - started,
      ...(options.bestEffort ? { bestEffort: true } : {}),
      ...(state.detail ? { detail: state.detail } : {}),
      ...(state.failedTargets.size > 0
        ? {
            failures: [...state.failedTargets.values()]
              .sort((a, b) => b.count - a.count)
              .slice(0, MAX_REPORTED_FAILURES),
          }
        : {}),
    },
  };
}

export type SearchOutcome = 'results' | 'no_matches' | 'partial' | 'all_failed' | 'timeout';

export function summarizeDiagnostics(
  sources: SourceDiagnostic[],
  resultCount: number,
  aborted: boolean,
): { outcome: SearchOutcome; failedSources: string[]; unconfiguredSources: string[] } {
  // Transient failures make a search "partial".  A rejected key ('auth') or a
  // used-up plan ('quota': every request refused) repeats on every search until
  // someone acts or the plan renews, so, like a missing key, it is reported in
  // unconfiguredSources (and in each source's status) rather than putting a
  // "some sources failed" banner on every search and stopping answers being reused.
  const failedStatuses: SourceStatus[] = ['error', 'timeout'];
  const configurationStatuses: SourceStatus[] = ['not_configured', 'auth', 'quota'];
  const primary = sources.filter(
    (source) =>
      !source.bestEffort &&
      source.status !== 'skipped' &&
      !configurationStatuses.includes(source.status),
  );
  const failed = primary.filter((source) => failedStatuses.includes(source.status));
  const failedSources = failed.map((source) => source.source);
  const unconfiguredSources = sources
    .filter((source) => configurationStatuses.includes(source.status))
    .map((source) => source.source);

  if (primary.length > 0 && failed.length === primary.length) {
    const allTimedOut = failed.every((source) => source.status === 'timeout');
    return {
      outcome: allTimedOut || aborted ? 'timeout' : 'all_failed',
      failedSources,
      unconfiguredSources,
    };
  }
  if (failed.length > 0) return { outcome: 'partial', failedSources, unconfiguredSources };
  return {
    outcome: resultCount > 0 ? 'results' : 'no_matches',
    failedSources,
    unconfiguredSources,
  };
}
