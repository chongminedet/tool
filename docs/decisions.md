# School Help Agent — Authoritative Build Decisions

Status: consolidated build plan, 2026-11-22; OpenCode architecture revision, 2026-11-24; local-store
(V2) revision, 2026-11-27. This document originally combined `stack-research.md` with the accepted
corrections in `stack-research-review.md`; both research records — and the other V1-era briefs,
messages, and reviews — were moved to `.archive-v1/` in the 2026-11-27 reset because they describe
the abandoned V1 stack. Package versions below were current when checked and should be pinned
deliberately rather than silently upgraded.

**Explicit deviation from the original brief:** the chat/tool-calling layer is now OpenCode V2 itself—a
project custom agent plus an in-project stdio MCP server—instead of Vercel AI SDK and a direct Anthropic
API key. This uses the models already available on the user's OpenCode plan and requires no external
chat-provider account. Embeddings are local-first for the same account constraint. Everything else stays
per the brief and the accepted stack review.

All agent output is plain text. No screenshots, images, terminal graphics, generic browser agent, or
vision model are in scope. QR information is described in words. Sample HTML, the real school URL and
login path, and user credentials remain inputs—not assumptions.

## Decisions at a glance

| Area | Final decision |
|---|---|
| Brain / CLI | OpenCode V2 custom primary agent + in-project local stdio MCP server; no external chat API key |
| Embeddings | Local MiniLM first; OpenAI `text-embedding-3-small` and `voyage-4-lite` reserved only as optional future alternatives |
| Vector database | Embedded LanceDB `.data/vectors.lance` (table `doc_chunks`) + SQLite metadata `.data/app.sqlite`; exact cosine search, no ANN index — no Docker, no Postgres |
| PDF parsing | `unpdf@2.2.1` chosen, text/metadata/links only; detect scanned PDFs but do not add OCR — NOT installed yet, deferred in `src/kb/crawl.ts` until a real PDF URL appears |
| Cookies/fetch | Playwright only for headed login; manual cookie serialization, exact login UA reuse, undici `redirect: "manual"`, then fetch + cheerio |
| Scheduling | Daily Windows tasks with explicit working directories and `StartWhenAvailable`; no overlapping school-site work across processes |
| HTTP serialization | One error-isolated promise-tail queue, plus an inter-process lock when another process could access the school account |

## 1. OpenCode brain and MCP tools

**Use OpenCode V2 as both the CLI and the agent runtime.** The user starts OpenCode in this project
directory and talks to a project-specific primary agent; there is no separate chat CLI, Vercel AI SDK
dependency, Anthropic SDK dependency, or external LLM API key. Leave the agent's model unset so the
session uses a model already available on the user's OpenCode plan. The architecture has two parts:
a Markdown agent containing the rules and a TypeScript local MCP server containing deterministic school
operations. ([OpenCode V2 agents](https://opencode.ai/v2/docs/agents), [V2 configuration](https://opencode.ai/v2/docs/config))

### Custom project agent

Define `.opencode/agents/school-help.md`. Its V2 Markdown frontmatter uses `description`, `mode:
primary`, a positive `steps` budget, and ordered `permissions`; the Markdown body is the system prompt.
Do not use legacy `permission`, `tools`, `prompt`, or `maxSteps` fields. In project `opencode.jsonc`,
set `$schema` to `https://opencode.ai/config.json` and `default_agent` to `school-help` so new sessions
select it by default. Existing sessions retain their selected agent. ([V2 agent files and options](https://opencode.ai/v2/docs/agents))

The agent instructions must carry every hard constraint, not merely describe general helpfulness:

- Plain text only: no images, screenshots, terminal graphics, or vision calls; exam QR output describes
  location, validity window, and failure states in words.
- Cite a source URL for every documentation answer. Below the retrieval threshold, say “I don't know,”
  provide the relevant page and the MIVA contacts from `docs/kb-seed-list.md`, and never invent a
  deadline, fee, selector, or rule.
- Never auto-submit a write. Call `prepareTicket` first and show its exact field/value summary. Call
  `submitTicket` only after the user has typed the literal word `yes` in the conversation; anything else
  leaves the submission unposted.
- Call school tools sequentially, never in parallel. Treat the MCP server's queue—not model behavior—as
  the serialization boundary.
- Use selectors only from `src/selectors.ts` after confirmation against real attached HTML/JSON. Do not
  invent selectors from similar pages.
- Use Playwright only for the headed login flow and disclosed, proven JavaScript escalation. Never log
  passwords, cookies, storage-state contents, API credentials, or one-time ticket tokens.

### Project-local stdio MCP server

Implement one in-project TypeScript MCP server and register it in `opencode.jsonc` under the exact V2
path `mcp.servers.school`. Its required fields are `type: "local"` and `command`, where `command` is an
array containing the pinned local tsx/node executable followed by arguments for the TypeScript server
entry point—not a shell command string. Set `cwd` to the project directory (the workspace is also the
default), and pass any process variables through the `environment` object using `{env:NAME}`
substitution. Set `codemode: false` so the school tools remain on the provider's native tool list and
have straightforward permission names. OpenCode starts the process over stdio automatically.
([V2 local MCP configuration](https://opencode.ai/v2/docs/mcp-servers))

Expose only the school-specific surface:

- Login-state management: start the one-time headed login, save/reload restricted storage state, report
  non-secret session status, and require re-login on expiry.
- `getVideoProgress(courseId)`, `getExamSchedule()`, `getExamQr(examId)`, `getTicketHistory()`,
  `getCourseList()`, and `askDocs(question)`. Tool code fetches/parses/counts; the model phrases results.
  `getExamQr` returns words only, and `askDocs` returns retrieved chunks with source URLs and scores.
- `prepareTicket` and `submitTicket` as separate write stages. The MCP server owns all cookie handling,
  selectors, the ten-minute read cache, the promise queue, pending-ticket state, and inter-process lock
  coordination; these details are not delegated to the model.

### Two-step write gate and OpenCode permissions

`prepareTicket` performs the form GET and parses all hidden inputs including CSRF but never POSTs. It
returns the exact field/value summary and a short-lived, single-use token bound to the normalized field
values, CSRF/form generation, login session, and pending queue reservation. Expiry, session loss, form
changes, cancellation, or a second submission invalidates the pending state.

`submitTicket` requires that valid token plus an exact confirmation argument of `yes`. The agent may
supply that argument only after seeing the user type `yes`; it must not infer approval from “ok,”
“continue,” or a prior request. The server revalidates the token and unchanged fields before POST, then
re-GETs and confirms the ticket appears before claiming success. The pending queue reservation is held
between prepare and submit/cancel/expiry so unrelated school requests cannot interleave.

V2 permissions support MCP actions named `<server>_<tool>` with `allow`, `ask`, or `deny`, and the last
matching rule wins. Add an agent-specific rule for action `school_submitTicket`, resource `*`, effect
`ask`. This gives a real OpenCode approval prompt in addition to the token and literal-yes protocol.
The user must choose **Allow once**, never **Allow always**, so each submission prompts again. If the
permission is rejected or the token/confirmation is invalid, no POST occurs. The MCP server cannot read
the chat to prove who typed `yes`, so the OpenCode approval and server-side token checks are required
enforcement layers rather than optional decorations. ([V2 MCP tool names and permissions](https://opencode.ai/v2/docs/mcp-servers#permissions), [V2 permission rules and approvals](https://opencode.ai/v2/docs/permissions))

The V2 agents documentation exposes `steps` but no `toolCallConcurrency` setting. Do not copy the old AI
SDK setting or invent an OpenCode field. If the installed V2 release later documents a tool-concurrency
limit, set it to one; regardless, the MCP-owned queue remains mandatory.

## 2. Embeddings

**Default: local `@huggingface/transformers@4.3.2` with `Xenova/all-MiniLM-L6-v2`.** This is the
primary design, not merely a fallback, because the user cannot create provider accounts. Use the
feature-extraction pipeline with mean pooling and normalization, producing 384 dimensions. Keep local
chunks at roughly 400 tokens or fewer so retrieval input stays comfortably below the model/tokenizer
limit. The first model download requires network access; subsequent inference is local and has no
per-token fee. ([npm: transformers.js](https://registry.npmjs.org/@huggingface%2Ftransformers/latest), [official MiniLM pipeline example](https://huggingface.co/docs/transformers.js/v3.8.1/api/pipelines#pipelines.FeatureExtractionPipeline), [tokenizer configuration](https://huggingface.co/Xenova/all-MiniLM-L6-v2/raw/main/tokenizer_config.json))

**Optional future alternative: OpenAI `text-embedding-3-small`, 1536 dimensions.** It costs $0.02 per
million input tokens and supports an optional reduced-dimensions parameter, but it is not required or
expected under the current account constraint. Use the same model for document chunks and queries if it
ever becomes available. ([OpenAI model and pricing](https://developers.openai.com/api/docs/models/text-embedding-3-small), [OpenAI embeddings guide](https://developers.openai.com/api/docs/guides/embeddings))

**Optional future alternative: `voyage-4-lite`, 1024 dimensions by default.** It is likewise not
required under the current account constraint. If ever selected, use `input_type` consistently for
documents versus queries. Standard-endpoint usage has the first 200M tokens free per account and then
costs $0.02/M tokens. The free allowance does **not** apply to Batch API calls; do not choose Batch on
the assumption that it is free. Voyage 4 is current; Voyage 3.x is previous-generation. Anthropic
still provides no first-party embedding model. ([Voyage pricing](https://docs.voyageai.com/docs/pricing), [Voyage embeddings](https://docs.voyageai.com/docs/embeddings), [Anthropic embeddings guidance](https://platform.claude.com/docs/en/build-with-claude/embeddings))

Select exactly one provider per deployment through configuration. Store the model identity with the
index metadata or rows, and never mix vector spaces. A provider, model, or dimension change requires a
new compatible schema/table and a full corpus re-embed before queries resume. `content_hash` may skip
unchanged chunks only within the same model configuration.

## 3. Local vector store: LanceDB + SQLite (V2 — no Docker, no Postgres)

**V2 replaced the original PostgreSQL/pgvector-on-Docker plan with two embedded stores that live
in `.data/` (gitignored) and need zero setup.** `src/lib/data.ts` states it plainly: "No Docker,
no Postgres, no external services."

- `.data/vectors.lance` — LanceDB table `doc_chunks` (chunk text, source URL, embedding) via
  `@lancedb/lancedb`, pinned `^0.41.0` in `package.json`.
- `.data/app.sqlite` — SQLite via `better-sqlite3`, pinned `^13.2.0`, table `kb_index_meta`
  recording the embedding model and dimension that produced the index.

Queries run an exact cosine search (`.distanceType("cosine")` in `src/kb/ask.ts`) with a validated
similarity threshold (cosine similarity = 1 − cosine distance), and `askDocs` returns top chunks
with their source URLs and scores. Below threshold, say "I don't know" and supply the relevant
page and department contact rather than guessing. No ANN index is needed at this corpus size; add
one only if measurements ever justify approximate search. Binding rule 9 is unchanged: index and
query FAIL CLOSED when the configured model or dimension differs from what the index holds, so
two vector spaces are never mixed. The Docker image pinning, port publishing, and digest guidance
that originally lived in this section were removed in the 2026-11-27 reset (see `.archive-v1/`).

## 4. PDF text extraction

**Status (2026-11-27): chosen but intentionally NOT installed yet.** There is no real PDF URL in
the seed list yet, so `src/kb/crawl.ts` carries a TODO to add `unpdf@2.2.1` extraction when one
appears. Do not treat its absence as a defect and do not install it speculatively.

**Use `unpdf@2.2.1`.** It is actively maintained, TypeScript-friendly, ESM-only, and requires Node
24+, matching the runtime baseline. Its bundled PDF.js build supports text extraction without a native
canvas dependency. Parse a document once, then reuse it for text, links, and metadata.
([npm: unpdf](https://registry.npmjs.org/unpdf/latest), [unpdf v2 requirements](https://github.com/unjs/unpdf/releases/tag/v2.0.0), [unpdf README](https://github.com/unjs/unpdf/))

Use page inspection to identify image-only or low-text PDFs and record them as scanned/unreadable; do
not embed garbage text or invoke OCR/vision. Keep the existing no-image-output constraint. Limit page
counts and image sizes and enforce extraction timeouts as defensive handling for untrusted PDFs.

`pdf-parse@2.4.5` is a valid maintained alternative, but it brings `pdfjs-dist` and
`@napi-rs/canvas`; it is not needed in the selected build. ([npm: pdf-parse](https://registry.npmjs.org/pdf-parse/2.4.5))

## 5. Playwright storage state, cookies, and fetch

Use Playwright once for a headed interactive login. Save storage state only after login completes and
any session-ID rotation has occurred. Restrict `auth.json` to the current Windows user, gitignore it,
and never log its cookies, local storage, passwords, or file contents. Capture the exact desktop
`navigator.userAgent` from that browser and reuse it for fetch; do not hardcode a moving Chrome
version. Later reads use fetch + cheerio, escalating to a live page only when JavaScript necessity is
proven and disclosed. ([Playwright storage state](https://playwright.dev/docs/api/class-browsercontext#browser-context-storage-state))

Build the `Cookie` header independently for every target URL:

- Treat a host-only cookie as exact-host only. Only a domain cookie may domain-match subdomains; do
  not apply an unconditional suffix rule after stripping a leading dot.
- Apply RFC path-match rules, HTTPS-only handling for Secure cookies, and expiry checks. Session
  cookies persisted in storage state remain usable until the server expires them.
- Preserve cookies with the same name but different domain/path scopes; never deduplicate by name
  alone. Serialize longer paths before shorter paths, then test any same-name `PHPSESSID` behavior
  against the real site.
- Send only `name=value` pairs, without cookie attributes or re-encoding. Recompute the header on
  every redirect hop and never forward school credentials to another host.
- Handle a replacement `PHPSESSID` from `Set-Cookie` without logging it and persist rotation securely
  when required. ([RFC 6265](https://www.rfc-editor.org/rfc/rfc6265))

Set `redirect: "manual"` on every school request. Undici returns the actual 301/302/303/307/308
response, not an opaque browser response, so `Location` is readable. Resolve it against the current
URL. A redirect to a known login path throws `SESSION_EXPIRED` and triggers the headed re-login flow;
other allowed hops proceed serially with freshly scoped cookies. ([undici manual redirect](https://undici.nodejs.org/#/specification-compliance?id=manual-redirect))

## 6. Windows scheduling

Create separate daily tasks for the video snapshot and canary, with snapshot before canary. Use the
Task Scheduler PowerShell cmdlets with an explicit working directory, or `schtasks /SC DAILY` invoking
a small wrapper that changes directory, runs the Node/tsx entry point, propagates its exit code, and
writes secret-free logs. Scheduled processes must load configuration from the intended project path,
not an inherited interactive shell. ([schtasks create](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/schtasks-create))

Enable `StartWhenAvailable` so a run missed during sleep or shutdown starts after the machine becomes
available. `WakeToRun` is optional and must not be relied upon on Modern Standby laptops. Prefer a
time when the laptop is normally awake. Test each task manually and inspect its last result. The
canary must exit non-zero and print a selector/field-count diff when fingerprints change; the nightly
script, not Task Scheduler, owns Monday-local week boundaries and snapshot filenames. ([Task Scheduler settings](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset?view=win11-ps))

Scheduled jobs must not overlap each other or an interactive CLI session that could use the same
school account; the process-local promise queue cannot enforce this by itself.

## 7. Single promise queue

The MCP server owns one module-level, chained-promise-tail queue with rejection isolation: each job
starts after the previous settles, a failed job still rejects its own caller, and the tail is restored
to a fulfilled state so later jobs continue. All school-site HTTP work goes through this queue,
regardless of how OpenCode schedules tool calls; never use `Promise.all` across school pages. Put the
ten-minute read cache in front of the queue.

This protects against PHP's default session-file lock and against read/modify/write races, CSRF
rotation, and session clobbering in bespoke handlers. PHP itself documents that only one script may
operate on a locked session at a time. ([PHP session locking](https://www.php.net/manual/en/function.session-write-close.php))

A redirect chain may use one composite queue job. `prepareTicket` must acquire a queue reservation that
is held across the two MCP calls until submission, cancellation, or token expiry; `submitTicket` uses
that same reservation for POST and confirmation re-GET. Unrelated work cannot interleave between form
GET, CSRF capture, user approval, and confirmation. The queue is only process-local; cross-process
exclusion is a separate requirement.

**PM ruling 2026-11-24 (review item 1d): documented exception for the headed login flow.**
`src/auth/login-once.ts` does not route through the queue, and it is accepted as-is. Reasons: (a) its
navigations are a single Playwright page with fully awaited sequential steps, so no in-process
concurrency exists to serialize; (b) the queue is process-local, so it could never protect the login
process against a concurrent reader in another process anyway — only a cross-process lock can, and that
mechanism is separately required by binding rule 7; (c) before M1 login completes no other process has
valid cookies to collide with. The requirement is therefore satisfied where it has effect: every
fetch-based school read routes through the queue. A cross-process lock over school-account access
becomes **mandatory before any scheduled task exists (M6) and before M5's ticket writes**, not before
M1's single interactive login.

## Binding implementation rules

1. **Runtime baseline:** use Node 24 or newer and ESM throughout for the local MCP server and tools;
   this satisfies unpdf 2 and the local embeddings stack. Do not claim Node 22 compatibility for the
   completed application.
2. **Three-layer serialization:** instruct the custom OpenCode agent to call school tools sequentially;
   set OpenCode tool-call concurrency to one only if the installed V2 release documents such a setting
   (the current V2 docs do not); and enforce the single MCP-server-owned promise queue regardless of
   client behavior. The queue, not a prompt or an invented config field, is the correctness boundary.
3. **Local-store pinning policy (V2):** there is no Docker image to pin — the stores are embedded
   libraries pinned in `package.json` (`@lancedb/lancedb`, `better-sqlite3`). Upgrade them only
   deliberately, then re-run the KB index and the canary checks; a provider/model/dimension change
   still requires the fail-closed rebuild in rule 9.
4. **Voyage billing rule:** use the standard embeddings endpoint for the free-allowance design. Never
   assume Batch API calls are free or deduct from that allowance.
5. **Cookie scope rule:** branch explicitly between exact-host matching for host-only cookies and
   domain matching for domain cookies. Never suffix-match every cookie after stripping its dot.
6. **Cookie identity/order rule:** preserve same-name cookies with distinct domain/path scopes and
   sort longer paths first; do not deduplicate by name. Validate duplicate-session-cookie behavior on
   the real site.
7. **Cross-process exclusion:** prevent canary/snapshot tasks from overlapping each other or the CLI,
   using non-overlapping schedules only if overlap is impossible by design; otherwise use an
   inter-process lock around school-account access. A JavaScript promise tail is insufficient across
   processes.
8. **Atomic two-step ticket writes:** `prepareTicket` acquires one queue reservation for form GET,
   hidden-input/CSRF capture, exact summary, and one-time token creation. Hold it across the user pause;
   `submitTicket` requires the valid token, literal `yes`, and OpenCode `ask` approval before POST and
   confirmation re-GET. No unrelated job may enter until submission, cancellation, or expiry.
9. **Embedding mismatch rule:** fail closed if configured provider/model/dimensions differ from the
   index metadata. Never query mixed vectors and never silently switch fallback providers; rebuild a
   compatible table with a full re-embed first.
10. **Write and secret safety:** no write occurs without the literal `yes`; no password, cookie,
    storage-state content, or API credential may appear in logs, task output, diffs, or research.

## Proposed environment variables

Names and purposes only; values belong in the user's private, gitignored configuration. No `.env` file
is created by this document.

| Variable | Purpose |
|---|---|
| `BASE_URL` | Canonical school-site origin used to resolve page paths and constrain cookie/redirect scope |
| `LOGIN_PATH` | Site-specific login path used for headed login and `SESSION_EXPIRED` detection |
| `MCP_LOG_LEVEL` | Secret-free logging verbosity for the local school MCP process |
| `TICKET_TOKEN_TTL_SECONDS` | Short expiry for pending one-time ticket tokens and their queue reservations |
| `EMBEDDING_PROVIDER` | Selects the local embedding adapter by default, or an optional future hosted adapter |
| `EMBEDDING_MODEL` | Exact embedding model identifier recorded in index metadata |
| `EMBEDDING_DIM` | Expected vector width, checked against both responses and the active schema |
| `OPENAI_API_KEY` | Reserved optional future credential only if the OpenAI embedding adapter becomes available; not required now |
| `VOYAGE_API_KEY` | Reserved optional future credential only if the Voyage adapter becomes available; not required now |
| `VOYAGE_BASE_URL` | Reserved optional future selector for an Atlas or legacy Voyage endpoint |
| `EMBEDDING_CACHE_DIR` | Project-local cache for downloaded local-model artifacts |
| `DATA_DIR` | Project-local data root for the V2 stores (`.data/`: LanceDB vectors + SQLite metadata); no Postgres/Docker variable exists in V2 |
| `AUTH_STATE_PATH` | Location of the restricted, gitignored Playwright storage-state file |
| `SNAPSHOT_DIR` | Root for nightly completed-video snapshots and fallback diffs |
| `LOG_DIR` | Destination for secret-free scheduled-task and canary logs |
| `READ_CACHE_TTL_SECONDS` | Duration for the read cache in front of the HTTP queue |

## Validation still required

Confirm every selector from real attached HTML and store selectors centrally. Validate real login and
redirect behavior, duplicate cookies, session rotation, PDF quality, retrieval thresholds, and actual
query latency with school-provided samples. Do not infer deadlines, contacts, selectors, or success
from placeholders. Canary fingerprints and scheduled-task behavior must be tested on the target laptop.

## M8. Course materials and links

The user requested access to course work and documents through real LMS links. The scope is
DOCUMENTS AND LINKS ONLY: no assignments, due dates, grades, or submissions. The tool returns
plain-text rows with the item title, type, and an href actually observed in fetched LMS HTML; it
never constructs or guesses a URL. Page-body PDF/file hrefs may be included one level deep and are
labeled with their parent item title. At most 25 page-content fetches are allowed per run; when the
cap is reached, the output must say so.

Reuse the verified M1/M2 dashboard course links, course headings, activity rows, activity names,
activity links, and accesshide suffix entries in src/selectors.ts. New selectors captured or
confirmed 2026-11-25: lms.pageContentBody (`div[role='main'] .generalbox .no-overflow`) and
lms.pageContentLink (`a[href]`), checked against authenticated page HTML; the M2 page fixture was
captured 2026-11-24. The inspected page body contained no document anchors. Any further selector or
href rule must be recorded in src/selectors.ts only after confirming it in a real HTML capture, with
its capture date and provenance recorded here.
