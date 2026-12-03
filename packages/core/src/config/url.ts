export type HttpUrlIssue = 'not-absolute-http-url' | 'credentials-not-allowed';

export type ExactOriginIssue = 'wildcard' | 'not-exact-origin';

function parseHttpUrl(value: string): URL | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }

  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.host.length === 0) {
    return undefined;
  }

  return parsed;
}

/** Returns why a value is not an absolute http(s) URL, or undefined when valid. */
export function httpUrlIssue(value: string): HttpUrlIssue | undefined {
  const parsed = parseHttpUrl(value);
  if (parsed === undefined) return 'not-absolute-http-url';
  if (parsed.username !== '' || parsed.password !== '') return 'credentials-not-allowed';
  return undefined;
}

/** Returns why a value is not an exact http(s) origin, or undefined when valid. */
export function exactOriginIssue(value: string): ExactOriginIssue | undefined {
  if (value === '*') return 'wildcard';

  const parsed = parseHttpUrl(value);
  if (parsed === undefined) return 'not-exact-origin';

  const isExactOrigin =
    parsed.pathname === '/' &&
    parsed.search === '' &&
    parsed.hash === '' &&
    parsed.username === '' &&
    parsed.password === '';

  return isExactOrigin ? undefined : 'not-exact-origin';
}

export const HTTP_URL_ISSUE_MESSAGES: Readonly<Record<HttpUrlIssue, string>> = {
  'not-absolute-http-url': 'App URL must be an absolute http:// or https:// URL.',
  'credentials-not-allowed': 'App URL must not include embedded credentials.',
};

export const EXACT_ORIGIN_ISSUE_MESSAGES: Readonly<Record<ExactOriginIssue, string>> = {
  wildcard: 'CORS origins must be exact; wildcard origins are not supported.',
  'not-exact-origin':
    'CORS origins must be exact http(s) origins without path, query, hash, or credentials.',
};
