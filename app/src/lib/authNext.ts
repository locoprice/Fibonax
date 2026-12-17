// Where sign-in and sign-up send a person afterwards. The address carries
// `?next=/some/page`, for example the pricing page's Get Pro button, which
// lands on Settings > Plan & billing once the account exists.

/** The page to land on: an address inside the app, or the home page. */
export function safeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  return raw;
}

/** `path` with `next` attached, or `path` alone when the person is going home. */
export function withNext(path: string, next: string): string {
  return next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`;
}
