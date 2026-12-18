import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectAll, selectInChunks, insertInChunks } from '../lib/paged.js';

// PostgREST caps every response at 1000 rows (Supabase db-max-rows). A
// plain select over a scan with more than 1000 flags silently returns
// only the first 1000: headline counts, CSV exports, previous-scan
// carryover, and user-state (ignored / marked-removed) all read a
// subset and nobody sees an error. These stubs enforce the same cap.

const CAP = 1000;

// A query builder over `rows` that behaves like PostgREST: no range
// means at most CAP rows, a range means that window (also capped).
function cappedQuery(rows) {
  return {
    range(from, to) {
      const end = Math.min(to + 1, from + CAP);
      return Promise.resolve({ data: rows.slice(from, end), error: null });
    },
    then(resolve) {
      resolve({ data: rows.slice(0, CAP), error: null });
    },
  };
}

test('selectAll pages past the 1000-row cap', async () => {
  const rows = Array.from({ length: 2500 }, (_, i) => ({ id: i }));
  const plain = await cappedQuery(rows);
  assert.equal(plain.data.length, CAP); // the bug: silent truncation
  const { data, error } = await selectAll(() => cappedQuery(rows));
  assert.equal(error, null);
  assert.equal(data.length, 2500);
  assert.deepEqual(data.map((r) => r.id), rows.map((r) => r.id));
});

test('selectAll handles an exact multiple of the page size', async () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({ id: i }));
  const { data, error } = await selectAll(() => cappedQuery(rows));
  assert.equal(error, null);
  assert.equal(data.length, 2000);
});

test('selectAll surfaces a later page error instead of partial rows', async () => {
  const rows = Array.from({ length: 1500 }, (_, i) => ({ id: i }));
  let calls = 0;
  const build = () => ({
    range(from, to) {
      calls += 1;
      if (calls === 2) return Promise.resolve({ data: null, error: { message: 'boom' } });
      return cappedQuery(rows).range(from, to);
    },
  });
  const { data, error } = await selectAll(build);
  assert.equal(data, null);
  assert.equal(error.message, 'boom');
});

test('selectInChunks chunks the id list and pages each chunk', async () => {
  // 1200 flags with 2 references each: one .in() over all ids returns
  // 1000 of 2400 rows, and even a 500-id chunk holds 1000 rows, so
  // chunking alone is not enough; each chunk must page too.
  const refs = [];
  for (let flag = 0; flag < 1200; flag += 1) {
    refs.push({ flag_id: flag, line: 1 }, { flag_id: flag, line: 2 });
  }
  const chunkSizes = [];
  const build = (ids) => {
    chunkSizes.push(ids.length);
    return cappedQuery(refs.filter((r) => ids.includes(r.flag_id)));
  };
  const ids = Array.from({ length: 1200 }, (_, i) => i);
  const { data, error } = await selectInChunks(ids, build);
  assert.equal(error, null);
  assert.equal(data.length, 2400);
  assert.ok(chunkSizes.every((n) => n <= 500));
});

test('insertInChunks splits bulk inserts and keeps every returned row', async () => {
  // finalize maps inserted flag ids back to flags to attach references;
  // a single insert of 1200 flags whose returned representation is
  // capped would drop references for every flag past the cap.
  const rows = Array.from({ length: 1200 }, (_, i) => ({ key: `flag-${i}` }));
  const sizes = [];
  const { data, error } = await insertInChunks(rows, async (chunk) => {
    sizes.push(chunk.length);
    return { data: chunk.map((r) => ({ id: r.key })), error: null };
  });
  assert.equal(error, null);
  assert.deepEqual(sizes, [500, 500, 200]);
  assert.equal(data.length, 1200);
  assert.equal(data[1199].id, 'flag-1199');
});

test('insertInChunks stops at the first error', async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({ key: i }));
  let calls = 0;
  const { data, error } = await insertInChunks(rows, async () => {
    calls += 1;
    if (calls === 2) return { data: null, error: { message: 'boom' } };
    return { data: [], error: null };
  });
  assert.equal(data, null);
  assert.equal(error.message, 'boom');
  assert.equal(calls, 2);
});
