/** Safe to use in the browser: no server imports. */

const POSTING_ID_QUERY_PARAMS = new Set([
  'gh_jid',
  'jid',
  'job',
  'jobid',
  'job_id',
  'position',
  'posting',
  'req',
  'reqid',
  'requisition',
  'requisitionid',
]);

export function postingIdentifierQuery(url: URL): string | null {
  for (const [key, value] of url.searchParams.entries()) {
    const normalizedKey = key.toLowerCase();
    const normalizedValue = value.trim().toLowerCase();
    if (POSTING_ID_QUERY_PARAMS.has(normalizedKey) && normalizedValue) {
      return `${normalizedKey}=${encodeURIComponent(normalizedValue)}`;
    }
  }
  return null;
}

/** One key per posting, whatever tracking parameters or language prefix the link carries. */
export function canonicalPostingUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const isWorkday = /(?:^|\.)myworkdayjobs\.com$/i.test(url.hostname);
    const normalizedPath = isWorkday
      ? url.pathname.replace(/^\/[a-z]{2}-[a-z]{2}\//i, '/')
      : url.pathname;
    const pathname = normalizedPath.replace(/\/+$/, '') || '/';
    const postingIdentifier = postingIdentifierQuery(url);
    return `${url.hostname.replace(/^www\./, '').toLowerCase()}${pathname.toLowerCase()}${
      postingIdentifier ? `?${postingIdentifier}` : ''
    }`;
  } catch {
    return null;
  }
}
