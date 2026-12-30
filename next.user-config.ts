// @template:user-owned — your Next.js customizations, merged into next.config.ts by the
// framework. Edit freely (no slot markers). next.config.ts stays framework-owned: don't
// put security headers / CSP / a full `images` block here.
import type { NextConfig } from 'next';

type RemotePatterns = NonNullable<NonNullable<NextConfig['images']>['remotePatterns']>;

/** Remote hosts you load <Image> from. e.g. { protocol: 'https', hostname: 'images.unsplash.com' } */
export const userRemotePatterns: RemotePatterns = [];

/**
 * True only in a GitHub Actions job whose own Typecheck step has already passed (ci.yml sets
 * TYPECHECK_PASSED from that step). Everywhere else, Vercel included, `next build` is the check
 * that stops a type error from shipping, so it must keep running it.
 */
const typecheckedInThisJob =
  process.env.GITHUB_ACTIONS === 'true' &&
  process.env.TYPECHECK_PASSED === '1' &&
  !process.env.VERCEL;

/** Package-level Next options (transpilePackages, experimental.optimizePackageImports, …). */
export const userNextConfig: NextConfig = {
  typescript: { ignoreBuildErrors: typecheckedInThisJob },
};
