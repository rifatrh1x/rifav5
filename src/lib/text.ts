/** Small shared text/URL safety helpers. */

/**
 * Make free-text safe to embed in a PostgREST `.or()` ilike filter.
 * Commas/parentheses would split the filter into extra clauses, `%`/`_`
 * act as wildcards (searching "%" matched everyone), and `*`/`\` have
 * filter meaning too. Display names with those characters still match
 * on their remaining letters.
 */
export function sanitizeSearchQuery(raw: string): string {
  return raw.trim().replace(/[,()%_*\\"]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Validate a post-login return path. Only same-app absolute paths are
 * allowed: `//evil.example` and `/\evil.example` are protocol-relative
 * URLs that would bounce a freshly signed-in user off Rifav, and
 * bouncing back to /login or /signup would loop through GuestOnly.
 */
export function safeReturnPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/'
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/'
  const path = raw.split(/[?#]/)[0]
  if (path === '/login' || path === '/signup') return '/'
  return raw
}
