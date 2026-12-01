# M8 Acceptance — getCourseContent (read-only)

Date: 2026-11-26. Tester: MiMo (QA/prep agent), acting for t24 (PM task, copilot-m8).
Scope: the seven acceptance checks for `getCourseContent` (`npm run course-content`).
All runs are LIVE school-site reads through the shared school-account lock. No source
file was edited for this review. `docs/test-plan.md` §16 carries the matching rows
T-M8-01..07.

Working directory for every command: `C:\Users\HP PAVILION\desktop\testbot\specify`.

Full stdout of the all-courses run is preserved at
`C:\Users\HP PAVILION\.local\share\opencode\shell\eeccaed393baee48f6f2fc202201d29ca829e826\sh_2172ae5e4001ukejEeXbCe4lO8.out`
(551 lines; quoted line numbers below refer to that file).

---

## 1. Results table

| Test | Check (task item) | Verdict |
|---|---|---|
| T-M8-01 | plain-text `Title \| Type \| URL` rows, one block per course | **PASS** |
| T-M8-02 | real course code, single-course filter | **PASS** |
| T-M8-03 | no assignment / due date / grade / submission data | **PASS with finding F-M8-04** |
| T-M8-04 | every URL taken from fetched HTML, none constructed | **PASS** (method limits in §3) |
| T-M8-05 | sesskey/token hrefs print as withheld | **PARTIAL — not exercised live (F-M8-05)** |
| T-M8-06 | fetch cap statement when >25 page items | **PASS** |
| T-M8-07 | `npm run typecheck` | **PASS** |

---

## 2. Checks, exact commands and exact asserted lines

### T-M8-01 — plain-text rows, one block per course

- **Run:** `npm run course-content` (no argument)
- **Asserted (header, file lines 6–7, exact):**

```
Course materials (getCourseContent)
Title | Type | URL
```

- **Asserted (one block per course — exactly 5 block headers, exact):**

```
Course MTH 101 | MTH 101 - Elementary Mathematics I
Course COS 101 | COS 101 - Introduction to Computing Sciences
Course unknown | Writing Course
Course PHY 107 | PHY 107 - General Practical Physics I
Course GST 127 | GST 127 - Environmental and Sustainable Development
```

- **Asserted (row shape, counted over the full output):**
  - lines containing ` | ` = **539** = 1 header + 5 course headers + **533 data rows**;
  - of the 539, **533** carry `https://lms.miva.university/` and **0** data rows lack a URL;
  - **0** rows end in `| unknown`;
  - ANSI escape characters (`ESC`) in the whole run = **0**; markdown image syntax `![` = **0**.
- **Verdict: PASS.** Exit code 0; output is plain text, three fields per row
  (`Title | Type | URL`), one contiguous block per course.

### T-M8-02 — real course code, single course returned

- **Run 1:** `npm run courses`

- **Asserted (real codes from the SIS, sample):**

```
Course COS 101 | Introduction to Computing
```

(full list returned: GST 111, STA 111, MTH 101, GST 127, PHY 101, PHY 107, COS 101, GST 121)

- **Run 2:** `npm run course-content -- "COS 101"` (npm echoed
  `> tsx src/tools/get-course-content.ts COS 101`)
- **Asserted (exact):** exactly ONE course block header in the whole output:

```
Course COS 101 | COS 101 - Introduction to Computing Sciences
```

  Count of `^Course ` block headers in that run = **1**; no MTH 101 / PHY 107 / GST 127 /
  Writing Course block appears.
- **Cross-path corroboration:** the MCP `getCourseContent(courseCode: "COS 101")` result was
  compared row-for-row with the CLI output — identical (same 143 rows, same four
  `HTTP 504` note lines, same cap line).
- **Verdict: PASS.** See F-M8-08 for the quoting requirement on multi-word codes.

### T-M8-03 — no assignment, due-date, grade or submission information

- **Run:** scan of the T-M8-01 output (533 rows) with these patterns and results:
  - `(?i)(\bgrade\s*:|\bout of\b|\bscore\b|\bsubmitted\b|\d{1,3}%)` → **0 matches**
  - rows containing an ISO date or a due-date token `(\d{4}-\d{2}-\d{2}|\bDue\b)` → **0 matches**
  - the word `deadline` → **0 matches**
  - there is no assignment record, no due date, no grade value, no submission status and no
    grade/score field anywhere in the output: every data line is `title | type | url`.
- **But the literal words and links do appear (recorded as finding F-M8-04):**
  - 9 titles contain `(Graded)`, 91 titles contain `(Ungraded)` (LMS activity names copied verbatim), e.g.

```
Mid-Semester Assessment (Graded) - September Cohort 2026 | quiz | https://lms.miva.university/mod/quiz/view.php?id=163417
```

  - 4 rows link to the assignment module, 1 title contains `Submission`:

```
Mid-Semester Assessment (Graded) - September Cohort 2026 | other | https://lms.miva.university/mod/assign/view.php?id=161567
Lab Assessment (Graded)- September Cohort 2026 | other | https://lms.miva.university/mod/assign/view.php?id=165929
End of Semester Assessment (Graded) - September Cohort 2026 | other | https://lms.miva.university/mod/assign/view.php?id=161572
Writing Assessment: The Role of Writing in Grammar | other | https://lms.miva.university/mod/assign/view.php?id=53698
Lab Assessment Submission | external url | https://lms.miva.university/mod/url/view.php?id=132661
```

- **Verdict: PASS with finding F-M8-04** — no assignment/due-date/grade/submission *data* is
  returned, but the words "Graded/Ungraded/Submission" and assignment-module links are present
  as link titles/URLs. PM ruling requested (scope line in `docs/decisions.md` §M8).

### T-M8-04 — every URL taken from fetched HTML, none constructed

- **Run:** shape audit of all 533 URL rows in the T-M8-01 output.
- **Asserted:**
  - rows NOT matching exactly `https://lms.miva.university/mod/<type>/view.php?id=<digits>` → **0**;
  - rows whose URL carries a second query parameter → **0** (so no URL is a concatenation or a
    re-derived query string);
  - type/path agreement: `page → /mod/page/`, `quiz → /mod/quiz/`, `forum → /mod/forum/`,
    `pdf → /mod/url/ or /mod/page/`, `external url → /mod/url/`, `other → /mod/assign|feedback|resource/`;
  - MCP cross-check for COS 101 (T-M8-02) — CLI rows are identical to the MCP rows, and the MCP
    contract is "the href URL seen in the LMS HTML".
- **Provenance in source (read-only review, `src/tools/get-course-content.ts`):** hrefs come only
  from `$(element).attr("href")` (line 79) and `anchor.attr("href")` (line 199), resolved with
  `new URL(rawHref, pageUrl)` (lines 101–110); a missing or non-http href prints `unknown`, and a
  course URL is only accepted when its path contains `/course/view.php` with an `id` parameter
  (lines 80–82). No code path formats or synthesises a URL.
- **Verdict: PASS**, with the stated method limit (F-M8-09): no raw-HTML diff of every course page
  was captured, so provenance rests on source review + the 533/533 shape audit + the identical
  MCP cross-path output.

### T-M8-05 — sensitive query parameters print as withheld

- **Run:** grep of the full T-M8-01 output for `(sesskey|access_token|token|withheld|sensitive query)` → **0 matches**.
- **Interpretation:** no printed URL contains any query parameter other than `id` (T-M8-04), so no
  href carrying a sesskey/token-style parameter occurred in this run; consequently no `withheld`
  line was produced either. The withholding branch exists and is the only alternative to printing a
  URL: `src/tools/get-course-content.ts:19` (`SECRET_QUERY_KEY = /^(sesskey|token|access_token|auth|secret|signature|sig)$/i`),
  `:174-181` (`hasSecretQuery`) and `:299-302` (prints
  `unknown (URL withheld because it contains a sensitive query parameter)`).
- **Verdict: PARTIAL — NOT EXERCISED LIVE (finding F-M8-05).** The code path was verified by
  source review only; a page whose links actually carry `sesskey` is needed to assert it at runtime.

### T-M8-06 — fetch cap statement

- **Run:** `npm run course-content` and `npm run course-content -- "COS 101"`.
- **Asserted (exact, last line of both runs):**

```
Content fetch cap reached: fetched 25 page items; remaining page content was not fetched.
```

- **Verdict: PASS.** More than 25 page items existed (the plan is capped at
  `MAX_CONTENT_FETCHES = 25`), the run fetched exactly 25, and the output states the cap in both
  the multi-course and the single-course run.

### T-M8-07 — typecheck

- **Run:** `npm run typecheck`
- **Asserted (exact stdout):**

```
> school-help@0.1.0 typecheck
> tsc --noEmit
```

  followed by **no further output**; exit code 0.
- **Verdict: PASS.**

---

## 3. Findings (recorded, not fixed)

| ID | Severity | Finding |
|---|---|---|
| F-M8-01 | Environment | First attempt of `npm run course-content` failed with `SESSION_EXPIRED: https://lms.miva.university/my/courses.php redirected to a login path (https://lms.miva.university/login/index.php). Run "npm run login" once to refresh the session.` exit 1. The user ran `npm run login`; all checks above were re-run afterwards. No school call was made between the expiry and the re-login. |
| F-M8-02 | Ops note | The multi-course run exceeded a 300 000 ms command timeout on the first post-login attempt (no output; the tool prints only at the end). It completed inside a 900 000 ms timeout. Acceptance runs of `npm run course-content` with no argument need >300 s. |
| F-M8-03 | Ops note | The run printed `[lock] STALE school-account.lock (holder pid 15992, age 8679 s) is being stolen by course-content (pid 24612).` — the lock module's own stale-holder steal path fired on a pre-existing lock; QA did not force or delete any lock, and no second school process was run concurrently. |
| F-M8-04 | Scope question for PM | Check 3 is clean on data fields (0 grade/due-date/submission fields), but LMS activity names copied verbatim put `(Graded)`/`(Ungraded)`/`Submission` in titles and 4 rows link to `mod/assign/view.php` (exact lines in §2 T-M8-03). Confirm that link titles count as "links only" under the M8 scope, or rule that assignment-module rows be excluded. |
| F-M8-05 | Test gap | The sesskey/token withholding branch (T-M8-05) was never triggered: no URL in either run carried a second query parameter. Source-verified only; needs a page with token-bearing links for runtime proof. |
| F-M8-06 | Transient site behaviour | In the COS 101 run, 4 of the 25 content fetches returned HTTP 504 and were reported as notes rather than data: `unknown (content links unavailable for Week 3: Overview of Operating Systems (PDF); HTTP 504 at https://lms.miva.university/mod/page/view.php)` (same for `Week 3: Basic Software Applications (PDF)`, `Week 3: Reflection Questions`, `Week 3: Summary`). Degradation is graceful (note, no invented URL, no crash). The all-courses run had no such notes, so this is site-side and run-dependent. |
| F-M8-07 | Observation | The one-level-deep expansion produced **0 child rows** in both runs: the all-courses run fetched 25 page items with HTTP success and still printed 0 rows of the `Parent > Child` shape, and the COS 101 run's successes likewise added none. This matches `docs/decisions.md` §M8 ("The inspected page body contained no document anchors", capture 2026-11-25), so the `parentTitle > title` formatting path has no live example yet and remains unverified in output. |
| F-M8-08 | Usability (NOT TESTED) | The course code must reach the process as ONE argument: `npm run course-content -- "COS 101"` worked. From source reading only (`process.argv.slice(2).find((arg) => arg !== "--")` takes the FIRST token, `get-course-content.ts:316`), an unquoted `npm run course-content COS 101` would likely become wantedCode `COS` and end in `Course COS was not found in the LMS dashboard course pages.` This was NOT executed — flagged for the PM, not asserted as a failure. |
| F-M8-09 | Method limit | T-M8-04 could not be proved by diffing each printed URL against a saved copy of the fetched HTML: `readPage` keeps its cache in memory and nothing under `specify/cache/` stores page HTML (only embedding models). Evidence used instead: source review, a 533/533 shape audit, and byte-identical CLI-vs-MCP output for COS 101. |
| F-M8-10 | Informational | One dashboard course has no course code in its heading and prints as `Course unknown \| Writing Course`; the rows themselves are unaffected. No code, no date and no grade is invented for it. |

## 4. Not done

- No write was attempted (`prepareTicket`/`submitTicket` untouched).
- No source file was edited; only this file and `docs/test-plan.md` (§16 + sign-off row) were written.
- `npm run build` / `dist/` freshness was not re-checked (typecheck only, per task item 7).
