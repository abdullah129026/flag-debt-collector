import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchRollout } from '../lib/providers/index.js';

test('fetchRollout keeps the same key separate per provider', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('flag-statuses')) {
      return {
        ok: true,
        json: async () => ({
          items: [{ name: 'launched', _links: { parent: { href: '/api/v2/flags/proj/shared-flag' } } }],
        }),
      };
    }
    if (url.includes('/flags/')) {
      return { ok: true, json: async () => ({ temporary: false }) };
    }
    if (url.includes('cdn.configcat.com')) {
      return { ok: true, json: async () => ({ flags: { 'shared-flag': { v: false, p: [] } } }) };
    }
    throw new Error('unexpected url: ' + url);
  };
  const { byKey, tokenInvalid } = await fetchRollout({
    flags: [
      { key: 'shared-flag', provider: 'launchdarkly' },
      { key: 'shared-flag', provider: 'configcat' },
    ],
    settings: { ld_project_key: 'proj' },
    tokenGetter: async (p) => (p === 'launchdarkly' ? 'ld-token' : 'cc-sdk-key'),
    fetchImpl,
  });
  assert.equal(tokenInvalid, false);
  // LaunchDarkly says launched (winning value true); ConfigCat says the
  // flag serves false. Before the fix the ConfigCat entry overwrote the
  // LaunchDarkly one under the bare key.
  assert.equal(byKey['launchdarkly:shared-flag'].winningValue, true);
  assert.equal(byKey['launchdarkly:shared-flag'].pct, 100);
  assert.equal(byKey['configcat:shared-flag'].winningValue, false);
  assert.equal(byKey['configcat:shared-flag'].pct, 0);
  assert.equal(byKey['shared-flag'], undefined);
});

test('fetchRollout gives up on a hanging provider instead of hanging the tick', async () => {
  // Both provider calls hang until aborted. The tick's provider step only
  // saves state after fetchRollout returns, so an unbounded fetch wedges
  // the scan in 'provider': the function dies, the scan is re-claimed a
  // minute later, and it hangs again. Rollout must come back unknown.
  const hanging = async (_url, { signal } = {}) => {
    if (!signal) await new Promise(() => {}); // no timeout wired: hangs for good
    await new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  };
  const { byKey, tokenInvalid } = await fetchRollout({
    flags: [
      { key: 'a', provider: 'launchdarkly' },
      { key: 'b', provider: 'configcat' },
    ],
    settings: { ld_project_key: 'proj' },
    tokenGetter: async () => 'token',
    fetchImpl: hanging,
    timeoutMs: 50,
  });
  assert.deepEqual(byKey, {});
  assert.equal(tokenInvalid, false);
});

test('fetchRollout stops LaunchDarkly detail calls at the tick deadline', async () => {
  // One detail call per flag, sequential: a repo with many launched flags
  // can spend the whole tick budget here and lose all of it, since state
  // is only saved when fetchRollout returns. Past the deadline the status
  // data already fetched is kept and the rest reads unknown.
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.includes('flag-statuses')) {
      return {
        ok: true,
        json: async () => ({
          items: [
            { name: 'launched', _links: { parent: { href: '/api/v2/flags/proj/one' } } },
            { name: 'launched', _links: { parent: { href: '/api/v2/flags/proj/two' } } },
          ],
        }),
      };
    }
    return { ok: true, json: async () => ({ temporary: false }) };
  };
  const { byKey } = await fetchRollout({
    flags: [
      { key: 'one', provider: 'launchdarkly' },
      { key: 'two', provider: 'launchdarkly' },
    ],
    settings: { ld_project_key: 'proj' },
    tokenGetter: async () => 'token',
    fetchImpl,
    deadlineMs: Date.now() - 1,
  });
  assert.equal(byKey['launchdarkly:one'].launched, true);
  assert.equal(byKey['launchdarkly:one'].temporary, undefined);
  assert.equal(seen.filter((u) => u.includes('/flags/')).length, 0);
});
