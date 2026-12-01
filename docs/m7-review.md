# M7 Independent Review (read-only)

Date: 2026-11-25. Reviewer: build session, acting as independent reviewer for t24.
Scope: safety review plus usability review of the chat box milestone. Read-only: no
code changes, no subagent, no user session starts, no submitTicket with confirm yes,
no browser automation. Permitted runs used: plain HTTP GET to 127.0.0.1:4317 and one
node timing probe of dist/mcp/server.js. Checks already verified by the PM were not
repeated; this review spent effort on paths the PM could not look at.

## Findings table

| Item | Verdict | file:line | Note |
| --- | --- | --- | --- |
| 1. Permission button mapping | PASS | chat/app.js:84-85, chat/app.js:76, src/chat/server.ts:398-402, src/chat/server.ts:286-292 | Approve once maps to resolve("once"), Decline to resolve("reject") (app.js:84-85). The POST body carries exactly the payload.requestID of THAT card (app.js:76). The bridge hard-gates: if decision is not once and not reject it returns HTTP 400 (server.ts:398-400), else it calls permission.reply with that one requestID (server.ts:402). Exhaustive grep: permission.reply appears in project code only at server.ts:402; the string always appears only in comments (server.ts:32, server.ts:397). No path can send always. One card answers one request: buttons disable on first click (app.js:71-72); future requests get new requestIDs and the ask rule re-fires every time, so once can never cover a later request. Decline leaves the box usable: on a declined tool failure the bridge emits a friendly notice plus assistant-done (server.ts:286-292); the UI turns busy off on both (app.js:123-127, app.js:103-106). Live-proven twice during build: request, reject HTTP 200, notice, turn complete. |
| 2. Literal yes protocol | PASS | chat/app.js:158, chat/app.js:177, .opencode/agents/school-help.md:60-62, src/tools/submit-ticket.ts:118-126, src/tools/submit-ticket.ts:131-144, src/mcp/server.ts:310 | The only assignment to input.value is the clear at app.js:158; the only fetch to /message sits inside the user submit handler (app.js:177); index.html has no value attribute; no other programmatic send exists in chat/. The agent rule still requires the user to type the literal word yes with ok, continue, Yes, sure explicitly not approval (school-help.md:60-62). The three stops before the POST are intact in submit-ticket.ts: no pending state throws at 118-119; confirm must be the literal yes at 124-126 via isExactYes (line 84, exact lowercase compare); handle hash rejects at 131-133; field hash rejects at 142-144; the single POST exists only at 178. The M7 refactor kept this: resolveConfirmation (106-109) still ends in the same isExactYes, and the MCP layer passes confirm as String(args.confirm ?? "") with confirm required by the schema (src/mcp/server.ts:310, 236), so an omitted confirm becomes the empty string and cancels; it can never fall through to the interactive prompt over stdio. No weakening found. |
| 3. Scrubber coverage | PASS with residuals | src/chat/server.ts:73-80, src/chat/server.ts:338-341, src/chat/server.ts:373, startup console.log in the listen callback (see addendum for line drift) | Every SSE frame is produced by emit() and scrubbed (server.ts:77-80); the only other SSE write is the static connected constant (server.ts:373), which carries no data. Every HTTP JSON body, including error responses 400/404/500, goes through json() and is scrubbed (server.ts:338-341, 399, 409, 411). Server-side logs: at review time console.log existed only in the listen callback startup lines; after the PM's post-review EADDRINUSE handler (see addendum) the log calls are those startup lines plus fixed string messages in the new error path, still no message, tool or handle data; prompt text (381-389) and tool results are never logged; tool failures stringify to fixed notice strings only (276-293), never emitted raw. Persistence: the bridge writes only chat/.session-id (server.ts:128); there is no message history file and no history endpoint, so no stored chat egress; the transcript lives in the OpenCode service store, which the bridge never serves. The dev driver prints frames that were already scrubbed upstream. Mangling risk: course codes, dates and UUIDs are not 64 hex (UUIDs contain dashes), so legitimate content is effectively never mangled; a field hash being mangled is intended. Residuals, all non-blocking: (a) a 36-char learner_id UUID is not scrubbed if the agent quotes it, but it is the student's own id in their own box, not a credential; (b) if the handle format ever changed away from 64 hex the regex would miss it, mitigated by the frontmatter ban on repeating handles (school-help.md:57-65) as layer two; (c) a partial paraphrase of a handle would pass, but a partial is useless without the rest and without local pending state. No uncovered egress found in the bridge. |
| 4. MCP dist switch | PASS with stated failure mode | package.json (build script), tsconfig.json:8-15, opencode.jsonc:4-18, src/mcp/server.ts, scripts/mcp-smoke.ts (SERVER_COMMAND) | build is plain tsc; tsconfig includes src/**/*.ts with outDir dist, so one build compiles the whole source tree including the MCP server, tools, kb and lib. opencode.jsonc matches the V2 config docs shape (https://opencode.ai/v2/docs/config MCP section: type local with a command array; {env:} substitution and default_agent are documented there too), and runtime proof exists: the service logged mcp connected server=school tools=9 with this exact file. No tsx-specific code in src/mcp/server.ts (grep for tsx, import.meta, env, require: zero matches); the entry point change touched only the spawn command, so tool logic is identical, which the 6 of 6 smoke result supports. Freshness check at review time: newest MCP-path source 00:53, dist/mcp/server.js built 01:19, so dist is current. Timing probe: dist initialize answered in 5085 ms, well under the 30 s service connect timeout (earlier 12.9 s under load versus the 29 s tsx cold start), so the switch claim holds. FAILURE MODE: nothing regenerates dist automatically (no watch, no hook); mcp:smoke spawns the same dist/mcp/server.js, so it passes against a stale dist too, and check:m1 runs auth source through tsx, not dist. If the user edits a tool and forgets npm run build, the service (and /status, which also spawns dist at server.ts:138) silently keeps running the old build until rebuilt, and no existing guard catches it. The V2 config docs also expose mcp.timeout as an alternative lever if the dist approach is ever revisited. |
| 5. UI safety | PASS | chat/app.js:16, chat/app.js:26-36, chat/app.js:100, chat/index.html:27, src/chat/server.ts:271 | All text is inserted with textContent or createTextNode (app.js:16, 31, 48, 51, 54, 58, 66, 68, 100, 129, 36); grep for innerHTML, eval, Function, insertAdjacent finds only the comment at app.js:3. Links are created only for strings matching /^https?:\/\// (app.js:26-28), so a javascript: URL can never become an anchor; anchors get noreferrer noopener (app.js:33). Markdown image syntax stays literal text because rendering is textContent (app.js:100). index.html has a single script src tag and no inline handlers. No tool result reaches the browser: the tool frame carries one fixed generic sentence (server.ts:271), in fact not even a tool name, and tool success/failure payloads only trigger fixed notices (server.ts:276-293). The UI displays or requests no token: one plain text input, and /status returns the non-secret sessionStatus text (server.ts:169, 175). |
| 6. Session handling | PASS with analyzed residuals | src/chat/server.ts:51-52, src/chat/server.ts:94-100, src/chat/server.ts:111-129, src/chat/server.ts:214-326, src/chat/server.ts:387, src/tools/prepare-ticket.ts:146-149 | One session: SESSION_FILE and AGENT constants (server.ts:51-52); creation pins agent school-help and location.directory to PROJECT_ROOT (server.ts:123-126) so opencode.jsonc, the MCP server and default_agent apply; the in-flight memo guarantees exactly one session (server.ts:94-100). Bridge restart: the saved id is revalidated with session.get and a stale id silently falls through to a fresh session (server.ts:111-120), friendly, no crash. Service restart mid-conversation: the subscription catch emits a reconnect notice and re-subscribes after 1.5 s (server.ts:316-321) using the cached client (server.ts:93); if the service rotated its endpoint or auth across the restart the retry loop would need a bridge restart to heal, and sessions otherwise persist service side. This path was analyzed, not live-tested, because restarting the service is outside this review's permissions. Narrow startup edge: if the service were unreachable at first pump, ensureSession is called outside the inner try (server.ts:219) and could end the pump until a new /events connection arrives; Service.ensure starts the service itself, so this is unlikely. Two tabs against one bridge: /message fires prompts without a bridge-side queue (server.ts:387), so two tabs can interleave conversation into the one shared session, which is cosmetic confusion only; the pending ticket cannot be corrupted because a second prepare refuses while one exists (prepare-ticket.ts:146-149), submit still requires the matching handle and field hashes (submit-ticket.ts:131-144), and the M5 lock and queue reservation guard school access. Pending state is a single-user file, as noted by the PM. |
| 7. The two build fixes | PASS | src/chat/server.ts:286-292, opencode.jsonc:15-18, dist/mcp/server.js | Fix one: dist initialize answered 5085 ms in this review (12.9 s earlier under load) against the tsx cold start of 29 s and the service's 30 s connect timeout, so node dist/mcp/server.js is comfortably inside the limit and the original failure (service log: mcp connect failed, Request timed out) is explained and fixed. Fix two: after a reject the service aborts the step (observed finish error, Step interrupted, tool state error The user declined this tool call) and never sends session.idle, so the bridge detects /declined/i in the tool failure payload and emits both the friendly notice and assistant-done (server.ts:286-292); the UI re-enables on either (app.js:103-106, 123-127). Live-proven twice during build. In a multi-tool turn the frontmatter forces sequential tools (school-help.md:23) and the decline aborts the whole step, so no later tool in the turn can run orphaned; the V2 permissions docs add that reject clears every pending request in the session. Residual: if a decline landed exactly while the SSE subscription was down, the notice could be missed, but the reconnect notice loop (server.ts:319) itself re-enables the input within about 1.5 s, so the box self-heals. |
| 8. Usability | PASS with three rough edges | see rough edges below | SESSION_EXPIRED reaches the box as a friendly warn bubble telling the user to run npm run login (server.ts:278-281), which matches the PM's sanctioned personal-phase wording. Tool errors are never dumped raw: only fixed sentences leave the bridge (server.ts:276-293) and otherwise the agent phrases the failure in its own words. /status renders plain status lines (server.ts:199-202). Everything on screen is text; no images, no tables of art. Top three rough edges: (1) chat/app.js:51 and chat/app.js:54, the permission card shows raw identifiers The assistant wants to run: school_getCourseList and On: *, which is jargon for a non-technical user and could be mapped to friendly names; (2) chat/app.js:175 with no cancel or timeout anywhere, so a user who walks away from an unanswered permission card leaves the input disabled until they click a button, with no never mind control; (3) src/chat/server.ts:388, a prompt failure surfaces the raw err.message inside The assistant could not run that message, which can read technical. Cosmetic extra: model markdown asterisks appear literally in replies (chat/app.js:100), inherent to plain-text rendering. |
| 9. GO or NO-GO | GO | docs/m7-review.md (this file) | See the paragraph and watch list below. The write gate survived the UI with every layer intact and live-proven, no secret egress exists in the bridge, and the remaining items are usability polish plus one process reminder (npm run build after tool edits). |

## Overall verdict

PASS. Eight items PASS outright; item 4 carries a stated process failure mode (stale
dist is not guarded) and item 8 carries three named rough edges, none of which block a
personal-phase acceptance. No FAIL, no gate weakening, no uncovered secret egress.

## GO or NO-GO (item 9)

GO. The user can do the real acceptance conversation in the box now: the bridge is
running on 127.0.0.1:4317 with a fresh clean session, the gate is live-proven end to
end (ask, two buttons, one-time reply, declined turn re-enabling the box), the literal
yes protocol is intact at all three stops, and every egress is scrubbed or empty; the
PM should watch the list below during that conversation and treat the stale-dist
reminder as the one process rule going forward.

Watch list for the live acceptance:

1. Box opens at http://127.0.0.1:4317, the status line reaches Connected, and the first
   message takes a few seconds because the session and tools spin up on first use.
2. A real school question returns live data with honest unknowns and no JSON dumps or
   stack traces on screen.
3. When a ticket is prepared, the field summary in chat must NOT contain the
   submission handle, the field hash or the pending-ticket path (if one ever appears,
   it must render as [hidden]; if [hidden] shows, that is the scrub catching a leak).
4. The user types the literal word yes themselves; the box must never pre-fill it.
5. The permission card must appear with exactly two buttons, Approve once and Decline,
   and no third or always option anywhere.
6. Try Decline first on a real ask: the notice You declined that tool call must appear
   and the input must re-enable (the busy fix).
7. Only then Approve once while the PM watches: exactly one POST, then a success
   confirmation that lists the new ticket; anything cancelled or rejected must say so
   and claim no success.
8. /status shows logged in, docker reachable, pending ticket and the canary last
   result, all in plain lines.
9. If the login has expired, the box must show the friendly npm run login notice and
   no further school calls should be attempted until re-login.
10. After acceptance, remember the one process rule: run npm run build after any edit
    to src tools, because nothing regenerates dist automatically and mcp:smoke would
    still pass against a stale build.

## Addendum (post-review PM change, 2026-11-25)

After this review was delivered, the PM edited src/chat/server.ts only: a
server.on("error") handler (server.ts:427-456) so an EADDRINUSE on the box port
probes the front page for the title marker (server.ts:435-438), prints a friendly
line and exits 0 if the holder is our own box (server.ts:439-442), or prints one
line and exits 1 if a foreign program holds the port (server.ts:444-449); plus an
extracted openBrowser helper (server.ts:415-424) shared by the listen success path
(server.ts:463) and the reuse path (server.ts:440). Motivation: a raw EADDRINUSE
stack trace reached the user when a leftover bridge held port 4317.

Re-verification of this review after that change:

- Item 1 citations re-checked and unchanged: the gate decision check is still
  server.ts:398, the single permission.reply is still server.ts:402, and the
  declined notice is still server.ts:289. The listen callback behavior the review
  approved is unchanged; only the error path is new.
- Item 3 citation drifted because of the edit (console.log now also exists in the
  new error path) and was refreshed in the table above; the conclusion is unchanged
  because the new log calls print fixed strings only, no message, tool or handle
  data.
- One problem found, flagged to the PM: the copy at server.ts:444 says "run again
  and we will pick a different port", but no different-port logic exists anywhere;
  PORT is fixed (CHAT_PORT or 4317), so running again hits the same port and shows
  the same line. The message promises behavior the program does not have. Suggested
  wording would drop the second clause (the catch path at server.ts:448 already
  does this correctly with "Close it and run npm run chat again"). This is wording
  only: the exit codes, the localhost probe and the no-stack-trace behavior are all
  correct, so no verdict change.
