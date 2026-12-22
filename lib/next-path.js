// Guard for the `next` destination the login page and the auth callback
// take from the query string. A startsWith('/') check is not enough: URL
// parsing treats //evil.example as protocol-relative, backslash as a
// slash, and strips tab/CR/LF, so /\evil.example and /<tab>/evil.example
// also resolve off-site. Only a plain same-site path passes; anything
// else falls back. Shared by both call sites so the guards cannot drift.
// No node imports: the login page is a client component.

export function safeNextPath(value, fallback = '/dashboard') {
  if (typeof value !== 'string') return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}
