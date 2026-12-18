// PostgREST caps every response at 1000 rows (Supabase db-max-rows), so a
// plain select over a scan with more than 1000 flags silently returns a
// subset: counts, exports, and carryover all read partial data with no
// error. Every unbounded read goes through here instead. Callers must
// order by something stable with a unique tiebreak (usually id), or rows
// can repeat or vanish between pages. Results keep the supabase-js
// { data, error } shape so call sites handle errors as before.

const PAGE_SIZE = 1000;
const CHUNK_SIZE = 500;

// build() returns a fresh query builder each call; it is ranged here.
export async function selectAll(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build().range(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return { data: rows, error: null };
  }
}

// An .in() list needs both treatments: chunked so the request URL stays
// sane, and paged because one chunk can still match over 1000 rows
// (500 flags with several references each). build(chunk) returns the
// query for that chunk of ids. Chunk order is preserved, global order
// is not; callers that need one re-sort.
export async function selectInChunks(values, build) {
  const rows = [];
  for (let i = 0; i < values.length; i += CHUNK_SIZE) {
    const chunk = values.slice(i, i + CHUNK_SIZE);
    const { data, error } = await selectAll(() => build(chunk));
    if (error) return { data: null, error };
    rows.push(...data);
  }
  return { data: rows, error: null };
}

// Bulk inserts in chunks, so one huge request cannot fail whole and a
// capped returned representation cannot drop rows the caller maps back
// (finalize attaches references by inserted flag id). insert(chunk)
// returns { data, error }; returned rows are concatenated.
export async function insertInChunks(rows, insert) {
  const inserted = [];
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const { data, error } = await insert(rows.slice(i, i + CHUNK_SIZE));
    if (error) return { data: null, error };
    inserted.push(...(data || []));
  }
  return { data: inserted, error: null };
}
