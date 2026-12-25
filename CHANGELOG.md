# Changelog

## 0.1.13 - 2026-12-25

- Fix a repo takeover through the sign-in claim cookie: the auth callback attached each anonymous scan only when the claim token hash matched, but then attached the repos of every scan id named in the cookie, hash unchecked. Anyone who saw a public report link could put its scan id in their own claim cookie, sign in, and take the repo, after which rescan, flag actions, summary, and repo delete all pass on repo ownership. The attach now lives in `attachClaims` (`lib/db-api.js`): a repo follows only when its scan's filtered update actually matched, and malformed cookie entries (non-UUID ids, non-string tokens, which used to throw inside `sha256` and 500 the callback) are skipped. Three new tests cover the wrong-token, right-token, and malformed cases; they fail on the old code.
- Fix a hanging provider wedging a scan in the provider step forever: LaunchDarkly and ConfigCat rollout fetches had no timeout, and the LaunchDarkly detail loop runs one sequential call per flag with no deadline, while the tick only saves provider state after `fetchRollout` returns. A slow provider or a repo with many flags got the tick killed at the function cap, the scan re-claimed a minute later, and the same hang repeated, holding a queue slot. Every provider call now goes through the shared 3s `fetchWithTimeout`, the detail loop stops at the tick deadline keeping the status data already fetched, and the settings token-test call is time-boxed too. Rollout degrades to unknown instead of blocking the scan. Two new tests cover the hanging provider and the deadline stop; they fail on the old code.

## 0.1.12 - 2026-12-22

- Fix an open redirect after sign-in: the login page and the auth callback both accepted any `next` destination starting with `/`, so `next=//evil.example` sent a freshly signed-in user off-site, and the backslash and tab/CR/LF spellings (`/\evil.example`, `/<tab>/evil.example`) resolved the same way because URL parsing treats backslash as a slash and strips those control characters. Both call sites now share `safeNextPath` (`lib/next-path.js`), which only passes a plain same-site path and falls back to `/dashboard` otherwise. Three new tests cover the kept paths, the rejected spellings, and that the result never leaves the origin; they fail on the old code.

## 0.1.11 - 2026-12-18

- Fix reads silently truncating at PostgREST's 1000-row cap: a scan can hold far more than 1000 flags (the cap is 10,000 files), but every unbounded select returned only the first 1000 rows with no error. Headline counts, the CSV export, repo summary, and demo counts read a subset; worse, finalize read previous-scan flags and repo user state through the same cap, so ignored and marked-removed flags past row 1000 stopped carrying forward, and a capped insert response could drop references for flags past the cap. All unbounded reads now page with `range()` under a stable order (`lib/paged.js`), `.in()` lists are chunked and paged, and bulk flag/reference inserts go in chunks of 500. The flag table's documented 500-row bound now orders by deletable LOC instead of returning an arbitrary 500. Six new tests against a cap-enforcing stub; they fail on the old code.

## 0.1.10 - 2026-12-15

- Fix every GitLab scan failing as not found before downloading: the tick built the size-check argument without `fullName`, but the GitLab branch of `checkRepoSize` builds the project path from `parsed.fullName`, so the request went to `projects/undefined`, GitLab 404ed, and the scan failed with "No repo at that URL" before the tarball download was attempted. GitHub was unaffected (that branch uses owner/repo), and no test exercised a GitLab tick. The tick now passes the repo row's `full_name`. One new end-to-end tick test scans a GitLab repo against a stub that only serves the encoded project path; it fails on the old code.

## 0.1.9 - 2026-12-14

- Fix deletion diffs mangling else-if chains and non-block branches: the splice unwrapped everything between the first `{` and last `}` of the kept branch, so `else if (other) { renderMid(); } else { renderOld(); }` came out as broken fragments and `render({ a: 1 });` came out as `a: 1`. The suggested cleanup would not apply, and the LOC count came from the same mangled splice. A branch is now unwrapped only when its text actually is a block; single statements and else-if chains pass through whole. One new test covers both shapes; it fails on the old code.

## 0.1.8 - 2026-12-13

- Fix unknown-winning "up to N" LOC counting only the largest single file: `upToLoc` kept the maximum lines removed across all files instead of summing them, so a flag guarded in several files understated its deletable LOC (the common case, since flags without provider data always take this path). It now totals removals across files under winning=true and winning=false separately and takes the larger total, since the winning value is global to the flag. One new test covers the two-file sum and the opposite-guard case that must not sum per-file maxima; it fails on the old code.

## 0.1.7 — 2026-12-12

- Fix guard polarity inverted in deletion diffs: `!flag && renderOld()`, `if (flag === false) ... else ...`, and `if (!!flag) ... else ...` all kept the branch that never runs and deleted the live one, so the suggested cleanup flipped behavior. The logical site now records the right side as the lose branch when the test is negated (and `applyDeletions` consults it), `!` toggles polarity instead of setting it, and boolean-literal comparisons (`=== false`, `!== true`, and friends) flip win/lose. One new test covers all three shapes at both winning values; it fails on the old code.

## 0.1.6 — 2026-12-10

- Fix: namespace imports did not bind the SDK. `import * as configcat` is ConfigCat's documented style, but only default imports registered a namespace, so the factory call never registered a client and every flag from that SDK was invisible to the scan. Namespace imports now bind like default imports. One new test covers ConfigCat and LaunchDarkly namespace imports.
- Fix: age was keyed by the bare flag key, so a key shared by two providers merged their file ages (oldest created, newest changed) and both flags read as recently changed. Age is now keyed by `provider:key` in the tick and in `finalizeScan`, with a bare-key fallback for age-state written by a tick on the old code mid-deploy. One new tick test with a shared-key fixture proves it: the old LaunchDarkly flag goes stale while the recent ConfigCat flag stays watch. Both new tests fail on the old code.

## 0.1.5 — 2026-12-09

Rollout data was merged into one map keyed by bare flag key, so when the
same key existed in LaunchDarkly and ConfigCat in one repo, the second
provider overwrote the first and finalize handed one flag the other
provider's rollout (wrong winning value and percentage). Rollout entries
are now keyed by `provider:key` in `fetchRollout` and looked up that way
in `finalizeScan`. Two new tests prove it: a `fetchRollout` test with one
shared key returning launched from LaunchDarkly and false from ConfigCat,
and a `finalizeScan` test asserting each flag keeps its own provider's
winning value. Both fail on the old code.

## 0.1.4 — 2026-12-08

The Node 20 timeout fix from 0.1.3 only covered the age fallback: the
repo size check and the repo metadata fetch still used
AbortSignal.timeout, whose timer does not hold the event loop on Node
20, so a hanging host-API call cancelled the test instead of timing
out. On the metadata path the 3s cap is the only thing stopping a hung
call from eating the tick's 10s budget.

- One shared `fetchWithTimeout` in `lib/scan/fetch-timeout.js` races
  the fetch against a ref'd timer. The age fallback, the size check,
  and the metadata fetch all use it now.
- Two hanging-fetch tests prove the fix: one for the size check, one
  for the metadata fetch (via a download with no ref). Both fail on
  the old code under Node 20 and pass on the new code.

## 0.1.3 — 2026-12-07

The repo had no CI: the 73 tests and the build only ran on a dev machine,
so a broken push could reach production unnoticed.

- Added a minimal GitHub Actions workflow (`.github/workflows/ci.yml`):
  install, `npm test`, `next build` on push and pull request to main.
- `package.json` now carries the real version (0.1.3). It still said
  0.1.0 while the changelog was already at 0.1.2.
- Fixed the new workflow failing on Node 20: the test script quoted its
  glob, which node --test only expands from Node 22, and the age fallback
  used AbortSignal.timeout, whose timer does not hold the event loop on
  Node 20, so a hanging host-API call cancelled the test instead of
  timing out. The script now lets the shell expand the glob, and the
  fallback races the fetch against a ref'd timer.

## 0.1.2 — 2026-11-24

The first live scan proved the tarball pipeline could strand a scan: a
tick that died mid-download left the scan in 'cloning' forever, because
the fetch step only ran for 'queued' and every re-claim skipped it.

- The fetch step runs for 'queued' or 'cloning', so a dead download
  retries on re-claim instead of sticking the scan.
- Every fetch hop is time-boxed to the 10s function cap: repo metadata
  3s, the tarball download 6s, host-API age calls 3s each with an early
  stop at the tick deadline (partial ages, scan still finishes).
- The seed caps every call at 15s and retries a failed status poll,
  after the first seed run hung 300s on an unanswered call and crashed.
- Migration 0007 creates the `scan-artifacts` storage bucket, which no
  earlier migration created: the first live ticks died uploading the
  tarball (500) and the scan stuck in 'cloning' until the bucket
  existed.
- `getScanWithRepo` did not select `visibility`, so the flags and CSV
  routes read it as undefined and 404d every public scan. The first
  live demo scan proved it: `/api/scans/[id]` worked, `/api/scans/[id]/flags` 404d.

## 0.1.1 — 2026-11-24

Post-launch fix: scans could not run on Vercel (no git binary in the
serverless runtime, so `git clone` failed and every failure was
misreported as "No repo at that URL").

- Repos are fetched as tarballs (GitHub codeload, GitLab archive API)
  and extracted with node:zlib plus a small tar reader; no binary is
  assumed in the runtime. Caps (100 MB, 10,000 files) are enforced on
  the download and during extraction.
- Age comes from the host API for GitHub and GitLab (labeled approx,
  rename detection off, flags cap at possible). Migration 0006 widens
  the `age_source` check for `gitlab-api` and `unknown`.
- Deletion diffs are generated in pure JS (Myers) and verified by
  applying them back to the original content.
- Fetch failures name their own cause: not_found, private_repo,
  download_failed, download_timeout, over_caps.
- The landing page's demo numbers now come from `GET /api/demo`, the
  latest done scan of the demo repo. The seed script drives the tick
  until the scan is done or failed.

## 0.1.0 — 2026-11-23

First launchable version.

- Scan a public GitHub or GitLab repo URL: clone, AST-first flag detection with SDK import verification, git age, provider rollout, deletable LOC from the real diff.
- Flag statuses: Active, Watch, Stale, Deletable, Ignored, Removed, with confidence tiers and a winning-value picker for the deletion diff.
- Dashboard with counts, filters, density control, rescan, and CSV export. Flag detail with signals, call sites, diff viewer, ignore, mark-removed, reopen, and rollout-cap override.
- Provider tokens: LaunchDarkly (flag statuses per environment), ConfigCat (public config, no token needed). Unleash and Flagsmith fields are present but disabled in v1.
- Anonymous scans (3 per IP per day) with a claim cookie, signed-in scans (20 per day), queue depth 10, scan caps 100 MB and 10,000 files.
- Tick pipeline: one scan per minute, 7-second budget per tick, resume from stored progress. pg_cron jobs for the tick and the 30-day anonymous purge.
- Magic-link auth, signed-in route gate, typed-DELETE account flow, settings with scan defaults.
- Landing page with the honest demo-scan placeholder (no number shown until the scan runs), docs, terms, privacy, 404 and error screens.
- Design system on Meta Astryx (theme-neutral, dark-only), Inter throughout, 52 tests green, `next build` clean.
