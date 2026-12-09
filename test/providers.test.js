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
