// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildAlertSearchRequests,
  hasAlertCriteria,
  MAX_SEARCHES_PER_ALERT,
  requestsForRun,
} from '@/lib/alerts/search-requests';

describe('alert search requests', () => {
  it('does not create a broad search for empty alerts', () => {
    const alert = {
      field: null,
      fieldNames: [],
      location: null,
      locations: [],
      season: null,
      companyNames: [],
    };

    expect(hasAlertCriteria(alert)).toBe(false);
    expect(buildAlertSearchRequests(alert, 12)).toEqual([]);
  });

  it('builds one search per selected field, company, and location', () => {
    const requests = buildAlertSearchRequests(
      {
        field: null,
        fieldNames: ['Product Management', 'Data Science'],
        location: null,
        locations: ['United States', 'Remote'],
        season: 'summer',
        companyNames: ['Google'],
      },
      12,
    );

    expect(requests).toEqual([
      {
        source: 'field',
        query: 'Product Management',
        location: 'United States',
        season: 'summer',
        sort: 'newest',
        limit: 12,
      },
      {
        source: 'field',
        query: 'Data Science',
        location: 'United States',
        season: 'summer',
        sort: 'newest',
        limit: 12,
      },
      {
        source: 'company',
        query: 'internship',
        location: 'United States',
        company: 'Google',
        season: 'summer',
        sort: 'newest',
        limit: 12,
      },
      {
        source: 'field',
        query: 'Product Management',
        location: 'Remote',
        season: 'summer',
        sort: 'newest',
        limit: 12,
      },
      {
        source: 'field',
        query: 'Data Science',
        location: 'Remote',
        season: 'summer',
        sort: 'newest',
        limit: 12,
      },
      {
        source: 'company',
        query: 'internship',
        location: 'Remote',
        company: 'Google',
        season: 'summer',
        sort: 'newest',
        limit: 12,
      },
    ]);
  });

  it('supports location-only alerts without falling back to an unfiltered search', () => {
    expect(
      buildAlertSearchRequests(
        {
          field: null,
          fieldNames: [],
          location: null,
          locations: ['Miami, FL'],
          season: null,
          companyNames: [],
        },
        8,
      ),
    ).toEqual([
      {
        source: 'location',
        query: 'internship',
        location: 'Miami, FL',
        season: null,
        sort: 'newest',
        limit: 8,
      },
    ]);
  });

  it('caps the searches in one run and covers the rest on the following days', () => {
    const requests = Array.from({ length: 45 }, (_, n) => ({
      source: 'field' as const,
      query: `field ${n}`,
    }));
    const days = [0, 1, 2].map((day) => requestsForRun(requests, day));
    for (const day of days) expect(day).toHaveLength(MAX_SEARCHES_PER_ALERT);
    expect(new Set(days.flat().map((request) => request.query)).size).toBe(45);
    expect(requestsForRun(requests.slice(0, 5), 3)).toEqual(requests.slice(0, 5));
  });
});
