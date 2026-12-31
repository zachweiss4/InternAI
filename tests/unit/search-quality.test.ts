// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type Mod = typeof import('@/lib/search/internships');
let m: Mod;

beforeAll(async () => {
  m = await import('@/lib/search/internships');
});

function listing(
  overrides: Partial<import('@/lib/search/internships').InternshipSearchResult>,
): import('@/lib/search/internships').InternshipSearchResult {
  return {
    id: overrides.id ?? `id-${Math.random()}`,
    title: 'Software Engineering Intern',
    company: 'Acme',
    location: 'Austin, TX',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/123',
    postedAt: new Date().toISOString(),
    source: 'Greenhouse',
    ...overrides,
  };
}

describe('role intent and query expansion', () => {
  it('does not turn mechanical engineering into software engineering', () => {
    const terms = m.roleMatchTermsFor('mechanical engineering');
    expect(terms).toContain('mechanical engineering');
    expect(terms).not.toContain('engineer');
    expect(terms).not.toContain('software engineer');
    const queries = m.__testing.generalQueryVariants('mechanical engineering');
    expect(queries.some((q) => /software|sde/.test(q))).toBe(false);
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Software Engineering Intern' }),
        'mechanical engineering',
      ),
    ).toBeNull();
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Mechanical Engineering Intern' }),
        'mechanical engineering',
      ),
    ).toBe('title');
  });

  it('keeps unknown engineering disciplines as a phrase instead of matching every engineer', () => {
    const terms = m.roleMatchTermsFor('nuclear engineering internship');
    expect(terms).toContain('nuclear engineering');
    expect(terms).not.toContain('engineering');
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Software Engineer Intern' }),
        'nuclear engineering',
      ),
    ).toBeNull();
  });

  it('keeps both fields for "product management or data science"', () => {
    const queries = m.__testing
      .generalQueryVariants('product management or data science')
      .slice(0, 2);
    expect(queries).toEqual(['product management internship', 'data science internship']);
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Data Science Intern' }),
        'product management or data science',
      ),
    ).toBe('title');
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Product Manager Intern' }),
        'product management or data science',
      ),
    ).toBe('title');
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Product Designer Intern' }),
        'product management or data science',
      ),
    ).toBeNull();
  });

  it('treats a bare "product" search as product management', () => {
    expect(m.recognizedRoleFields('product internship')).toEqual(['product management']);
    expect(m.recognizedRoleFields('product design')).toEqual(['product design']);
  });

  it('supports abbreviations, hyphenation and spacing variants', () => {
    for (const [query, title] of [
      ['SWE', 'Software Engineer Intern'],
      ['SDE', 'Software Development Engineer Intern'],
      ['front-end', 'Front End Developer Intern'],
      ['front end', 'Frontend Engineering Intern'],
      ['frontend', 'Front-End Engineer Intern'],
      ['back-end', 'Backend Engineer Intern'],
      ['full stack', 'Full-Stack Developer Intern'],
      ['BI', 'Business Intelligence Intern'],
      ['UX', 'UX/UI Design Intern'],
      ['APM', 'Associate Product Manager Intern'],
      ['ML', 'Machine Learning Intern'],
      ['AI', 'AI Research Intern'],
      ['data analysts', 'Data Analyst Intern'],
    ] as const) {
      expect(m.roleRelevanceForResult(listing({ title }), query), `${query} -> ${title}`).toBe(
        'title',
      );
    }
  });

  it('never matches abbreviations inside unrelated words or the employer name', () => {
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Sweden Office Intern', location: 'Stockholm' }),
        'swe',
      ),
    ).toBeNull();
    expect(
      m.roleRelevanceForResult(listing({ title: 'Taxidermy Intern' }), 'accounting'),
    ).toBeNull();
    expect(
      m.roleRelevanceForResult(
        listing({ title: 'Sales Intern', company: 'Data Science Inc' }),
        'data science',
      ),
    ).toBeNull();
  });

  it('does not infer relevance from an incidental description phrase on a specific title', () => {
    expect(
      m.roleRelevanceForResult(
        listing({
          title: 'Marketing Intern',
          description: 'Work alongside our software engineering team on launches.',
        }),
        'software engineering',
      ),
    ).toBeNull();
    expect(
      m.roleRelevanceForResult(
        listing({
          title: 'Summer 2027 Technology Intern',
          description: 'Build features as part of our software development team.',
        }),
        'software engineering',
      ),
    ).toBe('related');
  });
});

describe('spelling correction and natural-language queries', () => {
  it('corrects common misspellings and reports the change', () => {
    const interpretation = m.interpretSearchQuery('sofware enginering');
    expect(interpretation.roleQuery).toBe('software engineering');
    expect(interpretation.corrections).toEqual([
      { from: 'sofware', to: 'software' },
      { from: 'enginering', to: 'engineering' },
    ]);
    expect(m.interpretSearchQuery('machine lerning').roleQuery).toBe('machine learning');
  });

  it('does not "correct" valid words or plurals', () => {
    for (const query of [
      'product managers',
      'data analysts',
      'software engineers',
      'research',
      'marketing',
    ]) {
      expect(m.interpretSearchQuery(query).corrections, query).toEqual([]);
    }
  });

  it('extracts location, modality, season and pay from natural language', () => {
    const ny = m.interpretSearchQuery('Data science internship in New York, $5000+/month');
    expect(ny.location).toBe('New York');
    expect(ny.roleQuery).toBe('Data science internship');
    expect(ny.ignored[0]).toMatch(/\$5000\+\/month/);
    const remote = m.interpretSearchQuery('Remote frontend internship in React');
    expect(remote.modality).toBe('remote');
    expect(remote.location).toBeNull();
    expect(remote.roleQuery).toBe('frontend internship in React');
    const summer = m.interpretSearchQuery('summer 2027 swe internship in Austin, TX');
    expect(summer.season).toBe('summer');
    expect(summer.location).toBe('Austin, TX');
  });
});

describe('U.S. location policy', () => {
  const us = (location: string) => m.matchesSearchLocationPolicy(location, {}, undefined);
  it('keeps explicit U.S., multi-location with a U.S. option, and unknown locations', () => {
    for (const location of [
      'Austin, TX',
      'NYC',
      'SF',
      'Remote in USA',
      'Remote (United States)',
      'See posting',
      '6 Locations',
      'Remote',
      'Indianapolis, IN',
      'Fort Wayne, IN',
      'Denver, CO',
      'CA - San Francisco',
      'Paris, TX',
      'Albuquerque, New Mexico',
      'Bellevue, Washington; Mountain View, California; Vancouver, Canada',
      'New York, NY; London, UK',
      'Cambridge',
    ]) {
      expect(us(location), location).toBe(true);
    }
  });

  it('excludes listings explicitly limited to foreign countries, including restricted remote', () => {
    for (const location of [
      'Remote - Canada',
      'Remote in India',
      'Hybrid - Toronto, Canada',
      'Poland, Warsaw; Poland, Remote',
      'Canada, Toronto; Canada, Remote',
      'Armenia, Yerevan; Armenia, Remote',
      'Bengaluru, Karnataka, IND',
      'Pune, IN',
      'Vancouver, BC, CA',
      'Toronto, ON',
      'CA-Ontario-Toronto',
      'London, England, GBR',
      'London, UK',
      'Horana, Western, LK',
      'India, Multiple Locations, Multiple Locations; IN',
      'Bogota, CO',
      'Remote - EMEA',
    ]) {
      expect(us(location), location).toBe(false);
    }
  });

  it('preserves intentional worldwide and foreign searches', () => {
    expect(m.matchesSearchLocationPolicy('Remote - Canada', { includeNonUs: true }, 'remote')).toBe(
      true,
    );
    expect(m.matchesSearchLocationPolicy('Toronto, ON', { location: 'Toronto' }, 'on-site')).toBe(
      true,
    );
  });

  it('uses location evidence for city/state filters, including shorthands and known cities', () => {
    expect(m.matchesLocationFilter('NYC', 'New York')).toBe(true);
    expect(m.matchesLocationFilter('SF', 'San Francisco')).toBe(true);
    expect(m.matchesLocationFilter('Miami', 'Florida')).toBe(true);
    expect(m.matchesLocationFilter('Baton Rouge, LA', 'Los Angeles')).toBe(false);
    expect(m.matchesLocationFilter('See posting', 'Florida')).toBe(false);
  });

  it('does not take a web result location from the search filter', () => {
    expect(m.locationFromListingTitle('Software Intern - Austin, TX | Acme')).toBe('Austin, TX');
    expect(m.locationFromListingTitle('Software Engineering Intern')).toBeNull();
  });
});

describe('listing quality', () => {
  it('excludes senior/full-time roles that only mention internship experience', () => {
    expect(
      m.__testing.hasFullTimeCareerSignal(
        listing({
          title: 'Senior Software Engineer',
          description: 'Internship experience a plus.',
        }),
      ),
    ).toBe(true);
    expect(m.__testing.hasFullTimeCareerSignal(listing({ title: 'Product Manager Intern' }))).toBe(
      false,
    );
    expect(m.__testing.hasFullTimeCareerSignal(listing({ title: 'Staff Accountant Intern' }))).toBe(
      false,
    );
  });

  it('rejects search pages as application links', () => {
    expect(
      m.__testing.isActionablePosting(
        listing({
          applyUrl: 'https://www.google.com/search?q=software+intern',
          source: 'Google Jobs',
        }),
      ),
    ).toBe(false);
  });

  it('keeps Google Careers postings, which live on google.com', () => {
    // Regression found by the offline replay: every google.com URL was treated as a search page.
    expect(
      m.__testing.isActionablePosting(
        listing({
          title: 'Software Engineering Intern, PhD, Summer 2027',
          company: 'Google',
          source: 'Company Site',
          applyUrl:
            'https://www.google.com/about/careers/applications/jobs/results/123456789-software-engineering-intern-phd-summer-2027',
        }),
      ),
    ).toBe(true);
  });

  it('does not mark on-site jobs remote because a description mentions remote', () => {
    expect(
      m.__testing.inferModality('Software Intern Austin, TX', 'This role is not remote.'),
    ).toBe('on-site');
    expect(
      m.__testing.inferModality('Software Intern Austin, TX', 'Remote collaboration tools.'),
    ).toBe('on-site');
    expect(m.__testing.inferModality('Software Intern', 'This is a fully remote internship.')).toBe(
      'remote',
    );
    expect(m.__testing.inferModality('Software Intern - Remote')).toBe('remote');
  });

  it('dedupes aggregator copies but keeps distinct direct requisitions', () => {
    const direct = listing({ id: 'a', applyUrl: 'https://boards.greenhouse.io/acme/jobs/1' });
    const aggregator = listing({
      id: 'b',
      source: 'JSearch',
      applyUrl: 'https://www.ziprecruiter.com/job/abc',
      salaryMin: 30,
      salaryMax: 40,
      salaryPeriod: 'hour',
    });
    const otherReq = listing({ id: 'c', applyUrl: 'https://boards.greenhouse.io/acme/jobs/2' });
    const fallSeason = listing({
      id: 'd',
      title: 'Software Engineering Intern - Fall 2027',
      applyUrl: 'https://boards.greenhouse.io/acme/jobs/3',
    });
    const deduped = m.__testing.dedupe([direct, aggregator, otherReq, fallSeason]);
    expect(deduped).toHaveLength(3);
    const merged = deduped.find((result) => result.id === 'a');
    expect(merged?.applyUrl).toBe('https://boards.greenhouse.io/acme/jobs/1');
    expect(merged?.sources).toEqual(['Greenhouse', 'JSearch']);
    expect(merged?.salaryPeriod).toBe('hour');
  });

  it('maps JSearch salaries only with a stated period and spells out ambiguous country codes', () => {
    const mapped = m.mapJSearchJob({
      job_title: 'Data Analyst Intern',
      employer_name: 'Acme',
      job_apply_link: 'https://jobs.lever.co/acme/1',
      job_city: 'Pune',
      job_state: 'MH',
      job_country: 'IN',
      job_min_salary: 20,
      job_max_salary: 25,
    });
    expect(mapped?.location).toBe('Pune, MH, India');
    expect(mapped?.salaryMin).toBeUndefined();
  });
});

describe('defects found by the offline replay of production results', () => {
  const rel = (title: string, query: string) => m.roleRelevanceForResult(listing({ title }), query);

  it('matches common real-world title variants', () => {
    expect(rel('2027 Software Dev Engineer Internship, AWS EC2', 'software engineering')).toBe(
      'title',
    );
    expect(rel('Silicon Engineering Intern, PhD, Summer 2027', 'electrical engineering')).toBe(
      'title',
    );
    expect(
      rel('NVIDIA 2027 Internships: Hardware Physical Design / VLSI', 'electrical engineering'),
    ).toBe('title');
    expect(
      rel(
        "2027 Applied Science Internship - United States - Master's Student Science Recruiting",
        'machine learning',
      ),
    ).toBe('title');
    expect(rel('Internal Audit Intern (Summer 2027)', 'finance')).toBe('title');
    expect(rel('Business Controller Intern', 'accounting')).toBe('title');
  });

  it('does not treat every title containing "product" as product management', () => {
    expect(
      rel(
        'Software Engineer, Internship - Connectivity Platform and Product',
        'product management',
      ),
    ).toBeNull();
    expect(
      rel('Product Regulatory and Privacy Intern (Summer 2027)', 'product management'),
    ).toBeNull();
    expect(rel('Product Intern', 'product management')).toBe('title');
    expect(rel('Product Analyst Intern', 'product management')).toBe('title');
    expect(rel('Associate Product Manager Intern', 'product management')).toBe('title');
  });

  it('recognises foreign cities and ISO-3 codes seen without a country', () => {
    for (const location of [
      'Bucharest',
      'Basel',
      'Istanbul, TUR',
      'Dubai, ARE',
      'Luxembourg, LUX',
      'Belgrade',
    ]) {
      expect(m.classifyLocation(location), location).toBe('foreign');
    }
    expect(m.classifyLocation('Austin, Texas, USA')).toBe('us');
  });
});

describe('retired provider labels', () => {
  it('still accepts a saved job whose source is a retired provider label', async () => {
    const { JobDataSchema } = await import('@/lib/contracts/saved');
    const parsed = JobDataSchema.safeParse({
      title: 'Data Intern',
      company: 'Acme',
      location: 'Austin, TX',
      applyUrl: 'https://acme.example/jobs/1',
      source: 'Bright Data',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('worldwide location words', () => {
  it('treats "international" and "outside US" like "worldwide"', () => {
    const raw = [
      listing({ id: 'ca', title: 'Software Engineer Intern', location: 'Toronto, ON, Canada' }),
      listing({
        id: 'us',
        company: 'Globex',
        title: 'Software Engineer Intern',
        location: 'Austin, TX',
        applyUrl: 'https://boards.greenhouse.io/globex/jobs/456',
      }),
    ];
    const ids = (location: string | null, includeNonUs?: boolean) =>
      m.__testing
        .filterLikeSearch(raw, { query: 'software engineering', location, includeNonUs })
        .map((r) => r.id);
    expect(ids('worldwide')).toHaveLength(2);
    expect(ids('international')).toEqual(ids('worldwide'));
    expect(ids('outside US')).toEqual(ids('worldwide'));
    // What the search route sends once it recognises the word: no location, non-US included.
    expect(ids(null, true)).toEqual(ids('international'));
    expect(m.isWorldwideLocationFilter('International')).toBe(true);
  });
});

describe('employer names and apply links', () => {
  it('reads the employer from a job-site listing title', () => {
    expect(
      m.employerFromListingTitle(
        'Acme Robotics hiring Software Engineer Intern in Austin, TX | LinkedIn',
      ),
    ).toBe('Acme Robotics');
    expect(m.employerFromListingTitle('Data Analyst Intern at Globex | Wellfound')).toBe('Globex');
    expect(m.employerFromListingTitle('Software Engineer Intern | LinkedIn')).toBeNull();
    expect(m.employerFromListingTitle('Intern at large - apply now')).toBeNull();
  });

  it('does not invent an employer from announcements, questions or lists', () => {
    for (const title of [
      "We're hiring: Software Engineering Intern (Summer 2027)",
      'Now hiring: Summer Interns | Acme',
      'Who is hiring? Summer 2027 internships megathread',
      'Is Google hiring interns for Summer 2027?',
      'Top 10 companies hiring interns in 2027',
      'Intern at heart - my story | LinkedIn',
      'Our team is hiring a Data Intern | LinkedIn',
    ]) {
      expect(m.employerFromListingTitle(title), title).toBeNull();
    }
    expect(m.employerFromListingTitle('Acme Corp is hiring a Data Intern | LinkedIn')).toBe(
      'Acme Corp',
    );
    expect(m.employerFromListingTitle('eBay hiring Analytics Intern in San Jose, CA')).toBe('eBay');
  });

  it('reads the employer of an embedded Greenhouse form from its board name', () => {
    expect(
      m.inferEmployerFromUrl('https://boards.greenhouse.io/embed/job_app?for=acme&token=123'),
    ).toBe('Acme');
    expect(
      m.inferEmployerFromUrl('https://boards.greenhouse.io/embed/job_app?token=123'),
    ).toBeNull();
    expect(m.inferEmployerFromUrl('https://boards.greenhouse.io/acme/jobs/123')).toBe('Acme');
  });

  it('recognises job-site names so they are never shown as the employer', () => {
    for (const name of [
      'LinkedIn',
      'linkedin.com',
      'Indeed',
      'Built In',
      'Wellfound',
      'Greenhouse',
    ]) {
      expect(m.isJobSiteName(name), name).toBe(true);
    }
    for (const name of ['Linde', 'Acme Robotics', 'X Development', 'Monster Energy']) {
      expect(m.isJobSiteName(name), name).toBe(false);
    }
  });

  it('drops a social result with no readable employer instead of naming the site', () => {
    const map = m.__testing.mapSocialWebResult;
    expect(
      map({
        title: 'Software Engineer Intern | LinkedIn',
        link: 'https://www.linkedin.com/jobs/view/123',
        source: 'LinkedIn',
      }),
    ).toBeNull();
    expect(
      map({
        title: 'Acme Robotics hiring Software Engineer Intern in Austin, TX | LinkedIn',
        link: 'https://www.linkedin.com/jobs/view/456',
        source: 'LinkedIn',
      })?.company,
    ).toBe('Acme Robotics');
    // A company filter is the person's own statement of the employer.
    expect(
      map(
        {
          title: 'Software Engineer Intern | LinkedIn',
          link: 'https://www.linkedin.com/jobs/view/789',
          source: 'LinkedIn',
        },
        null,
        'Stripe',
      )?.company,
    ).toBe('Stripe');
  });

  it('names a web result after its employer site or board tenant, never the job site', () => {
    const employer = m.__testing.webResultEmployer;
    expect(
      employer({
        applyUrl: 'https://careers.initech.example/jobs/1',
        title: 'Data Intern',
        siteName: 'Initech',
      }),
    ).toBe('Initech');
    expect(
      employer({
        applyUrl: 'https://wellfound.com/jobs/1',
        title: 'Data Intern',
        siteName: 'Wellfound',
      }),
    ).toBeNull();
    expect(
      employer({
        applyUrl: 'https://boards.greenhouse.io/acmecorp/jobs/1',
        title: 'Data Intern',
        siteName: 'Greenhouse',
      }),
    ).toBe('Acmecorp');
    expect(
      employer({
        applyUrl: 'https://wellfound.com/jobs/1',
        title: 'Data Intern',
        siteName: 'Wellfound',
        company: 'Globex',
      }),
    ).toBe('Globex');
  });

  it('keeps the employer link when copies of a posting merge and labels aggregator-only links', () => {
    const viaAggregator = listing({
      id: 'agg',
      source: 'Google Jobs',
      applyUrl: 'https://www.jobleads.com/us/job/abc',
      postedAt: new Date().toISOString(),
    });
    const direct = listing({ id: 'direct', applyUrl: 'https://boards.greenhouse.io/acme/jobs/1' });
    const merged = m.__testing.dedupe([viaAggregator, direct]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.applyUrl).toBe('https://boards.greenhouse.io/acme/jobs/1');
    expect(merged[0]?.applyVia).toBeUndefined();

    // The fuller copy is the card, but the better link still wins.
    const fullerAggregator = listing({
      id: 'full',
      company: 'Globex',
      source: 'Google Jobs',
      applyUrl: 'https://www.jobleads.com/us/job/def',
      description: 'A detailed description of the internship and the team.',
    });
    const plainEmployerLink = listing({
      id: 'plain',
      company: 'Globex',
      source: 'JSearch',
      applyUrl: 'https://globex.example/positions/77',
      postedAt: null,
    });
    const upgraded = m.__testing.dedupe([fullerAggregator, plainEmployerLink]);
    expect(upgraded).toHaveLength(1);
    expect(upgraded[0]?.applyUrl).toBe('https://globex.example/positions/77');
    expect(upgraded[0]?.applyVia).toBeUndefined();

    const alone = m.__testing.dedupe([
      listing({
        id: 'alone',
        company: 'Initech',
        source: 'JSearch',
        applyUrl: 'https://us.bebee.com/job/xyz',
      }),
    ]);
    expect(alone[0]?.applyVia).toBe('bebee.com');
  });
});

describe('ranking adjustments for link quality and age', () => {
  const NOW = Date.parse('2026-12-15T12:00:00Z');
  const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

  it('lowers rank for aggregator-only links and for listings 60 or more days old', () => {
    const adjust = (applyVia: string | undefined, postedAt: string | null) =>
      m.rankAdjustment({ applyVia, postedAt }, NOW);
    expect(adjust(undefined, null)).toBe(0);
    expect(adjust(undefined, daysAgo(59))).toBe(0);
    expect(adjust(undefined, daysAgo(60))).toBe(-6);
    expect(adjust(undefined, daysAgo(90))).toBe(-10);
    expect(adjust(undefined, daysAgo(120))).toBe(-14);
    expect(adjust(undefined, daysAgo(170))).toBe(-14);
    expect(adjust('jobleads.com', daysAgo(10))).toBe(-8);
    expect(adjust('jobleads.com', daysAgo(120))).toBe(-22);
  });

  it('orders equal matches employer-link first, then aggregator link, then older listing', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const raw = [
        listing({
          id: 'old',
          company: 'Oldco',
          applyUrl: 'https://boards.greenhouse.io/oldco/jobs/1',
          postedAt: daysAgo(100),
        }),
        listing({
          id: 'agg',
          company: 'Aggco',
          source: 'JSearch',
          applyUrl: 'https://www.jobleads.com/us/job/1',
          postedAt: daysAgo(2),
        }),
        listing({
          id: 'undated',
          company: 'Nodate',
          applyUrl: 'https://boards.greenhouse.io/nodate/jobs/1',
          postedAt: null,
        }),
        listing({
          id: 'fresh',
          company: 'Freshco',
          applyUrl: 'https://boards.greenhouse.io/freshco/jobs/1',
          postedAt: daysAgo(2),
        }),
      ];
      const results = m.__testing.filterLikeSearch(raw, { query: 'software engineering' });
      const ids = results.map((result) => result.id);
      expect(ids).toHaveLength(4);
      expect(ids.indexOf('fresh')).toBeLessThan(ids.indexOf('old'));
      expect(ids.indexOf('undated')).toBeLessThan(ids.indexOf('old'));
      const byId = new Map(results.map((result) => [result.id, result]));
      expect(byId.get('old')?.ageFlag).toBe('older');
      expect(byId.get('fresh')?.ageFlag).toBeUndefined();
      expect(byId.get('undated')?.ageFlag).toBeUndefined();
      expect(byId.get('agg')?.applyVia).toBe('jobleads.com');
      // The percent shown on the card is not changed by the adjustments.
      expect(byId.get('old')?.matchScore).toBe(byId.get('fresh')?.matchScore);
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts an aggregator-only copy below an equal employer-link copy', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const raw = [
        listing({
          id: 'agg',
          company: 'Aggco',
          applyUrl: 'https://www.jobleads.com/us/job/1',
          postedAt: daysAgo(1),
        }),
        listing({
          id: 'emp',
          company: 'Empco',
          applyUrl: 'https://empco.example/positions/1',
          postedAt: daysAgo(30),
        }),
      ];
      const scores = m.__testing
        .filterLikeSearch(raw, { query: 'software engineering' })
        .map((result) => [result.id, result.matchScore]);
      // Only meaningful when both score the same; the newer aggregator copy used to come first.
      expect(scores[0]?.[1]).toBe(scores[1]?.[1]);
      expect(scores.map(([id]) => id)).toEqual(['emp', 'agg']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('one card per role across locations', () => {
  const amazon = (id: string, location: string, title = 'Software Engineering Intern') =>
    listing({
      id,
      company: 'Amazon',
      title,
      location,
      applyUrl: `https://amazon.jobs/en/jobs/${id}`,
    });

  it('folds the same company and title into one card that lists the other locations', () => {
    const cards = m.__testing.groupByRole([
      amazon('sea', 'Seattle, WA'),
      amazon('aus', 'Austin, TX'),
      amazon('fall', 'Seattle, WA', 'Software Engineering Intern, Fall 2027'),
      amazon('nyc', 'New York, NY'),
    ]);
    expect(cards.map((card) => card.id)).toEqual(['sea', 'fall']);
    expect(cards[0]?.otherLocationCount).toBe(2);
    expect(cards[0]?.otherLocations).toEqual([
      { id: 'aus', location: 'Austin, TX', applyUrl: 'https://amazon.jobs/en/jobs/aus' },
      { id: 'nyc', location: 'New York, NY', applyUrl: 'https://amazon.jobs/en/jobs/nyc' },
    ]);
    expect(cards[1]?.otherLocations).toBeUndefined();
    expect(cards[1]?.otherLocationCount).toBeUndefined();
  });

  it('lists at most 25 other locations and reports the full count', () => {
    const copies = Array.from({ length: 30 }, (_, index) =>
      amazon(`c${index}`, `City ${index}, TX`),
    );
    const [card] = m.__testing.groupByRole(copies);
    expect(card?.otherLocations).toHaveLength(25);
    expect(card?.otherLocationCount).toBe(29);
  });

  it('treats "Amazon" and "Amazon Inc." as the same employer but keeps different employers apart', () => {
    const cards = m.__testing.groupByRole([
      amazon('a', 'Seattle, WA'),
      { ...amazon('b', 'Austin, TX'), company: 'Amazon Inc.' },
      { ...amazon('c', 'Austin, TX'), company: 'Amazon Robotics' },
    ]);
    expect(cards.map((card) => card.id)).toEqual(['a', 'c']);
  });

  it('only lists locations that match the location filter', () => {
    const raw = [
      amazon('sea', 'Seattle, WA'),
      amazon('aus', 'Austin, TX'),
      amazon('nyc', 'New York, NY'),
    ];
    const cards = m.__testing.filterLikeSearch(raw, {
      query: 'software engineering',
      location: 'Seattle, WA',
      groupLocations: true,
    });
    expect(cards.map((card) => card.id)).toEqual(['sea']);
    expect(cards[0]?.otherLocations).toBeUndefined();
  });

  it('groups only when the caller asks for it', () => {
    const raw = [
      amazon('sea', 'Seattle, WA'),
      amazon('aus', 'Austin, TX'),
      amazon('nyc', 'New York, NY'),
    ];
    expect(m.__testing.filterLikeSearch(raw, { query: 'software engineering' })).toHaveLength(3);
    const grouped = m.__testing.filterLikeSearch(raw, {
      query: 'software engineering',
      groupLocations: true,
    });
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.otherLocationCount).toBe(2);
  });
});
