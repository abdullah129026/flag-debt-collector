import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeNextPath } from '../lib/next-path.js';

// The login page and the auth callback both take a `next` destination from
// the query string. The old guard only checked startsWith('/'), so
// //evil.example (and its backslash/control-char spellings, which URL
// parsing normalizes to //) redirected a freshly signed-in user off-site.
test('safeNextPath keeps same-site paths', () => {
  assert.equal(safeNextPath('/dashboard'), '/dashboard');
  assert.equal(safeNextPath('/repos/abc?tab=flags#top'), '/repos/abc?tab=flags#top');
  assert.equal(safeNextPath('/'), '/');
});

test('safeNextPath rejects off-site destinations', () => {
  for (const bad of [
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    '/\\/evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r/evil.example',
    'https://evil.example',
    'evil.example',
    '',
    null,
    undefined,
  ]) {
    assert.equal(safeNextPath(bad), '/dashboard', JSON.stringify(bad));
  }
});

test('safeNextPath result never leaves the origin', () => {
  const origin = 'https://flag-debt-collector.vercel.app';
  for (const bad of ['//evil.example', '/\\evil.example', '/\t/evil.example']) {
    assert.equal(new URL(safeNextPath(bad), origin).origin, origin);
  }
});
