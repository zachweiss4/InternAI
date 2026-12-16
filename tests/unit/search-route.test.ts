// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const getSessionUser = vi.hoisted(() => vi.fn());
vi.mock('@/lib/require-auth', () => ({ getSessionUser }));

const prisma = vi.hoisted(() => ({
  userSubscription: { findUnique: vi.fn() },
  searchQuota: { findUnique: vi.fn(), upsert: vi.fn() },
  userProfile: { findUnique: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma }));

const searchInternshipsDetailed = vi.hoisted(() => vi.fn());
vi.mock('@/lib/search/internships', () => ({
  searchInternshipsDetailed,
  isWorldwideLocationFilter: (value?: string | null) => value?.toLowerCase() === 'worldwide',
}));

import { GET } from '@/app/api/search/route';

const job = {
  id: 'job-1',
  title: 'Data Analytics Intern',
  company: 'Acme',
  location: 'Miami, FL',
  applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
  source: 'Greenhouse',
  matchScore: 80,
};
const okDiagnostics = {
  outcome: 'results',
  failedSources: [],
  unconfiguredSources: [],
  durationMs: 10,
  sources: [],
};

describe('GET /api/search', () => {
  beforeEach(() => {
    getSessionUser.mockReset();
    searchInternshipsDetailed.mockReset();
    for (const model of Object.values(prisma)) {
      for (const method of Object.values(model)) method.mockReset();
    }
  });

  it('asks a signed-out visitor to sign in without searching', async () => {
    getSessionUser.mockResolvedValue(null);
    const res = await GET(new Request('https://internai.dev/api/search?q=data+analytics'));
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ paywallReason: 'unauthenticated' });
    expect(searchInternshipsDetailed).not.toHaveBeenCalled();
    expect(prisma.searchQuota.findUnique).not.toHaveBeenCalled();
  });

  it('still serves a signed-in free user under the daily limit and counts the search', async () => {
    getSessionUser.mockResolvedValue({ id: 'u1' });
    prisma.userSubscription.findUnique.mockResolvedValue(null);
    prisma.searchQuota.findUnique.mockResolvedValue({ count: 2 });
    searchInternshipsDetailed.mockResolvedValue({
      results: [job],
      diagnostics: okDiagnostics,
      interpretation: {},
    });
    const res = await GET(new Request('https://internai.dev/api/search?q=data+analytics'));
    expect(res.status).toBe(200);
    expect((await res.json()).results).toHaveLength(1);
    expect(prisma.searchQuota.upsert).toHaveBeenCalledTimes(1);
  });

  it('stops a signed-in free user who has used the daily limit', async () => {
    getSessionUser.mockResolvedValue({ id: 'u1' });
    prisma.userSubscription.findUnique.mockResolvedValue(null);
    prisma.searchQuota.findUnique.mockResolvedValue({ count: 3 });
    const res = await GET(new Request('https://internai.dev/api/search?q=data+analytics'));
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ paywallReason: 'quota_exceeded' });
    expect(searchInternshipsDetailed).not.toHaveBeenCalled();
  });

  it('does not count searches for a paying user', async () => {
    getSessionUser.mockResolvedValue({ id: 'u2' });
    prisma.userSubscription.findUnique.mockResolvedValue({ status: 'active', plan: 'basic' });
    searchInternshipsDetailed.mockResolvedValue({
      results: [job],
      diagnostics: okDiagnostics,
      interpretation: {},
    });
    const res = await GET(new Request('https://internai.dev/api/search?q=data+analytics'));
    expect(res.status).toBe(200);
    expect(prisma.searchQuota.findUnique).not.toHaveBeenCalled();
    expect(prisma.searchQuota.upsert).not.toHaveBeenCalled();
  });

  it('keeps the 400 for a request with no query', async () => {
    getSessionUser.mockResolvedValue(null);
    const res = await GET(new Request('https://internai.dev/api/search'));
    expect(res.status).toBe(400);
  });
});
