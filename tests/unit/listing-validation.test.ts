import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { InternshipSearchResult } from '@/lib/search/internships';

vi.mock('server-only', () => ({}));

let canonicalPostingUrl: typeof import('@/lib/search/internships').canonicalPostingUrl;
let hasExplicitInternshipListingSignal: typeof import('@/lib/search/internships').hasExplicitInternshipListingSignal;
let extractGoogleDetailResult: typeof import('@/lib/search/internships').extractGoogleDetailResult;
let isActionablePosting: typeof import('@/lib/search/internships').isActionablePosting;
let isStaleInternshipResult: typeof import('@/lib/search/internships').isStaleInternshipResult;
let isSpecificJobUrl: typeof import('@/lib/search/internships').isSpecificJobUrl;
let inferEmployerFromUrl: typeof import('@/lib/search/internships').inferEmployerFromUrl;
let mapBrightDataJob: typeof import('@/lib/search/internships').mapBrightDataJob;
let mapJSearchJob: typeof import('@/lib/search/internships').mapJSearchJob;
let jSearchJobsFrom: typeof import('@/lib/search/internships').jSearchJobsFrom;
let mapTheirStackJob: typeof import('@/lib/search/internships').mapTheirStackJob;
let matchesCompanyResult: typeof import('@/lib/search/internships').matchesCompanyResult;
let normalizeWorkdayPostedAt: typeof import('@/lib/search/internships').normalizeWorkdayPostedAt;
let shouldUseTheirStackBoost: typeof import('@/lib/search/internships').shouldUseTheirStackBoost;
let workdayJobMatchesSearch: typeof import('@/lib/search/internships').workdayJobMatchesSearch;

beforeAll(async () => {
  ({
    canonicalPostingUrl,
    extractGoogleDetailResult,
    hasExplicitInternshipListingSignal,
    inferEmployerFromUrl,
    isActionablePosting,
    isStaleInternshipResult,
    isSpecificJobUrl,
    mapBrightDataJob,
    mapJSearchJob,
    jSearchJobsFrom,
    mapTheirStackJob,
    matchesCompanyResult,
    normalizeWorkdayPostedAt,
    shouldUseTheirStackBoost,
    workdayJobMatchesSearch,
  } = await import('@/lib/search/internships'));
});

function result(overrides: Partial<InternshipSearchResult>): InternshipSearchResult {
  return {
    id: 'test',
    title: 'Software Engineer',
    company: 'Example',
    location: 'United States',
    applyUrl: 'https://careers.example.com/jobs/12345-software-engineer',
    postedAt: null,
    source: 'Company Site',
    ...overrides,
  };
}

describe('individual listing validation', () => {
  it('does not treat search query parameters as internship evidence', () => {
    expect(
      hasExplicitInternshipListingSignal(
        result({
          title: 'Software Engineer III',
          applyUrl: 'https://careers.example.com/jobs/12345-software-engineer?q=internship',
        }),
      ),
    ).toBe(false);
  });

  it('accepts internship evidence from a title or job-detail path', () => {
    expect(
      hasExplicitInternshipListingSignal(result({ title: 'Software Engineering Intern' })),
    ).toBe(true);
    expect(
      hasExplicitInternshipListingSignal(
        result({
          applyUrl: 'https://careers.example.com/jobs/12345-software-engineering-intern',
        }),
      ),
    ).toBe(true);
  });

  it('rejects search result pages but accepts individual detail pages', () => {
    const careerUrl = 'https://www.google.com/about/careers/applications/jobs/results/';
    expect(
      isSpecificJobUrl(
        `${careerUrl}?q=internship&page=2`,
        'https://www.google.com/about/careers/applications/',
      ),
    ).toBe(false);
    expect(
      isSpecificJobUrl(
        `${careerUrl}138166347879064262-student-researcher`,
        'https://www.google.com/about/careers/applications/',
      ),
    ).toBe(true);
  });

  it('keeps real job-id query parameters when deduping career URLs', () => {
    expect(
      canonicalPostingUrl(
        'https://databricks.com/company/careers/open-positions/job?gh_jid=6883068002',
      ),
    ).toBe('databricks.com/company/careers/open-positions/job?gh_jid=6883068002');
    expect(
      canonicalPostingUrl(
        'https://databricks.com/company/careers/open-positions/job?gh_jid=7011263002',
      ),
    ).toBe('databricks.com/company/careers/open-positions/job?gh_jid=7011263002');
    expect(canonicalPostingUrl('https://careers.example.com/jobs/search?q=internship')).toBe(
      'careers.example.com/jobs/search',
    );
  });

  it('rejects a career search page even if its title mentions internships', () => {
    expect(
      isActionablePosting(
        result({
          title: 'Internship opportunities',
          applyUrl: 'https://careers.example.com/jobs/search?q=internship',
        }),
      ),
    ).toBe(false);
  });

  it('allows public LinkedIn job pages through the social web source', () => {
    expect(
      isActionablePosting(
        result({
          title: 'Product Management Intern - Summer 2027',
          company: 'Google',
          description: 'Apply for this product management internship on LinkedIn.',
          applyUrl: 'https://www.linkedin.com/jobs/view/1234567890',
          source: 'Social Web',
        }),
      ),
    ).toBe(true);
  });

  it('allows social posts only when they look like internship openings', () => {
    expect(
      isActionablePosting(
        result({
          title: 'Applications are open for our Data Analytics Intern program',
          company: 'Example',
          description: 'We are hiring a summer intern. Apply this week.',
          applyUrl: 'https://x.com/example/status/1234567890',
          source: 'Social Web',
        }),
      ),
    ).toBe(true);
    expect(
      isActionablePosting(
        result({
          title: 'Internship advice thread',
          company: 'Example',
          description: 'General tips for students looking for internships.',
          applyUrl: 'https://x.com/example/status/987654321',
          source: 'Social Web',
        }),
      ),
    ).toBe(false);
  });

  it('reads the current Google detail location instead of a related job location', () => {
    const html = `
      <meta property="og:title" content="Software Engineering Intern">
      <meta name="description" content="Build software with Google.">
      <span class="r0wTof">San Francisco, CA, USA</span>
      <div class="op1BBf">
        <span class="r0wTof">Zurich, Switzerland</span>
        <a id="apply-action-button" href="/apply">Apply</a>
      </div>
    `;
    const google = {
      name: 'Google',
      domains: ['careers.google.com'],
      careerUrl: 'https://www.google.com/about/careers/applications/',
    };
    expect(
      extractGoogleDetailResult(
        html,
        'https://www.google.com/about/careers/applications/jobs/results/123456-software-intern',
        google,
      ),
    ).toMatchObject({
      title: 'Software Engineering Intern',
      location: 'Zurich, Switzerland',
    });
  });

  it('maps TheirStack records to the employer destination and published date', () => {
    expect(
      mapTheirStackJob({
        id: 123,
        job_title: 'Software Engineering Intern',
        company: 'Example',
        long_location: 'Miami, FL, United States',
        final_url: 'https://careers.example.com/jobs/123',
        source_url: 'https://example-job-board.test/123',
        date_posted: '2026-07-01',
        min_annual_salary_usd: null,
        max_annual_salary_usd: null,
        remote: false,
      }),
    ).toMatchObject({
      title: 'Software Engineering Intern',
      location: 'Miami, FL, United States',
      applyUrl: 'https://careers.example.com/jobs/123',
      postedAt: '2026-07-01T00:00:00.000Z',
      source: 'TheirStack',
    });
  });

  it('maps JSearch records to usable internship results', () => {
    expect(
      mapJSearchJob({
        job_id: 'jsearch-123',
        job_title: 'Product Management Intern',
        employer_name: 'Example',
        job_publisher: 'Example Careers',
        job_apply_link: 'https://www.indeed.com/viewjob?jk=123',
        apply_options: [
          {
            publisher: 'Indeed',
            apply_link: 'https://www.indeed.com/viewjob?jk=123',
            is_direct: false,
          },
          {
            publisher: 'Example Careers',
            apply_link: 'https://careers.example.com/jobs/product-management-intern',
            is_direct: true,
          },
        ],
        job_description: 'Join our summer internship program.',
        job_posted_at_datetime_utc: '2026-07-10T00:00:00.000Z',
        job_location: 'New York, NY',
        job_country: 'US',
        job_min_salary: 22,
        job_max_salary: 35,
        work_arrangement: 'hybrid',
      }),
    ).toMatchObject({
      title: 'Product Management Intern',
      company: 'Example',
      location: 'New York, NY',
      applyUrl: 'https://careers.example.com/jobs/product-management-intern',
      postedAt: '2026-07-10T00:00:00.000Z',
      modality: 'hybrid',
      source: 'JSearch',
    });
  });

  it('maps Bright Data jobs with parsed salary and posted date', () => {
    expect(
      mapBrightDataJob({
        job_id: 'bright-123',
        title: 'Software Engineering Intern',
        company_name: 'Example',
        location: 'Seattle, WA',
        apply_options: [
          {
            publisher: 'Example Careers',
            apply_link: 'https://careers.example.com/jobs/swe-intern',
          },
        ],
        description: 'Build software as part of a student internship program.',
        detected_extensions: {
          posted_at: '2 days ago',
          salary: '$25 - $40 an hour',
        },
      }),
    ).toMatchObject({
      title: 'Software Engineering Intern',
      company: 'Example',
      location: 'Seattle, WA',
      applyUrl: 'https://careers.example.com/jobs/swe-intern',
      salaryMin: 25,
      salaryMax: 40,
      source: 'Bright Data',
    });
  });

  it('matches company searches by configured aliases and career domains', () => {
    expect(
      matchesCompanyResult(
        result({
          company: 'Dell',
          title: 'Software Engineering Intern',
          applyUrl: 'https://jobs.dell.com/en/job/software-engineering-intern',
        }),
        'Dell Technologies',
      ),
    ).toBe(true);
    expect(
      matchesCompanyResult(
        result({
          company: 'Facebook',
          title: 'Product Intern',
          applyUrl: 'https://www.metacareers.com/jobs/123-product-intern',
        }),
        'Meta',
      ),
    ).toBe(true);
    expect(
      matchesCompanyResult(
        result({
          company: 'Unknown',
          title: 'Finance Intern',
          applyUrl: 'https://jobs.hp.com/us/en/job/finance-intern',
        }),
        'HP Inc.',
      ),
    ).toBe(true);
    expect(
      matchesCompanyResult(
        result({
          company: 'Other Company',
          title: 'Finance Intern',
          applyUrl: 'https://careers.other.example/jobs/finance-intern',
        }),
        'HP Inc.',
      ),
    ).toBe(false);
  });

  it('uses TheirStack as a focused boost instead of a broad default source', () => {
    expect(shouldUseTheirStackBoost('internship', null, 0)).toBe(false);
    expect(shouldUseTheirStackBoost('summer 2027', null, 0)).toBe(false);
    expect(shouldUseTheirStackBoost('data analytics', null, 0)).toBe(true);
    expect(shouldUseTheirStackBoost('internship', 'Google', 25)).toBe(true);
    expect(shouldUseTheirStackBoost('product management', null, 4)).toBe(true);
    expect(shouldUseTheirStackBoost('product management', null, 20)).toBe(false);
  });

  it('rejects Workday internships that do not match a product-management search', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'DGX Cloud Kubernetes Runtime Intern - Fall 2026',
          externalPath: '/job/US-CA-Santa-Clara/DGX-Cloud-Kubernetes-Runtime-Intern_JR2009619',
        },
        {
          jobDescription:
            'Join the software engineering team building Kubernetes runtime infrastructure.',
        },
      ),
    ).toBe(false);
  });

  it('keeps genuine Workday product-management internships', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'Product Management Intern - Summer 2027',
          externalPath: '/job/New-York-NY/Product-Management-Intern_R1234',
        },
        {
          jobDescription:
            'Support product strategy, customer research, and roadmap prioritization.',
        },
      ),
    ).toBe(true);
  });

  it('keeps concise product intern titles even without detailed PM keywords', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'Product Intern - Summer 2027',
          externalPath: '/job/New-York-NY/Product-Intern_R4321',
        },
        {
          jobDescription: 'Join a summer internship program with a product team.',
        },
      ),
    ).toBe(true);
  });

  it('keeps product analyst internships as product-management adjacent', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'Product Analyst Intern',
          externalPath: '/job/Seattle-WA/Product-Analyst-Intern_R7654',
        },
        {
          jobDescription: 'Analyze customer needs and help improve product decisions.',
        },
      ),
    ).toBe(true);
  });

  it('keeps genuine data analytics internships', () => {
    expect(
      workdayJobMatchesSearch(
        'data analytics',
        {
          title: 'Data and Analytics Intern - Summer 2027',
          externalPath: '/job/New-York-NY/Data-and-Analytics-Intern_R2468',
        },
        {
          jobDescription:
            'Build dashboards, SQL reporting, and business intelligence analyses for product teams.',
        },
      ),
    ).toBe(true);
  });

  it('does not treat every data mention as a data analytics role', () => {
    expect(
      workdayJobMatchesSearch(
        'data analytics',
        {
          title: 'Software Engineering Intern',
          externalPath: '/job/Seattle-WA/Software-Engineering-Intern_R2222',
        },
        {
          jobDescription:
            'Build backend systems that process data for internal engineering platforms.',
        },
      ),
    ).toBe(false);
  });

  it('keeps season-only searches broad instead of forcing a fake role match', () => {
    expect(
      workdayJobMatchesSearch(
        'summer 2027',
        {
          title: 'Finance Intern - Summer 2027',
          externalPath: '/job/New-York-NY/Finance-Intern-Summer-2027_R1234',
        },
        {
          jobDescription: 'Join a summer internship program for finance students.',
        },
      ),
    ).toBe(true);
  });

  it('handles common product-management typos', () => {
    expect(
      workdayJobMatchesSearch(
        'product managemt',
        {
          title: 'Product Management Intern - Summer 2027',
          externalPath: '/job/New-York-NY/Product-Management-Intern_R1234',
        },
        {
          jobDescription:
            'Support product strategy, customer research, and roadmap prioritization.',
        },
      ),
    ).toBe(true);
  });

  it('still rejects non-product internships with generic PM context words', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'Software Engineering Intern',
          externalPath: '/job/Seattle-WA/Software-Engineering-Intern_R2222',
        },
        {
          jobDescription:
            'Work with stakeholders on requirements and prioritization for engineering systems.',
        },
      ),
    ).toBe(false);
  });

  it('does not confuse Workday product-design roles with product management', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'Product Designer Intern',
          externalPath: '/job/San-Jose/Product-Designer-Intern_R5678',
        },
        {
          jobDescription: 'Design product experiences with the UX team.',
        },
      ),
    ).toBe(false);
  });

  it('does not confuse Workday product-marketing roles with product management', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'Product Marketing Intern',
          externalPath: '/job/Wilmington/Product-Marketing-Intern_R9999',
        },
        {
          jobDescription: 'Support brand campaigns, product messaging, and retail marketing.',
        },
      ),
    ).toBe(false);
  });

  it('keeps product internships with product-management context', () => {
    expect(
      workdayJobMatchesSearch(
        'product management',
        {
          title: 'Product Development Intern',
          externalPath: '/job/New-York/Product-Development-Intern_R2468',
        },
        {
          jobDescription:
            'Partner with stakeholders on product roadmap, customer research, requirements, and prioritization.',
        },
      ),
    ).toBe(true);
  });

  it('uses Workday postedOn instead of internship startDate for displayed posting age', () => {
    expect(normalizeWorkdayPostedAt({ postedOn: 'Posted 30+ Days Ago' })).not.toBeNull();
  });

  it('filters obviously stale internship cycles', () => {
    expect(
      isStaleInternshipResult(
        result({
          title: 'Product Management Intern - Summer 2025',
          applyUrl: 'https://example.com/jobs/product-management-intern-summer-2025',
        }),
        Date.UTC(2026, 6, 9, 12, 0, 0),
      ),
    ).toBe(true);
    expect(
      isStaleInternshipResult(
        result({
          title: 'Product Management Intern - Summer 2027',
          applyUrl: 'https://example.com/jobs/product-management-intern-summer-2027',
        }),
        Date.UTC(2026, 6, 9, 12, 0, 0),
      ),
    ).toBe(false);
  });

  it('identifies the employer behind Workday URLs', () => {
    expect(
      inferEmployerFromUrl(
        'https://capitalone.wd12.myworkdayjobs.com/en-US/Capital_One/job/Product-Intern_R123',
      ),
    ).toBe('Capital One');
    expect(
      inferEmployerFromUrl(
        'https://travelers.wd5.myworkdayjobs.com/en-US/External/job/Product-Intern_R456',
      ),
    ).toBe('Travelers');
    expect(
      inferEmployerFromUrl(
        'https://jobs.ashbyhq.com/sweatpals/be2f5fa7-2542-40e6-873f-778322bb0522',
      ),
    ).toBe('Sweatpals');
  });
});

describe('JSearch response shapes', () => {
  it('reads jobs from the search-v2 object and the original array', () => {
    const job = { job_id: 'a', job_title: 'Data Analyst Intern' };
    expect(jSearchJobsFrom([job])).toEqual([job]);
    expect(jSearchJobsFrom({ cursor: 'x', jobs: [job] })).toEqual([job]);
    expect(jSearchJobsFrom({ cursor: null, postings: [job] })).toEqual([job]);
    expect(jSearchJobsFrom({ cursor: null })).toBeNull();
    expect(jSearchJobsFrom(undefined)).toBeNull();
  });
});
