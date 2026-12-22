/** The live site, so a missing or wrong environment variable cannot lock everyone out. */
const SITE_ORIGINS = ['https://internai.dev', 'https://www.internai.dev'];

function originOf(value?: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(/^https?:\/\//.test(value) ? value : `https://${value}`).origin;
  } catch {
    return null;
  }
}

/**
 * Origins that may call the sign-in endpoints.  Only our own: never one taken
 * from the request, because whoever sends the request chooses those headers.
 */
export function trustedAuthOrigins(env: Record<string, string | undefined>): string[] {
  const origins = [
    ...SITE_ORIGINS,
    originOf(env.BETTER_AUTH_URL),
    originOf(env.NEXT_PUBLIC_APP_URL),
    // Set by Vercel: this deployment, its branch and the production domain.
    originOf(env.VERCEL_URL),
    originOf(env.VERCEL_BRANCH_URL),
    originOf(env.VERCEL_PROJECT_PRODUCTION_URL),
    ...(env.VERCEL ? [] : ['http://localhost:3000', 'http://localhost:3008']),
  ];
  return [...new Set(origins.filter((origin): origin is string => origin !== null))];
}
