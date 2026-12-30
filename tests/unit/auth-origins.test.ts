// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { trustedAuthOrigins } from '@/lib/auth-origins';

describe('trusted sign-in origins', () => {
  it('always includes the live site, even when the environment is not set up', () => {
    expect(trustedAuthOrigins({ VERCEL: '1' })).toEqual([
      'https://internai.dev',
      'https://www.internai.dev',
    ]);
  });

  it('adds the configured site and the Vercel addresses, but not localhost', () => {
    const origins = trustedAuthOrigins({
      VERCEL: '1',
      BETTER_AUTH_URL: 'https://internai.dev/',
      VERCEL_URL: 'internai-abc.vercel.app',
      VERCEL_BRANCH_URL: 'internai-git-main.vercel.app',
      VERCEL_PROJECT_PRODUCTION_URL: 'internai.dev',
    });
    expect(origins).toEqual([
      'https://internai.dev',
      'https://www.internai.dev',
      'https://internai-abc.vercel.app',
      'https://internai-git-main.vercel.app',
    ]);
  });

  it('allows localhost for development only', () => {
    expect(trustedAuthOrigins({})).toContain('http://localhost:3000');
  });
});
