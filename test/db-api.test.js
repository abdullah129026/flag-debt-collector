import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getScanWithRepo, scanIsOwner, attachClaims } from '../lib/db-api.js';
import { sha256 } from '../lib/validate.js';

// getScanWithRepo must select visibility: the flags and CSV routes check
// scan.visibility to decide whether a public scan may be read. When the
// column was missing from the select, the field came back undefined,
// undefined !== 'public', and every public scan 404d (the first live demo
// scan proved it: /api/scans/[id] worked, /api/scans/[id]/flags 404d).
test('getScanWithRepo selects visibility so public scans stay readable', async () => {
  let selected = '';
  const row = {
    id: 'scan-1', repo_id: 'repo-1', owner_id: null, status: 'done',
    progress: {}, caps: {}, error: null, claim_hash: 'x',
    created_at: '2026-11-24T00:00:00Z', finished_at: '2026-11-24T00:01:00Z',
    visibility: 'public',
  };
  const sb = {
    from(table) {
      return {
        select(cols) {
          if (table === 'scans') selected = cols;
          return this;
        },
        eq() { return this; },
        async maybeSingle() {
          if (table === 'scans') return { data: row, error: null };
          return { data: { id: 'repo-1', owner_id: null, host: 'github.com', full_name: 'acme/shop' }, error: null };
        },
      };
    },
  };
  const { scan } = await getScanWithRepo(sb, 'scan-1');
  assert.ok(selected.split(',').map((s) => s.trim()).includes('visibility'));
  assert.equal(scan.visibility, 'public');
  assert.equal(scanIsOwner(scan, null, {}), false);
});


// Fake service client for attachClaims: a scans update only matches when
// id + claim_hash + null owner all line up, like the real filtered update.
function fakeAttachSb(scanRows) {
  const updates = [];
  return {
    updates,
    from(table) {
      const filters = {};
      let values = null;
      const builder = {
        select() { return builder; },
        update(vals) { values = vals; updates.push({ table, values: vals, filters }); return builder; },
        eq(k, v) { filters[k] = v; return builder; },
        is(k, v) { filters[k] = v; return builder; },
        in(k, v) { filters[k] = v; return builder; },
        then(resolve) {
          if (table === 'scans') {
            const row = scanRows.find((r) => r.id === filters.id && r.claim_hash === filters.claim_hash && r.owner_id === null);
            if (row) {
              row.owner_id = values.owner_id;
              return resolve({ data: [{ repo_id: row.repo_id }], error: null });
            }
            return resolve({ data: [], error: null });
          }
          return resolve({ data: null, error: null });
        },
      };
      return builder;
    },
  };
}

const SCAN_ID = '11111111-1111-4111-8111-111111111111';

test('attachClaims does not hand over the repo for a wrong claim token', async () => {
  // The callback used to attach repos for every scan id in the cookie,
  // hash unchecked: anyone who saw a public report link could put its
  // scan id in their own claim cookie, sign in, and take the repo (then
  // rescan, flag actions, and delete all pass on repo ownership).
  const sb = fakeAttachSb([{ id: SCAN_ID, repo_id: 'repo-1', owner_id: null, claim_hash: sha256('real-token') }]);
  const { attached } = await attachClaims(sb, 'attacker', { [SCAN_ID]: 'anything' });
  assert.equal(attached, 0);
  assert.equal(sb.updates.filter((u) => u.table === 'repos').length, 0);
});

test('attachClaims attaches scan and repo for the real claim token', async () => {
  const rows = [{ id: SCAN_ID, repo_id: 'repo-1', owner_id: null, claim_hash: sha256('real-token') }];
  const sb = fakeAttachSb(rows);
  const { attached } = await attachClaims(sb, 'owner-1', { [SCAN_ID]: 'real-token' });
  assert.equal(attached, 1);
  assert.equal(rows[0].owner_id, 'owner-1');
  const repoUpdate = sb.updates.find((u) => u.table === 'repos');
  assert.deepEqual(repoUpdate.filters.id, ['repo-1']);
  assert.equal(repoUpdate.values.owner_id, 'owner-1');
});

test('attachClaims skips malformed cookie entries instead of throwing', async () => {
  const sb = fakeAttachSb([]);
  const { attached } = await attachClaims(sb, 'owner-1', {
    'not-a-uuid': 'x',
    [SCAN_ID]: 123,
    '22222222-2222-4222-8222-222222222222': { nested: true },
  });
  assert.equal(attached, 0);
  assert.equal(sb.updates.length, 0);
});
