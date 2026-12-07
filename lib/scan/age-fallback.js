// Host-API age (PLAN risk 4). The runtime has no git binary, so age comes
// from the host API: the oldest commit touching each distinct file with a
// reference, one commits-list call per file, capped at 100 files. Ages from
// this path are labeled "approx", rename detection is unavailable, and
// flags are capped at possible confidence. GitHub and GitLab both have a
// commits-per-file call; the GitLab version is below.

export const MAX_FALLBACK_FILES = 100;

// AbortSignal.timeout does not hold the event loop on Node 20: when the
// fetch hangs, nothing is pending and the runner (or a tick) moves on
// before the timeout fires. A ref'd setTimeout does hold it.
function fetchWithTimeout(fetchImpl, url, opts, ms = 3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetchImpl(url, { ...opts, signal: controller.signal }).finally(() => clearTimeout(timer));
}

// Returns {createdAt, lastChangedAt, approx: true} per file, or null per
// file when the API cannot answer. Each call is capped at 3s and the loop
// stops at opts.deadlineMs (files not reached are simply absent, which the
// tick treats as unknown age), so a slow host API yields partial ages
// instead of killing the tick.
export async function approxAgeForFiles(owner, repo, files, fetchImpl = fetch, token, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const out = {};
  for (const file of files.slice(0, MAX_FALLBACK_FILES)) {
    if (opts.deadlineMs && Date.now() > opts.deadlineMs) break;
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `https://api.github.com/repos/${owner}/${repo}/commits?path=${encodeURIComponent(file)}&per_page=100`,
        { headers },
      );
      if (!res.ok) {
        out[file] = null;
        continue;
      }
      const commits = await res.json();
      if (!Array.isArray(commits) || commits.length === 0) {
        out[file] = null;
        continue;
      }
      const newest = commits[0].commit.committer.date;
      const oldest = commits[commits.length - 1].commit.committer.date;
      out[file] = { createdAt: oldest, lastChangedAt: newest, approx: true };
    } catch {
      out[file] = null;
    }
  }
  return out;
}

// GitLab equivalent: the repository commits API lists newest first, one
// call per file, same shape and cap as the GitHub fallback. Public
// projects need no token.
export async function approxAgeForGitLabFiles(owner, repo, files, fetchImpl = fetch, opts = {}) {
  const out = {};
  const project = encodeURIComponent(`${owner}/${repo}`);
  for (const file of files.slice(0, MAX_FALLBACK_FILES)) {
    if (opts.deadlineMs && Date.now() > opts.deadlineMs) break;
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `https://gitlab.com/api/v4/projects/${project}/repository/commits?path=${encodeURIComponent(file)}&per_page=100`,
        { headers: {} },
      );
      if (!res.ok) {
        out[file] = null;
        continue;
      }
      const commits = await res.json();
      if (!Array.isArray(commits) || commits.length === 0) {
        out[file] = null;
        continue;
      }
      const newest = commits[0].committed_date;
      const oldest = commits[commits.length - 1].committed_date;
      if (!newest || !oldest) {
        out[file] = null;
        continue;
      }
      out[file] = { createdAt: oldest, lastChangedAt: newest, approx: true };
    } catch {
      out[file] = null;
    }
  }
  return out;
}
