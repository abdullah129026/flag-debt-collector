import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finalizeScan } from '../lib/scan/finalize.js';

test('finalize gives each provider its own rollout for a shared key', async () => {
  const repoDir = mkdtempSync(join(tmpdir(), 'fdc-fin-'));
  writeFileSync(join(repoDir, 'app.js'), "if (ldClient.variation('shared-flag')) {}\n");
  const inserted = [];
  const store = {
    async getSettings() { return {}; },
    async getLatestDoneScan() { return null; },
    async getScanFlags() { return []; },
    async getUserStates() { return []; },
    async insertFlags(rows) {
      const out = rows.map((r, i) => ({ ...r, id: `flag-${i}` }));
      inserted.push(...out);
      return out.map(({ id, key, provider }) => ({ id, key, provider }));
    },
    async insertReferences() {},
    async insertUnresolved() {},
    async insertFlagEvent() {},
    async clearRepoFlagUserStatus() {},
    async updateScan() {},
  };
  const ref = (provider) => ({
    key: 'shared-flag', provider, kind: 'sdk', file: 'app.js', line: 1, column: 1, refKind: 'call',
  });
  const parseState = {
    references: [ref('launchdarkly'), ref('configcat')],
    sites: [],
    unresolved: [],
  };
  const providerState = {
    byKey: {
      'launchdarkly:shared-flag': { pct: 100, launched: true, stale: false, temporary: false, winningValue: true },
      'configcat:shared-flag': { pct: 0, launched: false, stale: false, temporary: undefined, winningValue: false },
    },
    tokenInvalid: false,
  };
  const scan = { id: 'scan-1', repo_id: 'repo-1', owner_id: 'u1' };
  const repo = { id: 'repo-1', host: 'github.com', full_name: 'test/repo' };
  await finalizeScan(store, scan, repo, repoDir, parseState, {}, providerState, { now: new Date('2026-12-09T00:00:00Z') });
  assert.equal(inserted.length, 2);
  const byProvider = new Map(inserted.map((f) => [f.provider, f]));
  assert.equal(byProvider.get('launchdarkly').winning_value, true);
  assert.equal(byProvider.get('configcat').winning_value, false);
});

test('finalize up-to LOC sums across files under one winning assumption', async () => {
  const span = (sl, sc, el, ec) => ({ start: { line: sl, column: sc }, end: { line: el, column: ec } });
  const content = 'if (flag) {\n  a();\n  b();\n}\nx();\n';
  // Winning false removes 3 lines in this file; winning true removes 0.
  const posSite = (file) => ({
    key: 'my-flag', provider: 'env', file, shape: 'if',
    stmt: span(1, 0, 4, 1), win: span(1, 10, 4, 1), lose: null,
  });
  // Negated guard: winning true removes 3, winning false removes 0.
  const negSite = (file) => ({ ...posSite(file), win: null, lose: span(1, 10, 4, 1) });

  async function run(sites) {
    const repoDir = mkdtempSync(join(tmpdir(), 'fdc-fin-'));
    writeFileSync(join(repoDir, 'a.js'), content);
    writeFileSync(join(repoDir, 'b.js'), content);
    const inserted = [];
    const store = {
      async getSettings() { return {}; },
      async getLatestDoneScan() { return null; },
      async getScanFlags() { return []; },
      async getUserStates() { return []; },
      async insertFlags(rows) {
        const out = rows.map((r, i) => ({ ...r, id: `flag-${i}` }));
        inserted.push(...out);
        return out.map(({ id, key, provider }) => ({ id, key, provider }));
      },
      async insertReferences() {},
      async insertUnresolved() {},
      async insertFlagEvent() {},
      async clearRepoFlagUserStatus() {},
      async updateScan() {},
    };
    const parseState = {
      references: [{ key: 'my-flag', provider: 'env', kind: 'env', file: 'a.js', line: 1, column: 1, refKind: 'env' }],
      sites,
      unresolved: [],
    };
    const scan = { id: 'scan-1', repo_id: 'repo-1', owner_id: 'u1' };
    const repo = { id: 'repo-1', host: 'github.com', full_name: 'test/repo' };
    // No provider state: winning value unknown, the up-to path.
    await finalizeScan(store, scan, repo, repoDir, parseState, {}, null, { now: new Date('2026-12-13T00:00:00Z') });
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0].loc_up_to, true);
    return inserted[0].deletable_loc;
  }

  // Same guard in two files: 3 + 3 under winning false, not just the
  // biggest file.
  assert.equal(await run([posSite('a.js'), posSite('b.js')]), 6);
  // Opposite guards: each file peaks under the opposite assumption, and
  // the winning value is global, so the total is 3, not 6.
  assert.equal(await run([posSite('a.js'), negSite('b.js')]), 3);
});
