// Shared ownership checks for the dashboard API. Every route that touches a
// flag, scan, or repo goes through one of these: the signed-in owner, or the
// claim-cookie holder for a scan. Nothing here trusts the client.

import { sha256, isUuid } from './validate.js';

// The scan's owner: session user, or the claim token for this scan.
export function scanIsOwner(scan, ownerId, claims) {
  if (ownerId && scan.owner_id === ownerId) return true;
  const token = claims && claims[scan.id];
  return Boolean(token && scan.claim_hash === sha256(token));
}

export async function getScanWithRepo(sb, scanId) {
  const { data: scan, error } = await sb
    .from('scans')
    // visibility is selected: the flags and CSV routes check it to decide
    // whether a public scan may be read. Without it the field is
    // undefined, undefined !== 'public', and every public scan 404s.
    .select('id, repo_id, owner_id, status, progress, caps, error, claim_hash, created_at, finished_at, visibility')
    .eq('id', scanId)
    .maybeSingle();
  if (error) throw error;
  if (!scan) return { scan: null, repo: null };
  const { data: repo } = await sb.from('repos').select('id, owner_id, host, full_name').eq('id', scan.repo_id).maybeSingle();
  return { scan, repo };
}

// Headline counts for a finished scan's flag rows. The headline total
// counts definite and likely flags with a known winning value only;
// ignored and removed flags are excluded, "up to N" never adds in.
export function headlineCounts(rows) {
  const list = rows || [];
  return {
    flags: list.length,
    deletable: list.filter((f) => f.status === 'deletable').length,
    deletable_loc: list
      .filter((f) => !f.loc_up_to && (f.confidence === 'definite' || f.confidence === 'likely') && f.status !== 'ignored' && f.status !== 'removed')
      .reduce((sum, f) => sum + (f.deletable_loc || 0), 0),
    up_to_loc: list
      .filter((f) => f.loc_up_to)
      .reduce((sum, f) => sum + (f.deletable_loc || 0), 0),
  };
}

// Latest done scan for a repo, or null.
export async function latestDoneScan(sb, repoId) {
  const { data, error } = await sb
    .from('scans')
    .select('id, status, finished_at, created_at')
    .eq('repo_id', repoId)
    .eq('status', 'done')
    .order('finished_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Latest scan of any status for a repo (for the rescan banner).
export async function latestScan(sb, repoId) {
  const { data, error } = await sb
    .from('scans')
    .select('id, status, created_at, finished_at, error')
    .eq('repo_id', repoId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Flag row plus its repo and repo_flag user state. Returns nulls when missing.
export async function getFlagContext(sb, flagId) {
  const { data: flag, error } = await sb.from('flags').select('*').eq('id', flagId).maybeSingle();
  if (error) throw error;
  if (!flag) return { flag: null, repo: null, userState: null, scan: null };
  const { data: repo } = await sb.from('repos').select('id, owner_id, host, full_name').eq('id', flag.repo_id).maybeSingle();
  const { data: userState } = await sb
    .from('repo_flags')
    .select('*')
    .eq('repo_id', flag.repo_id)
    .eq('key', flag.key)
    .eq('provider', flag.provider)
    .maybeSingle();
  const { data: scan } = await sb.from('scans').select('id, status, created_at, finished_at').eq('id', flag.scan_id).maybeSingle();
  return { flag, repo, userState, scan };
}

// The signed-in user owns this repo, or the claim covers its latest scan.
export function repoIsOwner(repo, ownerId) {
  return Boolean(ownerId && repo && repo.owner_id === ownerId);
}


// Attach anonymous scans named by the claim cookie to a signed-in account,
// repos following their scans. A repo only attaches when its scan's
// filtered update actually matched (id + claim hash + still unowned):
// attaching every repo named in the cookie would hand any signed-in user
// the repo behind a public report link, token or not. Malformed cookie
// entries are skipped, never thrown on: the cookie is client-held JSON.
// Returns {attached, errors: [{scan_id, error}]}.
export async function attachClaims(sb, userId, claims) {
  const repoIds = new Set();
  const errors = [];
  let attached = 0;
  for (const [scanId, token] of Object.entries(claims || {})) {
    if (!isUuid(scanId) || typeof token !== 'string' || !token) continue;
    const { data, error } = await sb
      .from('scans')
      .update({ owner_id: userId })
      .eq('id', scanId)
      .eq('claim_hash', sha256(token))
      .is('owner_id', null)
      .select('repo_id');
    if (error) {
      errors.push({ scan_id: scanId, error });
      continue;
    }
    if (data && data.length > 0) {
      attached += 1;
      if (data[0].repo_id) repoIds.add(data[0].repo_id);
    }
  }
  if (repoIds.size > 0) {
    const { error } = await sb
      .from('repos')
      .update({ owner_id: userId })
      .in('id', [...repoIds])
      .is('owner_id', null);
    if (error) errors.push({ scan_id: null, error });
  }
  return { attached, errors };
}
