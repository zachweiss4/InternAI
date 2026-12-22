import { uniqueTrimmed } from '@/lib/alerts/normalize';
import type { SearchOptions } from '@/lib/search/internships';

/** Every selected field, company and location is its own search, so one alert can need hundreds. */
export const MAX_SEARCHES_PER_ALERT = 20;

export type AlertSearchSource = 'field' | 'company' | 'location';

export type AlertSearchRequest = SearchOptions & {
  source: AlertSearchSource;
};

export type SearchableAlert = {
  field: string | null;
  fieldNames?: string[];
  location: string | null;
  locations?: string[];
  season?: string | null;
  companyNames: string[];
};

export function alertFields(alert: { field: string | null; fieldNames?: string[] }): string[] {
  return uniqueTrimmed([...(alert.fieldNames ?? []), alert.field ?? '']);
}

export function alertLocations(alert: { location: string | null; locations?: string[] }): string[] {
  return uniqueTrimmed([...(alert.locations ?? []), alert.location ?? '']);
}

export function hasAlertCriteria(alert: SearchableAlert): boolean {
  return (
    alert.companyNames.some((company) => company.trim()) ||
    alertFields(alert).length > 0 ||
    alertLocations(alert).length > 0
  );
}

export function buildAlertSearchRequests(
  alert: SearchableAlert,
  limit: number,
): AlertSearchRequest[] {
  if (!hasAlertCriteria(alert)) return [];

  const fields = alertFields(alert);
  const locations = alertLocations(alert);
  const searchLocations = locations.length > 0 ? locations : [null];
  const season = alert.season === 'summer' || alert.season === 'fall' ? alert.season : null;
  const requests: AlertSearchRequest[] = [];

  for (const location of searchLocations) {
    for (const field of fields) {
      requests.push({
        source: 'field',
        query: field,
        location,
        season,
        sort: 'newest',
        limit,
      });
    }

    for (const company of uniqueTrimmed(alert.companyNames)) {
      requests.push({
        source: 'company',
        query: 'internship',
        location,
        company,
        season,
        sort: 'newest',
        limit,
      });
    }

    if (fields.length === 0 && alert.companyNames.length === 0 && location) {
      requests.push({
        source: 'location',
        query: 'internship',
        location,
        season,
        sort: 'newest',
        limit,
      });
    }
  }

  return requests;
}

/**
 * The searches for one run of an alert.  `runNumber` goes up by one each time
 * the alert is due, so an alert with too many searches works through all of
 * them over the following runs instead of only ever running the first ones.
 */
export function requestsForRun<T>(requests: T[], runNumber: number): T[] {
  if (requests.length <= MAX_SEARCHES_PER_ALERT) return requests;
  const start = (runNumber * MAX_SEARCHES_PER_ALERT) % requests.length;
  return [...requests.slice(start), ...requests.slice(0, start)].slice(0, MAX_SEARCHES_PER_ALERT);
}
