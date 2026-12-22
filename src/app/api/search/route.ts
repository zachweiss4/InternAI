import 'server-only';
import { NextResponse } from 'next/server';
import { currentSubscription, settlePendingCheckout } from '@/lib/billing/subscription';
import { prisma } from '@/lib/db';
import { getSessionUser } from '@/lib/require-auth';
import { isWorldwideLocationFilter, searchInternshipsDetailed } from '@/lib/search/internships';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// Search uses a 20s provider budget plus an optional boost; leave headroom.
export const maxDuration = 60;

const FREE_DAILY_LIMIT = 3;

function utcDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const requestedLocation = searchParams.get('location')?.trim() || null;
  const includeNonUs =
    searchParams.get('includeNonUs') === 'true' || isWorldwideLocationFilter(requestedLocation);
  const location = isWorldwideLocationFilter(requestedLocation) ? null : requestedLocation;
  const company = searchParams.get('company')?.trim() || null;
  const q = searchParams.get('q')?.trim() || (company ? 'internship' : '');
  if (!q && !company) {
    return NextResponse.json({ error: 'Missing ?q= param or company filter' }, { status: 400 });
  }

  // Searching needs an account: every search spends paid provider requests, and
  // the daily limit can only be counted per user.
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ paywallReason: 'unauthenticated' }, { status: 402 });
  }

  let { hasAccess: isPaid } = await currentSubscription(user.id);

  if (!isPaid) {
    const today = utcDateString();
    const quota = await prisma.searchQuota.findUnique({
      where: { userId_date: { userId: user.id, date: today } },
    });
    if ((quota?.count ?? 0) >= FREE_DAILY_LIMIT) {
      // They may have just paid and closed the tab before the success page loaded.
      isPaid = await settlePendingCheckout(user.id);
    }
    if (!isPaid && (quota?.count ?? 0) >= FREE_DAILY_LIMIT) {
      return NextResponse.json({ paywallReason: 'quota_exceeded' }, { status: 402 });
    }
  }

  const seasonParam = searchParams.get('season');
  const season = seasonParam === 'summer' || seasonParam === 'fall' ? seasonParam : null;
  const sortParam = searchParams.get('sort');
  const sort = sortParam === 'newest' ? 'newest' : 'relevance';
  const profileMatch = searchParams.get('profileMatch') === 'true';
  const profile = profileMatch
    ? await prisma.userProfile.findUnique({
        where: { userId: user.id },
        select: {
          university: true,
          graduationYear: true,
          jobKeywords: true,
          resumeText: true,
          major: true,
          gpa: true,
          skills: true,
          targetRoles: true,
          targetLocations: true,
          sponsorshipRequired: true,
        },
      })
    : null;
  const {
    results: jobs,
    diagnostics,
    interpretation,
  } = await searchInternshipsDetailed(
    {
      query: q,
      location,
      company,
      season,
      sort,
      profile,
      includeNonUs,
      groupLocations: true,
      widen: true,
    },
    { signal: request.signal, useCache: true },
  );

  // Every source failed or timed out: this is not a "no internships" answer,
  // and it does not use up a free search.
  if (
    jobs.length === 0 &&
    (diagnostics.outcome === 'all_failed' || diagnostics.outcome === 'timeout')
  ) {
    return NextResponse.json(
      {
        error: diagnostics.outcome === 'timeout' ? 'search_timeout' : 'sources_unavailable',
        diagnostics,
      },
      {
        status: diagnostics.outcome === 'timeout' ? 504 : 503,
        headers: { 'cache-control': 'no-store' },
      },
    );
  }

  if (!isPaid) {
    const today = utcDateString();
    await prisma.searchQuota.upsert({
      where: { userId_date: { userId: user.id, date: today } },
      create: { userId: user.id, date: today, count: 1 },
      update: { count: { increment: 1 } },
    });
  }

  return NextResponse.json({
    results: jobs,
    total: jobs.length,
    diagnostics,
    interpretation,
    filters: {
      location: location ?? interpretation.location ?? undefined,
      company: company ?? undefined,
      season: season ?? interpretation.season ?? undefined,
      profileMatch: profileMatch || undefined,
      includeNonUs: includeNonUs || undefined,
      sort,
      role: q,
      keywords: ['internship', 'student', 'early career'],
    },
  });
}
