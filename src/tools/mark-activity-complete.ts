/**
 * V2 Phase 3 — markActivityComplete: the first PERMITTED LMS write.
 *
 * Contract (grounded in this site's own code and live probes — never invented):
 *  - The course page's toggle button is
 *      button[data-action="toggle-manual-completion"]
 *    carrying data-cmid and data-toggletype ("manual:mark-done" | "manual:undo").
 *  - Its AMD handler (core/completion/completiontoggle, served through
 *    lib/requirejs.php) calls repository.toggleManualCompletion(cmid, completed):
 *
 *      POST <lms-origin>/lib/ajax/service.php?sesskey=<SESSKEY>&info=<method>
 *      Content-Type: application/json
 *      [{"index":0,
 *        "methodname":"core_completion_update_activity_completion_status_manually",
 *        "args":{"cmid":<cmid>,"completed":<bool>}}]
 *
 *  - Both endpoints named in the pivot brief were probed live on this install
 *    (Moodle 5.0): /course/togglecompletion.php -> 404 and
 *    /core_completion/api.php -> 404; only lib/ajax/service.php exists
 *    (HTTP 200, JSON). The `info` query parameter is required — without it
 *    every method name resolves to the same generic lookup error.
 *  - Safe probes confirmed dispatch without touching any record: a nonexistent
 *    cmid -> invalidrecordunknown; a non-integer cmid -> invalidparameter.
 *
 * Secrets (hard constraint 5): the sesskey travels in the URL query and is
 * NEVER printed or logged — printed URLs are origin+path only (originAndPath).
 *
 * PERMISSION GATE (two layers, per the pivot brief):
 *  1. opencode.jsonc: { "action": "school_markActivityComplete",
 *     "resource": "*", "effect": "ask" } — OpenCode prompts the user before
 *     this tool can run at all.
 *  2. The MCP tool description instructs the agent to obtain an explicit
 *     in-chat confirmation first, never to call it on its own initiative.
 *
 * VIEW TRIGGER FALLBACK (change request U2): activities configured for
 * automatic view-based completion refuse the manual method above. When
 * completed=true and Moodle answers with a JSON exception whose errorcode is
 * neither invalidrecordunknown nor invalidparameter (a bad cmid would only
 * 404 a view), the tool opens the activity's view URL once with the read
 * cache bypassed — exactly what a student's click does — so Moodle applies
 * its own view-based completion, and reports via: "view". The view URL is
 * optional (viewUrl); it defaults to /mod/page/view.php?id=<cmid> and must be
 * on a school host. After every successful write (manual or view) BOTH cache
 * tiers are dropped via invalidateReadCache() so the next read — e.g.
 * getVideoProgress — shows fresh state instead of a stale cached page.
 */
import {
  invalidateReadCache,
  isSchoolHost,
  lmsOrigin,
  moodleSesskey,
  postWithSession,
  readPage,
  SessionExpiredError,
} from "../auth/read.js";
import { originAndPath } from "../lib/config.js";

const METHOD = "core_completion_update_activity_completion_status_manually";

export interface CompletionResult {
  cmid: number;
  completed: boolean;
  /** HTTP status of the service call (Moodle answers 200 even on WS errors). */
  status: number;
  /** Server's JSON result, truncated; never contains the sesskey. */
  response: string;
  /** How the change was applied: "manual" toggle endpoint, or "view" trigger fallback (U2). */
  via?: "manual" | "view";
}

/**
 * cmid must be the activity's course-module id: a positive integer, the
 * `id=` value in the activity URL (e.g. /mod/page/view.php?id=20510).
 * Moodle's PARAM_INT bound (2^31-1) is enforced; anything else fails closed
 * BEFORE any request goes out.
 */
function parseCmid(raw: unknown): number {
  const s = String(raw ?? "").trim();
  if (!/^\d+$/.test(s)) {
    throw new Error(
      `cmid must be a positive integer — the id= value from the activity's URL ` +
        `(e.g. https://lms.miva.university/mod/page/view.php?id=20510). Got: ${JSON.stringify(s).slice(0, 60)}`,
    );
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 1 || n > 2_147_483_647) {
    throw new Error(`cmid out of range (1..2147483647): ${s.slice(0, 60)}`);
  }
  return n;
}

/** Moodle's own refusal, carrying the machine-readable errorcode (U2). */
class MoodleRefusalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "MoodleRefusalError";
    this.code = code;
  }
}

/** Parse the service response; throw Moodle's own error text on failure. */
function parseServiceResponse(status: number, text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    if (status >= 400) {
      throw new Error(`Completion service returned HTTP ${status} with a non-JSON body.`);
    }
    // Not JSON and not an HTTP error: report it as-is (truncated), never guess.
    return text.slice(0, 500);
  }
  const entry = Array.isArray(parsed) ? parsed[0] : parsed;
  if (entry && typeof entry === "object") {
    const obj = entry as { error?: boolean; exception?: { message?: string; errorcode?: string } };
    if (obj.error === true || obj.exception) {
      const code = obj.exception?.errorcode ?? "error";
      const msg = obj.exception?.message ?? "unknown server error";
      throw new MoodleRefusalError(code, `Moodle refused the completion change (${code}): ${msg}`);
    }
  }
  return JSON.stringify(entry ?? parsed).slice(0, 500);
}

/**
 * Absolute, school-host URL of the activity to OPEN when the manual toggle is
 * refused: the caller's viewUrl when given, else /mod/page/view.php?id=<cmid>
 * (Moodle's default page-module path — callers should pass the real href for
 * quiz/url/forum activities). Fails closed on anything off the school domain.
 */
function resolveViewUrl(viewUrl: string | undefined, cmid: number): string {
  const raw = viewUrl?.trim() || `${lmsOrigin()}/mod/page/view.php?id=${cmid}`;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`viewUrl must be an absolute URL. Got: ${raw.slice(0, 80)}`);
  }
  if (!isSchoolHost(u)) {
    throw new Error(
      `viewUrl must be on the school host (${new URL(lmsOrigin()).host}); refusing ${originAndPath(u)}.`,
    );
  }
  return u.toString();
}

/**
 * Mark one activity complete (or, with completed=false, undo that marking).
 * Read-only until the POST below; the ONLY mutating school call in the agent.
 * Throws SESSION_EXPIRED (same class as the read tools) when the session is
 * gone; throws Moodle's own message when the server refuses the change.
 *
 * U2: when the manual method is refused for a completion-CONFIG reason (any
 * errorcode except invalidrecordunknown/invalidparameter) and completed=true,
 * falls back to opening the activity's view URL with the cache bypassed —
 * Moodle then applies its own view-based completion. The result says which
 * path ran (via) and is honest: an opened view is reported as "triggered",
 * not as guaranteed completion (conditions needing an attempt or a reply are
 * NOT satisfied by viewing).
 */
export async function markActivityComplete(
  rawCmid: unknown,
  completed = true,
  viewUrl?: string,
): Promise<CompletionResult> {
  const cmid = parseCmid(rawCmid); // fails closed BEFORE touching the network
  const wantComplete = Boolean(completed);
  const sesskey = moodleSesskey();
  const endpoint = `${lmsOrigin()}/lib/ajax/service.php?sesskey=${sesskey}&info=${METHOD}`;
  const payload = JSON.stringify([
    { index: 0, methodname: METHOD, args: { cmid, completed: wantComplete } },
  ]);

  const res = await postWithSession(endpoint, payload, "application/json");

  let response: string;
  try {
    response = parseServiceResponse(res.status, res.text);
  } catch (err) {
    if (
      wantComplete &&
      err instanceof MoodleRefusalError &&
      err.code !== "invalidrecordunknown" &&
      err.code !== "invalidparameter"
    ) {
      // U2 view-trigger fallback: a plain GET of the activity page, cache
      // bypassed in BOTH tiers — the digital equivalent of the student
      // clicking the activity. Only completion-config refusals get here;
      // a bad cmid (invalidrecordunknown) or bad parameter would just 404.
      const target = resolveViewUrl(viewUrl, cmid);
      const view = await readPage(target, undefined, false, true);
      invalidateReadCache(); // the view may have changed state — never serve stale pages next
      const opened =
        view.status === 200
          ? `the activity view opened with HTTP ${view.status}`
          : `the activity view answered HTTP ${view.status} (this site's gateway is flaky — the request may still have been processed server-side)`;
      return {
        cmid,
        completed: wantComplete,
        status: res.status,
        response:
          `${err.message} The manual toggle is not allowed for this activity, so its view page was opened instead: ${opened}. ` +
          `Moodle records view-based completion automatically when the condition is "View"; other conditions (attempts, replies, feedback) are NOT satisfied by viewing — verify on the course page.`,
        via: "view",
      };
    }
    throw err; // bad cmid / bad parameter / transport error: report, never mask
  }

  invalidateReadCache(); // successful write — drop both cache tiers
  return { cmid, completed: wantComplete, status: res.status, response, via: "manual" };
}

/** Plain-text rendering shared by the MCP tool and the CLI. */
export function formatCompletion(result: CompletionResult): string {
  const lines: string[] = [];
  if (result.via === "view") {
    lines.push(
      `Activity cmid ${result.cmid}: manual toggle refused — handled via VIEW TRIGGER instead (the activity page was opened).`,
    );
    lines.push(`Manual endpoint: ${METHOD} (HTTP ${result.status}).`);
  } else {
    const action = result.completed ? "marked as COMPLETE" : "reverted to NOT complete";
    lines.push(`Activity cmid ${result.cmid} ${action}.`);
    lines.push(
      `Method: ${METHOD} (HTTP ${result.status}) at ${originAndPath(new URL(`${lmsOrigin()}/lib/ajax/service.php`))}.`,
    );
  }
  lines.push(`Server response: ${result.response}`);
  lines.push(`Read cache invalidated — the next course/video read reflects this change.`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CLI: npm run mark-complete -- <cmid> [--undo] [--view-url <url>]
// (running the CLI is itself the user's explicit instruction to write)
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const undo = args.includes("--undo");
  const vuIdx = args.indexOf("--view-url");
  let viewUrl: string | undefined;
  if (vuIdx >= 0) {
    viewUrl = args[vuIdx + 1];
    if (!viewUrl || viewUrl.startsWith("--")) {
      console.error("--view-url requires an absolute school URL");
      process.exit(1);
    }
  }
  const skip = new Set<number>();
  if (vuIdx >= 0) {
    skip.add(vuIdx);
    skip.add(vuIdx + 1);
  }
  const cmid = args.find((a, i) => a !== "--undo" && !skip.has(i));
  if (!cmid) {
    console.error("Usage: npm run mark-complete -- <cmid> [--undo] [--view-url <url>]");
    console.error("  cmid = the id= value in the activity's URL, e.g. 20510");
    process.exit(1);
  }
  const result = await markActivityComplete(cmid, !undo, viewUrl);
  process.stdout.write(`${formatCompletion(result)}\n`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  main().catch((err: unknown) => {
    if (err instanceof SessionExpiredError) {
      console.error(err.message);
      process.exit(3);
    }
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
