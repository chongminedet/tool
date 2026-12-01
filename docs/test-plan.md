# Test Plan — School Help Agent (M1–M6)

Status: **DRAFT v2 — MiMo (t27), QA/prep; PM rulings incorporated 2026-11-22** (see §14).
Selector columns await fixture capture per §14 item 3. This document is test
*specification* only. It contains no application code and no invented CSS selectors.

---

## 1. Purpose & scope

Acceptance verification for the "school help agent" CLI (Node 24+/TypeScript, cheerio,
local LanceDB/SQLite stores, Playwright for LOGIN ONLY). Covers:

1. Per-milestone acceptance checks (M1–M6) — each a concrete, runnable verification with an
   expected result.
2. Negative tests for every hard constraint (session expiry, write gating, request
   serialization, secret hygiene, citation discipline, cache TTL, week boundaries, snapshot
   fallback, canary drift detection).
3. A selector-verification checklist template (§8) to be filled once fixtures arrive.
4. The M6 canary fingerprint design (§9) and Windows scheduled-task wiring sketch (§10).

Out of scope: implementation code review, model/prompt quality grading beyond
"tool counts; model phrases", load testing.

## 2. Test environment & prerequisites

| Item | Value / state |
|---|---|
| OS | Windows (win32) |
| Node | v24.21.0 (target: Node 24+ — decisions.md binding rule 1) |
| npm | 11.19.0 |
| Playwright (npx-resolved) | **1.65.1** (`npx -y playwright --version`, 2026-11-22). M1 pins `playwright@1.65.1`. |
| Browser for login (headed) | **RESOLVED — both paths available (2026-11-22):** (a) system browsers via Playwright channel, no download — **Edge 158.0.4370.33** at `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` (`channel: "msedge"`), **Chrome 157.0.8103.79** at `C:\Program Files (x86)\Google\Chrome\Application\chrome.exe` (`channel: "chrome"`); (b) Playwright's own **Chromium v1255** (Chrome for Testing **159.0.8154.6**, win64) INSTALLED via the npmmirror mirror (`PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright`, `playwright@1.65.1`) into `ms-playwright\chromium-1255` (plus chromium-headless-shell v1255, ffmpeg v1013, winldd v1007). The default CDN had failed (timeouts/ECONNRESET/ENOTFOUND). |
| Vector store | **RESOLVED (V2, 2026-11-27):** embedded LanceDB `.data/vectors.lance` + SQLite `.data/app.sqlite` (decisions.md §3). No Docker, no Postgres, no DATABASE_URL — the old "Docker vs hosted" question is obsolete. |
| Site topology (BASE_URLs) | **RESOLVED 2026-11-22** (`docs/site-map.md`): SIS `sis.miva.university` (Next.js SPA + JSON API; dashboard `/dashboard`), CAS login gateway `class.miva.university`, LMS `lms.miva.university` (Moodle/PHP; `thing.php?id=` pattern), public KB `miva.edu.ng` (WordPress, M3). Out of scope: e-library, legacy profile portal, referrals app. SESSION_EXPIRED triggers = Moodle 302-to-login **or SIS 401/redirect-to-login**. Stub-based tests remain valid meanwhile. |
| Fixtures | **Auto-capture plan (PM ruling 2026-11-22):** after the user's first headed login (M1), the agent captures real HTML+JSON fixtures into `specify/fixtures/` with permission; public-page fixtures collected by Kimi into `specify/fixtures/public/`. All selector-dependent checks are gated on that capture. |
| API keys | **None needed** — embeddings are local (`Xenova/all-MiniLM-L6-v2`, 384 dims); no hosted embedding/LLM key exists in `.env.example`. |
| Test credentials | School credentials go to `specify/.env` (`SCHOOL_ID` / `SCHOOL_PASS`) at M1 — never in chat (site-map.md). Test runs use env-provided creds; must NEVER appear in any log, output, or report (T-X-01). |

### 2.1 Observability hooks the implementation MUST provide (so tests are runnable)

These are test-environment requirements on the future implementation (flag names are a
contract, not code):

- `TRACE_QUEUE=1` — log every request `start`/`end` with a monotonic timestamp and the
  request path (never cookie/credential values), so serialization is observable.
- `TRACE_CACHE=1` — log `cache hit` / `cache miss` / `cache expired` per tool call.
- `CACHE_TTL_SECONDS` — test-only override of the 10-minute cache TTL (production default
  600; override must be ignored unless `NODE_ENV=test`).
- `NOW_OVERRIDE=ISO8601` and `TZ=...` — injectable clock and timezone for week-boundary
  tests (test-only).

### 2.2 Fixture stub server (M1 implementer delivers; QA uses)

A local HTTP stub serving `specify/fixtures/*.html` at the same paths as the real site,
plus controllable behaviors: `302 -> /login.php` (session expiry), `500`, delayed
responses (for queue overlap detection), and a request log (for "no POST without yes"
and cache-count assertions). All acceptance runs below assume the stub unless marked
LIVE.

## 3. Conventions

- Test IDs: `T-<milestone>-NN` (acceptance) and `T-X-NN` (cross-cutting). Each test lists
  **Run** steps and an **Expected** result. "Runnable" = an operator can execute it as
  written once the implementation exists.
- Commands shown as `node dist/...` assume the standard build output; adjust paths to the
  final build layout without changing the assertion.
- Every test that produces output MUST also pass the secret-hygiene sweep `T-X-01`.
- Plain-text rule (constraint 1) applies to *everything* the agent prints, in every test.

## 4. Hard-constraint verification matrix

| # | Constraint | Verifying tests |
|---|---|---|
| 1 | Plain text only; visual things (QR) in words | T-X-02, T-M4-03 |
| 2 | Browser login-only (headed, once), fetch+cheerio reads, desktop UA, redirect manual, SESSION_EXPIRED on 302, announced JS escalation | T-M1-01..05, T-M4-05 |
| 3 | Never auto-submit a write; summary + typed "yes" | T-M5-01..03 |
| 4 | ONE promise queue, serialized requests | T-X-03 |
| 5 | Never log passwords or cookies | T-X-01 |
| 6 | Cite source URL; below threshold -> "I don't know" + page + contact; no invented deadlines | T-M3-03..06 |
| 7 | All selectors in `src/selectors.ts`, confirmed from real HTML | §8 checklist + T-M6-02 |

## 5. M1 — login-once + read.ts

**Goal:** one headed browser login, `storageState` -> `auth.json`, subsequent reads via
fetch + cheerio. Prove by fetching the dashboard and printing its title.

### T-M1-01 — login-once happy path (LIVE or stub)
- **Pre:** `TEST_USER`/`TEST_PW` set; no `auth.json` present; Playwright Chromium installed.
- **Run:** `node dist/auth/login-once.js`
- **Expected:**
  1. Exactly ONE headed (visible) Chromium window opens, logs in, and closes. No browser
     window appears in any later test.
  2. `auth.json` is created at project root, parseable as Playwright storageState.
  3. `auth.json` is listed in `.gitignore`.
  4. File permissions restrict access to the current user (`chmod 600` equivalent; on
     Windows verify with `icacls auth.json` — only the current user, SYSTEM, and
     Administrators have rights).
  5. Stdout/session log contains NO password, NO cookie name/value pairs.

### T-M1-02 — read.ts dashboard fetch
- **Pre:** `auth.json` from T-M1-01.
- **Run:** `node dist/auth/read.js <dashboard path>` (or the M1 demo entry that fetches the
  dashboard and prints its title).
- **Expected:**
  1. Title printed is exactly the text of the `title` element from
     `specify/fixtures/dashboard.html` (selector slot `SEL.dashboard.title`, §8).
  2. Request went out with a desktop User-Agent (assert via stub request log) and
     `redirect: "manual"` behavior (assert via stub: a stubbed 302 is NOT followed).
  3. Cookies from `auth.json` were sent (stub log shows the session cookie present) but
     never printed anywhere.

### T-M1-03 — SESSION_EXPIRED on 302 to a login path (negative)
- **Pre:** stub configured to respond 302 -> a login path (Moodle `/login/index.php` or the
  CAS gateway `class.miva.university`) for the dashboard path; for SIS JSON-API reads the
  equivalent triggers are 401 or a redirect-to-login (site-map.md). Both must yield the
  same `SESSION_EXPIRED` contract below.
- **Run:** same as T-M1-02.
- **Expected:** read.ts throws `SESSION_EXPIRED` (exact error name) with a message like
  "session expired — re-run login-once". The message and stack contain NO cookie values.
  The 302 target is NOT fetched (stub log shows exactly one request).

### T-M1-04 — no re-login and no second browser
- **Pre:** `auth.json` valid; run any read 3 times.
- **Expected:** zero Playwright/browser processes launched (observe via TRACE_QUEUE log
  showing plain HTTP fetches only, and no headed window appears).

### T-M1-05 — live-page escalation is announced and rare (stub)
- **Pre:** stub serves a course page that is empty without JS (content only injected
  client-side).
- **Run:** attempt a read of that page with fetch+cheerio.
- **Expected:** the read result is empty AND the agent prints an explicit announcement,
  e.g. "This page requires JavaScript; escalating to a live browser page." before any
  browser is launched. A normal (non-JS) page must NOT trigger escalation in the same run.

## 6. M2 — getVideoProgress(courseId)

**Goal:** `getVideoProgress(courseId)` returns rows `{id,title,done,at}` (datetime parsed
from the row's date attribute) and summary `{total, remaining, thisWeek}`. Fallback to
nightly `snapshots/YYYY-MM-DD.json` when timestamps are unavailable — weekly count per the
Q5 ruling (see T-M2-03). Week starts Monday 00:00 local. If the page exposes a weekly target, `remaining = target - done` and
`onPace` is also returned. **Tool counts; model only phrases.**

### T-M2-01 — row extraction
- **Pre:** `specify/fixtures/course.html` with video rows (id, title, done flag, datetime
  attribute).
- **Run:** `node dist/tools/get-video-progress.js <courseId>` (or via the CLI tool call).
- **Expected:** one row per video row in the fixture, fields exactly match the fixture
  values; `at` is a parsed datetime from the attribute (not scraped link text); `total` =
  row count; `remaining` = count of `done === false`.

### T-M2-02 — thisWeek with timestamps (week boundary: Monday 00:00 local)
- **Pre:** fixture with completions at Sunday 23:59:59 and Monday 00:00:00 (local) of the
  current week, plus older ones. `TZ` and `NOW_OVERRIDE` set per §2.1.
- **Run:** getVideoProgress.
- **Expected:** `thisWeek` counts ONLY completions at/after Monday 00:00:00 local. The
  Sunday 23:59:59 item is excluded; the Monday 00:00:00 item is included. Repeat with
  `TZ` set to a different zone and confirm the boundary shifts with local midnight, not
  UTC.

### T-M2-03 — snapshot fallback when no timestamps (PM ruling 2026-11-22, Q5)
- **Pre:** fixture course page with NO datetime attributes; nightly snapshots seeded across
  a week boundary — `snapshots/2026-11-15.json` (Sun, before week start), `2026-11-16.json`
  (Mon), `2026-11-18.json` (Wed), `2026-11-21.json` (yesterday), `2026-11-22.json` (today),
  each an array of completed ids. Week start = Monday 2026-11-16 00:00 local.
- **Run:** getVideoProgress with `NOW_OVERRIDE` = 2026-11-22 and `TZ` set.
- **Expected:**
  1. `thisWeek` = ids in today's snapshot minus ids in the **last snapshot dated before
     Monday 00:00 local** (here `2026-11-15.json`) — equivalently, the sum of nightly
     diffs since week start. Mon–Wed completions ARE counted.
  2. The today-vs-yesterday diff (`2026-11-22` minus `2026-11-21`) identifies ONLY
     *newly-completed ids* — it must NOT be returned as the weekly count. The fixture makes
     the two numbers diverge (completions exist on Mon and Wed); assert `thisWeek` equals
     the week-start diff and differs from today−yesterday.
  3. `done` flags come from today's snapshot; `total/remaining` consistent with rows.
  4. No datetime is invented — rows report `at` as null/absent, and the summary notes the
     snapshot source.

### T-M2-04 — weekly target and onPace
- **Pre:** fixture course page exposing a weekly target (e.g., a target element per §8 slot
  `SEL.course.weeklyTarget`).
- **Run:** getVideoProgress.
- **Expected:** `remaining = target - done` (NOT total - done); `onPace` is present and
  boolean. **OPEN QUESTION to PM:** the exact `onPace` formula is not defined in the spec.
  Proposed: `onPace = thisWeek >= ceil(target × elapsedDaysInWeek / 7)`. Test will assert
  the agreed formula once PM confirms.

### T-M2-05 — tool counts, model phrases
- **Pre:** run the same query through the full agent ("how many videos left in course X?").
- **Expected:** every number in the agent's answer equals the tool's returned numbers
  exactly (no arithmetic performed by the model). Wording/encouragement may be model text.
  A number in the answer that is not in the tool result = FAIL.

### T-M2-06 — serialization during multi-page progress reads (see also T-X-03)
- **Run:** request progress for 3 courses in one session with `TRACE_QUEUE=1`.
- **Expected:** request start/end intervals never overlap (each `start` >= previous `end`).

## 7. M3 — KB crawl, index, ask

**Goal:** crawl public pages WITHOUT a session; chunk; embed into the local LanceDB store with
`source_url` + `last_updated`; ask returns top chunks only and ALWAYS cites. Seed list of
15 new-student pages. (V2: LanceDB/SQLite replaced pgvector — decisions.md §3; PDF text
extraction is deferred — see the TODO in `src/kb/crawl.ts`.)

### T-M3-01 — unauthenticated crawl
- **Pre:** `auth.json` temporarily renamed (no session available); seed list of 15
  new-student public page URLs configured.
- **Run:** `node dist/kb/crawl.js`
- **Expected:** crawl completes with no login attempt, no browser launched; all 15 seed
  pages fetched; public PDFs in scope are downloaded and text-extracted; no requests carry
  session cookies (stub log / server log assertion).

### T-M3-02 — index metadata
- **Run:** inspect the LanceDB store (`.data/vectors.lance`) after indexing.
- **Expected:** every chunk row has non-null `source_url` and `last_updated`; chunk count
  > 0 for each seeded page that has content; PDF chunks carry the PDF URL as source.

### T-M3-03 — ask cites a source URL (happy path)
- **Run:** ask a question whose answer exists in the corpus (e.g., a fact verbatim from one
  seeded page).
- **Expected:** answer includes the exact `source_url` of the page containing the fact.
  **A doc answer without a source URL is a FAIL regardless of correctness.**

### T-M3-04 — top chunks only
- **Run:** same ask with retrieval debug enabled.
- **Expected:** the model context contains only the configured top-k chunks (not the whole
  corpus); the answer's citation is among those top chunks.

### T-M3-05 — below-threshold answer (negative)
- **Pre:** ask an out-of-corpus question (e.g., "what is the fee for a parking permit?" —
  assume not in corpus), with similarity below the configured threshold.
- **Expected:** answer is exactly the required shape: "I don't know" + a link to the
  relevant page (from the seed/most-related page) + the department contact. No guessed
  answer content.

### T-M3-06 — no invented deadlines (negative)
- **Run:** the T-M3-05 question, plus a question about deadlines where the corpus has no
  date.
- **Expected:** the answer contains NO date/deadline strings that are not present in the
  retrieved chunks. Automated check: regex-scan the answer for date-like tokens
  (`\d{4}-\d{2}-\d{2}`, month names + day, "by the Nth") and diff against chunk text —
  any token not found in chunks = FAIL.

### T-M3-07 — local-store failure gate (supersedes the old pgvector prerequisite gate)
- **Pre:** none — V2 has no database server; LanceDB + SQLite are embedded files in `.data/`.
- **Expected:** `crawl/index` fails fast with a clear error (not a hang) when the store path is
  unusable (missing/locked); document the behavior in the M3 report. The original
  "Postgres+pgvector reachable" precondition is obsolete.

## 8. M4 — read tools + 10-minute cache

**Goal:** `getExamSchedule`, `getExamQr` (words only), `getTicketHistory`, `getCourseList`,
with a 10-minute cache.

### T-M4-01 — tool correctness (per tool, against fixtures)
- **Pre:** fixtures `exam-list.html`, `exam-detail.html` (QR), `ticket-history.html`,
  `course-list.html` attached; selectors verified per §8 checklist.
- **Run:** each tool once.
- **Expected:** each tool returns rows whose values exactly match fixture content
  (exam dates/times/rooms; ticket ids/statuses; course ids/titles). Fields come from
  attribute values where the spec says so (e.g., datetime attrs), not from display text.

### T-M4-02 — cache respects 10-minute TTL (positive + negative)
- **Pre:** `TRACE_CACHE=1`; stub request counter.
- **Run:** call `getExamSchedule` twice within TTL (default 600 s; use
  `CACHE_TTL_SECONDS=5` under `NODE_ENV=test` to keep the test fast).
- **Expected:**
  1. First call: `cache miss`, exactly 1 HTTP fetch.
  2. Second call within TTL: `cache hit`, 0 additional fetches (stub counter unchanged).
  3. Third call after TTL expiry (wait > 5 s in test mode): `cache expired`, 1 new fetch.
- **Negative:** TTL must not apply to writes (M5) or to `read.ts` raw fetches — assert via
  request counters.

### T-M4-03 — getExamQr is words only (constraint 1)
- **Run:** `getExamQr` for an exam whose detail page shows a QR code.
- **Expected:** output is plain text describing (a) WHERE the QR is (e.g., "the QR image in
  the exam-detail page, under the exam code"), (b) WHEN it is valid (the time window from
  the page), (c) HOW it fails (expired window, screenshot/reprint rules if documented).
  FAIL if the output contains any image, ANSI/terminal graphics, base64 blob, or markdown
  image syntax `![`.

### T-M4-04 — serialization (see T-X-03)
- **Run:** call all four tools in sequence with `TRACE_QUEUE=1`.
- **Expected:** no overlapping request intervals.

### T-M4-05 — SESSION_EXPIRED propagation
- **Pre:** stub 302 -> login path (Moodle/CAS) — and, for SIS API endpoints, 401 or
  redirect-to-login.
- **Run:** each read tool.
- **Expected:** each throws `SESSION_EXPIRED` (same contract as T-M1-03); no partial/faked
  data returned; no cookie values in errors.

## 9. M5 — createTicket (write flow)

**Goal:** GET the ticket form, parse ALL hidden inputs incl. CSRF, fill fields, print an
exact field/value summary, wait for the user to type `yes`, then POST — and re-GET ticket
history to confirm the ticket exists BEFORE claiming success.

### T-M5-01 — summary + explicit "yes" gate (negative core)
- **Pre:** stub ticket form with 3 visible fields + N hidden inputs (incl. CSRF token);
  stub POST endpoint that records invocations.
- **Run:** `createTicket` with fields filled; when prompted, type `no`.
- **Expected:**
  1. Before the prompt, stdout shows the EXACT field/value summary to be submitted
     (every visible field: name -> value; hidden inputs listed by NAME only — never
     token values).
  2. After typing `no` (and, in separate runs, empty input, random text, or closing
     stdin): the process exits without submitting — stub POST counter is 0.
  3. Only an exact `yes` proceeds (test with `yes` in a third run; stub POST counter 1).

### T-M5-02 — hidden inputs incl. CSRF are all carried
- **Pre:** stub form with hidden inputs: `csrf_token`, `form_id`, `return_url` (names come
  from the real fixture once attached — do not assume these).
- **Run:** proceed with `yes`.
- **Expected:** the POST body contains EVERY hidden input name->value pair parsed from the
  GET form (assert count equality: hidden inputs in form HTML == hidden fields in POST),
  including the CSRF token, with values unchanged.

### T-M5-03 — success only after confirmation re-GET
- **Pre:** stub where the new ticket appears in ticket history after POST.
- **Run:** full createTicket with `yes`.
- **Expected:** the success message is printed ONLY after a re-GET of ticket history shows
  the new ticket id. Order of events in the request log: GET form -> POST -> GET history.
  **Negative:** configure the stub so the ticket does NOT appear (or appears under a
  different id); the agent must print a failure/"could not verify" message and must NOT
  claim success.

### T-M5-04 — no secrets in the write path
- **Run:** T-M5-03 full run under the T-X-01 secret sweep.
- **Expected:** no password, cookie value, or CSRF token VALUE appears in any output/log
  (hidden-input NAMES are fine).

## 10. M6 — canary.ts nightly drift detection

**Goal:** `canary.ts` hits every endpoint nightly, asserts the selector set + expected
field counts vs. a stored fingerprint, and exits non-zero with a diff on any change.
Fingerprint design: §11. Scheduling: §12.

### T-M6-01 — baseline generation and clean run
- **Pre:** site (stub) matches fixture set; `fingerprints/canary-baseline.json` generated
  via the documented update command.
- **Run:** `node dist/canary.js`
- **Expected:** exit code 0; output states each endpoint checked and "unchanged"; a
  `last-run` record is written (see §11).

### T-M6-02 — selector drift detected (negative)
- **Pre:** stub altered: one endpoint's video rows reduced (e.g., 12 -> 9), one selector's
  element removed entirely, one form gains a new hidden input.
- **Run:** `node dist/canary.js`
- **Expected:** exit code 1 (non-zero); stdout/stderr contains a readable diff naming the
  endpoint and each discrepancy (match-count change, missing selector, hidden-input set
  change) — see §11.3 format. No traceback-only failure: the diff MUST be human-readable.

### T-M6-03 — field-count drift detected (negative)
- **Pre:** stub altered: table row count changes while selectors still match something.
- **Expected:** exit code 1 with a field-count diff line (e.g., `rows: expected 12, got 9`).

### T-M6-04 — session expiry handled as its own failure mode
- **Pre:** stub 302 -> `/login.php` for all endpoints.
- **Expected:** exit code 2 (distinct from 1) with message "SESSION_EXPIRED — re-run
  login-once"; NOT reported as fingerprint drift.

### T-M6-05 — site unreachable
- **Pre:** stub stopped.
- **Expected:** exit code 3 with a clear network error; no misleading "unchanged" output.

### T-M6-06 — canary output is plain text
- **Expected:** full canary output passes T-X-02 (no ANSI/graphics); diff is plain text.

## 11. Cross-cutting tests

### T-X-01 — secret hygiene sweep (runs after EVERY test)
- **Run:** set test password `TEST_PW` to a unique canary string (e.g., `CANARY-PW-<runid>`)
  and capture ALL stdout/stderr/trace/log files produced by the run (including
  `logs/canary-*.log`, any trace files, and error dumps).
- **Expected:** zero occurrences of: the password value, any cookie VALUE from `auth.json`
  (e.g., the PHPSESSID value), any CSRF token VALUE. Grep the entire output tree for each
  secret; any hit = FAIL. (Searching for the canary values we planted is required and
  allowed; searching for real secrets is never done.)

### T-X-02 — plain-text-only output (constraint 1)
- **Run:** capture output of: login-once, every M2/M4/M5 tool, an M3 ask, and canary.
- **Expected:**
  1. No ANSI escape sequences (`\x1b[`), no box-drawing/graphics, no embedded image bytes.
  2. No markdown image syntax `![`, no base64 image blobs.
  3. QR answers describe where/when-valid/how-fails in words (covered by T-M4-03).
  4. Multi-step task walkthroughs are numbered/bulleted plain text.

### T-X-03 — request serialization (constraint 4, the PHP-session clobber guard)
- **Run:** with `TRACE_QUEUE=1`, execute any workload touching 3+ pages (e.g., M2 x3 + M4
  x2) in one process. Additionally configure the stub with an artificial 500 ms delay on
  every response so naive parallelism would overlap visibly.
- **Expected:** from the trace, sort all request `start`/`end` events; every `start` must be
  >= the previous `end` (no two in-flight requests ever). Any overlap = FAIL. Also assert
  no `Promise.all` behavior manifests as >1 stub connection at a time (stub connection
  counter max == 1).

### T-X-04 — selector centralization (constraint 7)
- **Run:** static check on the implementation source (grep, no code from QA):
  `selectors` are defined in `src/selectors.ts` only; no CSS selector literals
  (`querySelector`, `$('` with a selector string, `locator('`) in `src/tools/`,
  `src/kb/`, `src/auth/`, `src/canary.ts`.
- **Expected:** zero violations; every selector constant in `selectors.ts` has a §8
  checklist row marked verified.

### T-X-05 — auth.json handling (constraint 2)
- **Run:** checks on `auth.json` after T-M1-01.
- **Expected:** file exists, is gitignored, permission-restricted (see T-M1-01), and is
  referenced only by `src/auth/read.ts` (grep source for `auth.json` usages). The login
  browser runs headed; no headless browser use in any test run (visible window
  observation / process list check).

## 12. Selector-verification checklist (TEMPLATE — fill after fixtures arrive)

> **Note (site-map.md, 2026-11-22):** the SIS portal (`sis.miva.university`) is a Next.js
> SPA fed by a JSON API — for SIS-sourced data points (dashboard, exams + QR, tickets,
> course list) a "selector slot" becomes a **JSON field-path slot** verified from captured
> API responses in `specify/fixtures/` (e.g. `.exams[0].code`), not a CSS selector. Moodle
> (`lms.miva.university` — video rows, course content) and the WordPress public site keep
> CSS selectors confirmed from fixture HTML. `src/selectors.ts` holds both kinds of slot.
> Values are still only ever copied from captured fixtures — never invented.

Rules for filling:
- The **Selector value** column may be filled ONLY by copying from the attached fixture
  HTML in `specify/fixtures/`. Never invent or "reasonably assume" a selector. If a data
  point has no unambiguous selector in the fixture, leave it `UNRESOLVED` and report to PM.
- Selector slot names below are *slots in `src/selectors.ts`* (constant naming proposal),
  not selectors themselves. Implementation may rename slots; update this table to match.
- Every row must end with a verifier name + date before M-code using that selector is
  accepted.

| # | Page | Data point | Selector slot (selectors.ts) | Selector value (copy from fixture only) | Confirmed-from HTML file | Verified by / date |
|---|---|---|---|---|---|---|
| 1 | login | login form + submit | `SEL.login.form`, `SEL.login.submit` | PENDING | login.html (pending) | PENDING |
| 2 | login | error message element | `SEL.login.error` | PENDING | login.html (pending) | PENDING |
| 3 | dashboard | page title | `SEL.dashboard.title` | PENDING | dashboard.html (pending) | PENDING |
| 4 | dashboard | navigation links to course/exam/ticket areas | `SEL.dashboard.nav.*` | PENDING | dashboard.html (pending) | PENDING |
| 5 | course | video row container | `SEL.course.videoRow` | PENDING | course.html (pending) | PENDING |
| 6 | course | video id | `SEL.course.videoId` | PENDING | course.html (pending) | PENDING |
| 7 | course | video title | `SEL.course.videoTitle` | PENDING | course.html (pending) | PENDING |
| 8 | course | done flag | `SEL.course.videoDone` | PENDING | course.html (pending) | PENDING |
| 9 | course | completion datetime attribute | `SEL.course.videoAt` (attr name) | PENDING | course.html (pending) | PENDING |
| 10 | course | weekly target value | `SEL.course.weeklyTarget` | PENDING | course.html (pending) | PENDING |
| 11 | exam list | exam row container | `SEL.examList.row` | PENDING | exam-list.html (pending) | PENDING |
| 12 | exam list | exam code / name | `SEL.examList.code`, `SEL.examList.name` | PENDING | exam-list.html (pending) | PENDING |
| 13 | exam list | exam datetime + location | `SEL.examList.when`, `SEL.examList.where` | PENDING | exam-list.html (pending) | PENDING |
| 14 | exam detail | QR image container (described in words only) | `SEL.examDetail.qr` | PENDING | exam-detail.html (pending) | PENDING |
| 15 | exam detail | QR validity window text | `SEL.examDetail.qrValidity` | PENDING | exam-detail.html (pending) | PENDING |
| 16 | exam detail | exam code shown with QR | `SEL.examDetail.code` | PENDING | exam-detail.html (pending) | PENDING |
| 17 | ticket form | form element + action | `SEL.ticketForm.form` | PENDING | ticket-form.html (pending) | PENDING |
| 18 | ticket form | ALL hidden inputs (incl. CSRF) — enumerate names | `SEL.ticketForm.hiddenInputs` | PENDING (list all names found) | ticket-form.html (pending) | PENDING |
| 19 | ticket form | visible fields (subject, body, category...) | `SEL.ticketForm.fields.*` | PENDING | ticket-form.html (pending) | PENDING |
| 20 | ticket form | submit button | `SEL.ticketForm.submit` | PENDING | ticket-form.html (pending) | PENDING |
| 21 | ticket history | ticket row container | `SEL.ticketHistory.row` | PENDING | ticket-history.html (pending) | PENDING |
| 22 | ticket history | ticket id + status | `SEL.ticketHistory.id`, `SEL.ticketHistory.status` | PENDING | ticket-history.html (pending) | PENDING |
| 23 | ticket history | ticket created datetime | `SEL.ticketHistory.createdAt` | PENDING | ticket-history.html (pending) | PENDING |
| 24 | course list | course row container | `SEL.courseList.row` | PENDING | course-list.html (pending) | PENDING |
| 25 | course list | course id + title | `SEL.courseList.id`, `SEL.courseList.title` | PENDING | course-list.html (pending) | PENDING |

Fixture checklist (gate for all of the above):

| Fixture file | Needed by | Attached? |
|---|---|---|
| `specify/fixtures/login.html` | M1 | PENDING |
| `specify/fixtures/dashboard.html` | M1 | PENDING |
| `specify/fixtures/course.html` (video rows + weekly target) | M2 | PENDING |
| `specify/fixtures/exam-list.html` | M4 | PENDING |
| `specify/fixtures/exam-detail.html` (QR) | M4 | PENDING |
| `specify/fixtures/ticket-form.html` (all hidden inputs/CSRF) | M5 | PENDING |
| `specify/fixtures/ticket-history.html` | M4/M5 | PENDING |
| `specify/fixtures/course-list.html` | M4 | PENDING |

## 13. M6 canary fingerprint design

### 13.1 What is fingerprinted (per endpoint)

One fingerprint entry per endpoint the agent depends on (the same pages the tools read):
login page (GET only, to detect form drift), dashboard, course page (video rows + weekly
target), exam list, exam detail (QR), ticket form, ticket history, course list. Public KB
seed pages: fingerprint only status + presence of content (they are many; the 15-seed list
gets a `statusCode` + `contentLength > 0` + `structuralHash` entry each, no selector
checks).

Per entry, store:

| Field | Meaning |
|---|---|
| `endpointId` | stable id, e.g. `ticket-form` |
| `method` / `path` | GET + path template (params documented, e.g. `course.php?id={courseId}` with the probe id used) |
| `capturedAt` | ISO timestamp of the baseline capture |
| `expectedStatus` | e.g. 200 |
| `selectorChecks[]` | for each selector slot used on that page: `{slot, selector, matches}` — `matches` is the exact count at baseline (a selector that matched 0 at baseline is flagged as UNVERIFIED and blocks baseline commit) |
| `fieldCounts` | `{rows, links, forms, selects, textareas}` and `visibleInputs` (count + names) |
| `hiddenInputs` | exact list of hidden input NAMES for form pages (values NEVER stored — CSRF tokens are secrets) |
| `structuralHash` | SHA-256 hex of the normalized structural skeleton (definition below) |
| `perTagCounts` | map `tag -> count` (e.g., `tr: 12, form: 1`) — gives the human-readable part of the diff |
| `pageTitle` | exact title text |

**Normalized structural skeleton:** depth-first walk of the parsed DOM in document order,
emitting `depth:tag[attr1,attr2,...]` per element with:
- text nodes omitted (no page content in the fingerprint),
- attribute NAMES kept, attribute VALUES omitted (values include dynamic ids/urls/tokens),
- `script`/`style` inner content omitted but tags kept.
The skeleton string itself is hashed; `perTagCounts` is stored alongside so diffs are
readable without the raw skeleton. Hash algorithm: SHA-256, hex digest.

### 13.2 Storage

| File | Purpose | Git |
|---|---|---|
| `fingerprints/canary-baseline.json` | the committed baseline (schema below) | committed |
| `fingerprints/canary-last-run.json` | last run's observations, for trend/history | gitignored |
| `logs/canary-YYYY-MM-DD.log` | per-run output (schtasks redirects here) | gitignored |

Baseline schema (top level):

```json
{
  "schemaVersion": 1,
  "baseUrl": "<BASE_URL>",
  "createdAt": "2026-11-22T00:00:00Z",
  "createdBy": "canary --update-fingerprint",
  "entries": [ { "...": "per 13.1" } ]
}
```

Note: the fingerprint deliberately stores NO cookie, NO CSRF token value, NO password,
NO page text — only names, counts, and hashes. This keeps `canary-baseline.json` safe to
commit.

### 13.3 Diff output format (human-readable, plain text)

```
CANARY RESULT: DRIFT DETECTED (2 endpoints changed, exit 1)
[ticket-form]
  hiddenInputs ADDED: csrf_token (form now has 4 hidden inputs, baseline 3)
  structuralHash CHANGED: 3f9a... -> 91c2...
  perTagCounts: input: 7 -> 8
[course-page]
  selectorCheck MISMATCH: SEL.course.videoRow expected 12 matches, got 9
  fieldCounts: rows: 12 -> 9
UNCHANGED: login, dashboard, exam-list, exam-detail, ticket-history, course-list
```

Rules: one section per changed endpoint with only the deltas; a final line listing
unchanged endpoints; match-count changes printed as `expected N, got M`; hidden-input
changes as names only (`ADDED`/`REMOVED`); hash changes printed as short prefixes.
Output is plain text (T-M6-06).

### 13.4 Exit codes

| Code | Meaning | Operator action |
|---|---|---|
| 0 | all endpoints match baseline | none |
| 1 | fingerprint drift (diff printed) | review diff; update baseline only after human review |
| 2 | SESSION_EXPIRED (302 to login path) | re-run `login-once`, then re-run canary |
| 3 | network/unreachable/5xx | check site or stub |
| 4 | configuration error (missing baseline, missing BASE_URL, unreadable fingerprint) | fix config / regenerate baseline |

Baseline updates happen ONLY via an explicit `node dist/canary.js --update-fingerprint`
run (human-initiated; the scheduled run never writes the baseline).

### 13.5 schtasks wiring sketch (command lines only — no code)

Create the nightly task (adjust paths/`/ST` as needed):

```
schtasks /Create /TN "SchoolHelpCanary" /TR "cmd /c cd /d C:\path\to\school-help-agent && node dist\canary.js >> logs\canary-%DATE%.log 2>&1" /SC DAILY /ST 03:00 /F
```

Verify / inspect / remove:

```
schtasks /Query /TN "SchoolHelpCanary" /V /FO LIST
schtasks /Run /TN "SchoolHelpCanary"
schtasks /Delete /TN "SchoolHelpCanary" /F
```

Notes:
- Any non-zero exit (1–4) must be visible in `logs\canary-*.log`. **Alerting — PM ruling
  2026-11-22 (Q6): default is log-only + non-zero exit (the spec minimum).** A herdr-relay
  notification can optionally be wrapped later (`cmd /c "... || <alert command>"`) once the
  user states a preference.
- Run the task as the interactive user (default) so it inherits network access; the task
  needs `auth.json` present but must NOT be run concurrently with a human agent session —
  the queue serialization is per-process, so schedule at 03:00 to avoid overlap with use.

## 14. Open questions & PM rulings (updated 2026-11-22)

1. **Vector store for M3** — STATUS: **RESOLVED (V2, 2026-11-27):** embedded LanceDB
   `.data/vectors.lance` + SQLite `.data/app.sqlite` in `.data/` (decisions.md §3); no Docker,
   no Postgres, no choice pending. T-M3-07 updated accordingly; the old "Docker vs hosted"
   question is closed.
2. **BASE_URLs** — **RESOLVED** (PM, 2026-11-22; `docs/site-map.md`): SIS
   `sis.miva.university` (Next.js JSON API; dashboard `/dashboard`), LMS
   `lms.miva.university` (Moodle/PHP, `thing.php?id=` pattern), CAS login gateway
   `class.miva.university`, public KB `miva.edu.ng` (WordPress, M3). Out of scope:
   e-library, legacy profile portal, referrals app. Deviations from the brief's "bespoke
   PHP/PHPSESSID" wording (it matches Moodle, not the SIS SPA) are recorded in site-map.md:
   SIS reads go through its JSON API with captured auth (constraint 2 honored — browser
   stays login-only); SESSION_EXPIRED covers Moodle 302-to-login AND SIS 401/redirect.
   T-M1-03 / T-M4-05 updated accordingly.
3. **Fixtures** — **RESOLVED plan**: auto-captured by the agent after the user's first
   headed login (real HTML+JSON into `specify/fixtures/`, with permission); public-page
   fixtures collected by Kimi into `specify/fixtures/public/`. §12 checklist fill-out is
   still gated on that capture. SIS fixtures will be JSON API responses, not HTML.
4. **`onPace` formula** (M2) — STATUS: **OPEN, pending user decision.** Proposal stands:
   `thisWeek >= ceil(target × elapsedDaysInWeek / 7)`.
5. **Snapshot diff rule** (M2 fallback) — **RULED (Q5)**: `thisWeek` = today's snapshot
   minus the **last snapshot dated before Monday 00:00 local** (equivalently, the sum of
   nightly diffs since week start). Today-vs-yesterday diff only identifies
   *newly-completed ids* — it is NOT the weekly count. T-M2-03 rewritten to assert this.
6. **Alert channel for canary failures** (M6) — **DEFAULT ruled (Q6)**: log-only + non-zero
   exit (the spec minimum). Herdr-relay alert optional, pending user preference.
7. **Windows permission check** — **APPROVED (Q7)**: `icacls auth.json` restricted to the
   current user is the accepted Windows equivalent of `chmod 600` (T-M1-01).
8. **System of record per data domain** (from site-map.md) — which system do you actually
   use for: videos? exams/QR? support tickets? Determines which host each M2/M4/M5 test
   targets. (LLM/embedding key choice also open per site-map.md; not a test blocker.)

## 15. Sign-off

| Milestone | Acceptance tests | QA sign-off (MiMo) | PM sign-off (t24) |
|---|---|---|---|
| M1 | T-M1-01..05, T-X-01/02/05 | PENDING | PENDING |
| M2 | T-M2-01..06, T-X-03 | PENDING | PENDING |
| M3 | T-M3-01..07, T-X-02 | PENDING | PENDING |
| M4 | T-M4-01..05, T-X-03 | PENDING | PENDING |
| M5 | T-M5-01..04, T-X-01 | PENDING | PENDING |
| M6 | T-M6-01..06, §13 design review | PENDING | PENDING |
| M8 | T-M8-01..07, T-X-02 | **RUN 2026-11-26 — PASS (6/7; T-M8-05 PARTIAL), see `docs/m8-acceptance.md`** | PENDING |

## 16. M8 — getCourseContent (course materials & links, read-only)

**Goal:** `getCourseContent(courseCode?)` prints plain-text rows `Title | Type | URL`, one block
per course, from hrefs observed in fetched LMS HTML only; documents/links only (no assignments,
due dates, grades or submissions — `docs/decisions.md` §M8); page-body PDF/file hrefs one level
deep under their parent title; at most 25 page-content fetches per run, with the cap stated in the
output.

Acceptance executed LIVE on 2026-11-26 by MiMo; full commands, exact asserted lines and findings
F-M8-01..10 are in `docs/m8-acceptance.md`. Runs used `cwd = project root`.

### T-M8-01 — plain-text row format, one block per course
- **Pre:** valid `auth.json` (fresh `npm run login`), `dashboard-url.txt` present, no other process
  holding the school-account lock.
- **Run:** `npm run course-content` (no argument).
- **Expected:**
  1. First two content lines are exactly `Course materials (getCourseContent)` then
     `Title | Type | URL`.
  2. One `Course <code> | <title>` block header per LMS course (5 observed:
     MTH 101, COS 101, unknown/Writing Course, PHY 107, GST 127); every data line has exactly
     three ` | `-separated fields ending in a URL, no row ends in `| unknown`.
  3. Plain text only: 0 ESC/ANSI characters, 0 `![` image syntax (T-X-02 sweep).
  - **Result 2026-11-26: PASS** (533 data rows; 539 ` | ` lines = header + 5 blocks + rows).

### T-M8-02 — real course code returns only that course
- **Run:** `npm run courses` to obtain a real code, then
  `npm run course-content -- "COS 101"` (code as ONE argument).
- **Expected:** exactly one `Course COS 101 | COS 101 - Introduction to Computing Sciences`
  block header in the output and no block for any other course; rows identical to the MCP
  `getCourseContent(courseCode: "COS 101")` result.
- **Result 2026-11-26: PASS** (1 block header; CLI and MCP outputs matched row-for-row,
  including the four HTTP 504 note lines and the cap line).

### T-M8-03 — no assignment, due-date, grade or submission data
- **Run:** pattern scan of the T-M8-01 output for `grade:`, `out of`, `score`, `submitted`,
  `%`, `Due`, ISO dates, `deadline`.
- **Expected:** zero matches — no assignment record, due date, grade value, submission status or
  score field anywhere; every line is `title | type | url`.
- **Result 2026-11-26: PASS with finding F-M8-04** — field scan clean (0 matches), but verbatim
  LMS activity titles carry `(Graded)`/`(Ungraded)`/`Submission` (9/91/1 rows) and 4 rows link to
  `mod/assign/view.php`. PM ruling requested on whether link titles/links are in scope.

### T-M8-04 — every URL observed in fetched HTML, none constructed
- **Run:** shape audit of all printed URLs; source review of `src/tools/get-course-content.ts`
  href handling; MCP cross-path comparison for one course.
- **Expected:** every URL matches exactly
  `https://lms.miva.university/mod/<type>/view.php?id=<digits>`; zero URLs with a second query
  parameter; zero `unknown` URLs produced by construction; type/path agreement per row; hrefs
  sourced only from element `href` attributes resolved against the page URL.
- **Result 2026-11-26: PASS** (533/533 conforming, 0 multi-parameter URLs, 0 off-pattern rows),
  subject to method limit F-M8-09 (no per-page raw-HTML diff retained).

### T-M8-05 — sensitive query parameters withheld (sesskey/token/access_token)
- **Run:** grep of the T-M8-01 output for `sesskey`, `token`, `access_token`, `withheld`,
  `sensitive query`.
- **Expected:** an href whose query string carries a sesskey/token-style key prints
  `unknown (URL withheld because it contains a sensitive query parameter)` instead of the URL;
  the token value itself never appears.
- **Result 2026-11-26: PARTIAL / NOT EXERCISED LIVE (F-M8-05)** — 0 matches for every term
  because no URL in either run carried a second query parameter; branch verified in source only
  (`SECRET_QUERY_KEY`, `hasSecretQuery`, `formatCourseContent`). Re-test on a page whose links
  actually carry a sesskey.

### T-M8-06 — 25-item content fetch cap is stated
- **Run:** `npm run course-content` and `npm run course-content -- "COS 101"` where the course
  holds more than 25 page-type items.
- **Expected:** exactly 25 page-content fetches, and the final output line states
  `Content fetch cap reached: fetched 25 page items; remaining page content was not fetched.`
- **Result 2026-11-26: PASS** (line present in both runs).

### T-M8-07 — typecheck
- **Run:** `npm run typecheck`
- **Expected:** `tsc --noEmit` with no output and exit code 0.
- **Result 2026-11-26: PASS.**

Acceptance findings recorded in `docs/m8-acceptance.md` §3 (F-M8-01 session expiry before the run,
F-M8-02 300 s timeout on the multi-course run, F-M8-03 stale-lock steal notice, F-M8-04 scope
words, F-M8-05 untested withholding path, F-M8-06 transient HTTP 504 on 4 of 25 content fetches,
F-M8-07 no live `parent > child` rows, F-M8-08 course-code quoting NOT TESTED, F-M8-09 raw-HTML
diff not retained, F-M8-10 `Course unknown | Writing Course`).

---

*Written by MiMo (t27). Environment record updated 2026-11-22 (PM rulings round 2):
Playwright 1.65.1; Chromium **installed via npmmirror mirror** — Chrome for Testing
159.0.8154.6 (playwright chromium v1255, win64) in `ms-playwright\chromium-1255` (+ headless
shell v1255, ffmpeg v1013, winldd v1007); system Edge 158.0.4370.33 / Chrome 157.0.8103.79
also available as channels. M1 unblocked on both paths. No application code or selectors
were invented in this document.*
