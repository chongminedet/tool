# M8 Independent Review (read-only)

Date: 2026-11-26. Reviewer: Kimi session acting as independent reviewer for t2r (copilot-m8).
Scope: src/tools/get-course-content.ts, the lms.pageContentBody and lms.pageContentLink entries in
src/selectors.ts (value, provenance, capture dates), the getCourseContent registration in
src/mcp/server.ts, and compliance with docs/decisions.md section M8 (documents and links only — no
assignments, due dates, grades or submissions; every href must come from fetched HTML and never be
constructed; at most 25 page-content fetches with an explicit cap note; sensitive query params
withheld). Freshness rule from docs/m7-review.md item 4 re-checked. Read-only: no file edited except
this one, no subagent, no ticket prepared or submitted, no browser, no build.
Permitted runs: `npm run typecheck` (executed, clean) and `npm run mcp:smoke` (NOT executed — see
item 9; the PM answered the conflict question with "skip mcp:smoke, record it"). No npm run
course-content, canary or snapshot. Disclosure: one sessionStatus probe (the standard non-secret
status tool) issued a single read-only SIS GET at review start; nothing else touched the school site.

## Findings table

| Item | Verdict | file:line | Note |
| --- | --- | --- | --- |
| 1. Scope: documents and links only | PASS with one residual | src/tools/get-course-content.ts:21, 126-134, 289-313; src/mcp/server.ts:150-154 | The report type union is page/file/pdf/external url/forum/quiz/other and the formatter prints only `title | type | href` lines (get-course-content.ts:290-305) plus notes and the cap line. Grep for due/grade/submission/assign/mod/ inside the tool: zero matches, so no due date, grade, submission or assignment body is ever read or printed; notes are limited to status/fetch failures (266, 272-275). The tool description states the same restriction (server.ts:153). RESIDUAL (non-blocking): there is no module-type denylist, so if the live dashboard ever shows a `mod/assign` activity it is printed as `type other` (title + href only, still just a link, no assignment data) while the description says "never returns assignments". The 2026-11-24 fixture course-361.html contains no /mod/assign match, so this did not occur on the captured HTML; worth a one-line look during live acceptance. |
| 2. Every href from fetched HTML, never constructed | PASS with a narrow residual | src/tools/get-course-content.ts:77-89, 101-110, 136-149, 183-214; src/lib/config.ts:81-84 | Every href starts as `$(element).attr("href")` or `anchor.attr("href")` off a verified selector (lms.courseLink 77-78, lms.activityLink 143, lms.pageContentLink 199); absoluteHref (101-110) only resolves a relative observed href against the page that was actually fetched and returns "unknown" for empty, unresolvable or non-http(s) values; discoverCourses additionally requires the resolved path to be /course/view.php with an id (81-82). Exhaustive grep for `https?://`, `fetch(` and `new URL(` in the tool: all six `new URL` calls are parse/normalize calls (80, 104, 115, 132, 164, 176), no URL is ever built by concatenation and there is no fetch outside readPage (217, 231, 262), which is the queued cached reader. Error notes print originAndPath only — origin + path, query and fragment dropped (config.ts:81-84), so a one-time ticket token in a URL can never reach the output. RESIDUAL: unlike absoluteHref, discoverCourses does not itself check the protocol/host of the observed course href (80-85); an absolute off-school href in the dashboard HTML would be fetched as-is. Cookies are host-scoped by buildCookieHeader (read.ts:106-126) so no credential could leave, and read.ts:374-377 already refuses off-domain redirects, so impact is limited to one outbound GET on poisoned HTML. |
| 3. At most 25 page-content fetches, explicit cap note | PASS | src/tools/get-course-content.ts:17, 151-159, 249-259, 284, 307-311 | MAX_CONTENT_FETCHES = 25 (17); planContentFetches slices the page-item list to 25 and sets capReached when more exist (156-157); the counter increments once per attempted page fetch (259) and the report carries both contentFetchCount and contentFetchCapReached (283-284); the formatter always appends `Content fetch cap reached: fetched 25 page items; remaining page content was not fetched.` when the cap hit (307-311). Dashboard and course-index fetches are not counted, which matches the decision wording "page-content fetches". The MCP description repeats the 25 limit and that the output says so (server.ts:151-153). Cap is global across all courses per run, as the decision requires. |
| 4. One level deep, parent-labelled | PASS | src/tools/get-course-content.ts:183-214, 249-254, 277-279, 298 | pageItems is materialized before the fetch loop (249-254), so rows pushed by documentRows can never be re-entered; child rows are additionally typed `moduleType: "document"` (210) and documentRows only accepts pdf/file hrefs (203-204, 161-172), exactly the "Page-body PDF/file hrefs ... one level deep" wording of decisions M8. Each child row carries parentTitle (209) and the formatter prints `Parent > title` (298). Non-document page-body links are dropped rather than followed — no second level of fetching exists anywhere in the file. |
| 5. Sensitive query params withheld | PASS with residuals | src/tools/get-course-content.ts:19, 174-181, 299-302 | hasSecretQuery tests every query key against /^(sesskey\|token\|access_token\|auth\|secret\|signature\|sig)$/i (19, 174-181) and the formatter replaces the whole URL with `unknown (URL withheld because it contains a sensitive query parameter)` (299-302) — applied to every printed row, activity rows and child document rows alike, so the Moodle sesskey pattern is covered at the single output point. RESIDUALS (non-blocking): (a) only query keys are inspected, so a secret carried in a URL fragment or under an unlisted key name would print; (b) the withholding lives in formatCourseContent only — getCourseContent returns the raw hrefs in the report object (282-286). No leak exists today because the MCP case is the only consumer and it always formats (server.ts:272), and the CLI main formats too (319); but any future caller that JSON-dumps the report would bypass the filter. |
| 6. Selector values, provenance, capture dates | PASS with one provenance residual | src/selectors.ts:151-168; docs/decisions.md:314-329; fixtures/lms/week1-intro-video-page.meta.txt:1-2 | Values match the decision exactly: pageContentBody `div[role='main'] .generalbox .no-overflow` (selectors.ts:155) and pageContentLink `a[href]` (164). Offline verification performed in this review: the 2026-11-24 fixture week1-intro-video-page.html (meta: fetched 2026-11-24T12:12:41Z, finalUrl .../mod/page/view.php) contains exactly one `generalbox` and one `no-overflow`, nested under `<div role="main">` (line 3237), so the compound selector matches 1 element as claimed, and that container holds only a vimeo embed — literally no document anchors, matching both provenance strings and decisions M8 "The inspected page body contained no document anchors". Provenance carries verifier and dates on both entries (2026-11-24 fixture + 2026-11-25 authenticated GET of /mod/page/view.php?id=15634) and the same dates are recorded in decisions.md:325-327, so the decision and the registry agree. RESIDUAL: pageContentLink's provenance cites the 2026-11-25 authenticated GET but no capture of that page was stored under fixtures/lms/ (glob shows only course-359, course-361, course-overview-361, my-courses-dashboard, week1-intro-video-page), so the value cannot be re-verified offline the way test-plan §12 ("copy from the attached fixture HTML in specify/fixtures/") intends; the value itself (`a[href]`) is also a generic HTML-standard selector, and decisions M8 explicitly sanctioned the 2026-11-25 confirmation. Recommend persisting the next authenticated page capture as a fixture with a meta file. |
| 7. MCP registration | PASS | src/mcp/server.ts:147-161, 269-273; dist/mcp/server.js:142, 145, 252-255 | Exactly one TOOLS entry for getCourseContent with an optional courseCode property and a description that restates the decision (href seen in fetched HTML, one level deep, 25-fetch cap with cap note, links only, unknown instead of guessing); the callTool case lazily imports the tool, formats and returns plain text (269-273), so the raw report with unfiltered hrefs never reaches the transport (see item 5b). The freshly built dist/mcp/server.js carries the same registration and the same cap sentence, so what the agent sees is the reviewed code. scripts/mcp-smoke.ts:70 expects this tool in the exact 10-tool set (see item 9 for why that check was not re-run). |
| 8. Freshness after the rebuild (m7-review item 4) | PASS | src/tools/get-course-content.ts, src/selectors.ts, src/mcp/server.ts vs dist/ | Newest source: src/tools/get-course-content.ts 2026-11-25 20:29:14 (then selectors.ts 18:55, mcp/server.ts 16:02). Newest dist: 2026-11-26 07:17:01, with dist/mcp/server.js, dist/tools/get-course-content.js and dist/selectors.js all built 07:17:00-07:17:01, i.e. dist is ~11 hours newer than any source file. Content spot-check of dist: MAX_CONTENT_FETCHES = 25, the cap note string, the pageContentLink slot and the getCourseContent registration are all present in dist, so the build includes M8. Re-checked again at the moment this file was written: unchanged. Reminder carried over from m7 item 4 still applies — nothing regenerates dist automatically and `npm run typecheck` is tsc --noEmit, so an edit to a src tool without `npm run build` would leave the service on a stale build while mcp:smoke still passed. |
| 9. Permitted runs executed | PARTIAL — typecheck run, mcp:smoke deliberately NOT run | package.json:27, 35; scripts/mcp-smoke.ts:87-108, 117-135 | `npm run typecheck` ran clean (tsc --noEmit, no output, exit 0). `npm run mcp:smoke` was NOT run, and this is a recorded decision rather than an omission: the brief permits it in one clause and forbids any school-site request in the next, and mcp:smoke demonstrably makes live school GETs — step 2 getCourseList (SIS), step 3 getCourseContent (LMS, the very tool under review), step 5 prepareTicket (SIS GET) — while scripts/mcp-smoke.ts itself takes no cross-process account lock and MiMo's live acceptance was running concurrently on the shared account. The session also reported `session valid: no (expired or rejected; run: npm run login)`, so those calls would have failed anyway and produced a meaningless FAIL summary. Asked the PM; answer: "Skip mcp:smoke, record it". Consequence: the smoke-level evidence for M8 (all 10 tools listed, getCourseContent returning non-error plain text containing the live course code) is UNVERIFIED in this review and must be obtained from a run against a fresh session. |
| 10. GO or NO-GO | GO | docs/m8-review.md (this file) | See the verdict and watch list below. |

## Overall verdict

PASS. Seven items PASS outright (items 1, 2, 3, 4, 6, 7, 8, with named residuals on 1, 2, 5
and 6); item 9 is PARTIAL for a stated safety reason, not a defect. No FAIL, no invented URL, no
constructed href, no selector without provenance and date, no scope leak into assignments, due
dates, grades or submissions, and dist is newer than src after the rebuild.

## GO or NO-GO (item 10)

GO. The code satisfies documents-and-links-only, the href-from-fetched-HTML rule, the 25-fetch cap
with its explicit note, one-level-deep parent-labelled document links and sensitive-query
withholding; the two new selectors carry values that match decisions M8 verbatim and provenance
that this reviewer independently re-verified against the stored 2026-11-24 fixture; the MCP
registration and the compiled dist agree with the source. What is missing is runtime evidence,
not code: mcp:smoke was held back to protect the concurrent acceptance run, so the GO is on the
review of the implementation and is conditional on the smoke plus live acceptance confirming the
behaviour.

Watch list for whoever runs the smoke and the live acceptance:

1. Run `npm run login` first if the session still reads `session valid: no`, then run
   `npm run mcp:smoke`; expect listTools = 10 names including getCourseContent, a non-error
   plain-text getCourseContent result containing the live course code, and `SUMMARY: PASS`.
2. Confirm the output shape is plain `title | type | href` rows under `Course <code> | <title>`,
   with `unknown` where data is absent and no JSON dump.
3. Check a page-body child row prints as `Parent page > document title | pdf | https://...` —
   this path has never been exercised against HTML containing a real document anchor (item 6
   residual), so it is the most likely place for an honest surprise.
4. If any URL carries sesskey or another key in the block list, the row must show
   `unknown (URL withheld because it contains a sensitive query parameter)`; if a sesskey ever
   prints in full, that is a filter bug, not a formatting issue.
5. Scan the rows for an `other`-typed activity that is really an assignment (item 1 residual):
   title and link only is acceptable, any due date or grade would be a scope break.
6. If more than 25 page items exist, the last line must read `Content fetch cap reached:
   fetched 25 page items; remaining page content was not fetched.` with no 26th fetch attempted.
7. A page whose body does not match `div[role='main'] .generalbox .no-overflow` aborts the whole
   run with `Unexpected page shape ... Refusing to guess.` (get-course-content.ts:190-194) —
   loud failure by design, but it loses already-collected rows; if that shows up, treat it as a
   rough edge to convert into a per-page `unknown` note, not as a data problem.
8. Remember the m7 process rule: after any edit under src/, run `npm run build`; typecheck does
   not refresh dist and mcp:smoke spawns the existing dist/mcp/server.js.
