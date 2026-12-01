/**
 * MCP smoke test (PM final-build task 2026-11-24).
 *
 * Spawns the project-local MCP server over stdio exactly as opencode.jsonc
 * does (node + node_modules/tsx/dist/cli.mjs + src/mcp/server.ts), then:
 *   1. lists every exposed tool name;
 *   2. calls getCourseList (read only);
 *   3. calls getCourseContent (GET only): first with no code to see which courses the
 *      LMS dashboard actually carries, then again filtered on a code taken from that
 *      output. A code from getCourseList alone is NOT enough - the SIS registers courses
 *      the LMS dashboard does not list (observed 2026-11-26: SIS has GST 111 and STA 111,
 *      the dashboard lists only MTH 101, COS 101, PHY 107, GST 127 and one course whose
 *      heading carries no code), and the filtered call then correctly reports not-found;
 *   4. calls askDocs with a sample question (read only);
 *   5. calls prepareTicket with benign values (GET only, never posts);
 *   6. calls submitTicket with confirm NOT the literal yes, proving the gate
 *      cancels cleanly and deletes the pending state with NOTHING posted;
 *   7. calls sessionStatus (non-secret state only);
 *   8. calls markActivityComplete with a non-integer cmid (validation only,
 *      never a write);
 *   9. calls downloadMaterial with an off-school URL (validation only, no
 *      request, no local file).
 * It prints a plain-text PASS or FAIL summary and NEVER reaches the POST.
 * The one-time submission handle is used in memory only and never printed.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { PROJECT_ROOT } from "../src/lib/config.js";

// Tool calls load their modules lazily on first use; under heavy machine load
// that import step can exceed the SDK default request timeout, so every call
// here gets an explicit generous timeout. The unfiltered getCourseContent pass
// fetches a dashboard scan plus up to 25 page bodies, which measured ~10 minutes
// on this machine (see docs/m8-acceptance.md F-M8-02), so the budget is 15 min.
// This is a smoke-harness setting only; the MCP surface is unchanged.
const CALL_TIMEOUT_MS = 900_000;

const results: Array<{ step: string; pass: boolean; detail: string }> = [];
let rawHandle = ""; // in memory only; never printed

function record(step: string, pass: boolean, detail: string): void {
  results.push({ step, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} | ${step}${detail ? ` | ${detail}` : ""}`);
}

function textOf(res: { content?: unknown }): string {
  const content = res.content as Array<{ type: string; text?: string }> | undefined;
  return (content ?? []).map((c) => c.text ?? "").join("\n");
}

function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): ReturnType<Client["callTool"]> {
  return client.callTool({ name, arguments: args }, CallToolResultSchema, { timeout: CALL_TIMEOUT_MS });
}

// Same spawn command as opencode.jsonc mcp.servers.school (dist entry; see
// the comment there for why the compiled form is used instead of tsx).
const SERVER_COMMAND = { command: "node", args: ["dist/mcp/server.js"] } as const;

async function main(): Promise<void> {
  const client = new Client({ name: "mcp-smoke", version: "0.0.1" });
  const transport = new StdioClientTransport({
    command: SERVER_COMMAND.command,
    args: [...SERVER_COMMAND.args],
    cwd: PROJECT_ROOT,
  });
  await client.connect(transport);
  console.log("MCP smoke test: server spawned over stdio (same command array as opencode.jsonc).");

  // 1. tool listing
  const listed = await client.listTools();
  const names = listed.tools.map((t) => t.name).sort();
  const expected = [
    "askDocs",
    "downloadMaterial",
    "getCourseContent",
    "getCourseList",
    "getExamQr",
    "getExamSchedule",
    "getTicketHistory",
    "getVideoProgress",
    "markActivityComplete",
    "prepareTicket",
    "scrapePage",
    "sessionStatus",
    "submitTicket",
  ];
  console.log(`tools listed (${names.length}): ${names.join(", ")}`);
  record(
    "listTools",
    JSON.stringify(names) === JSON.stringify(expected),
    names.length === expected.length ? `all ${expected.length} school tools present` : "tool set mismatch",
  );

  // 2. getCourseList (read only). A tool error (e.g. a transient network
  // failure) must record a FAIL line, not crash the harness on JSON.parse.
  const listResult = await callTool(client, "getCourseList", {});
  const listText = textOf(listResult);
  const listIsError = (listResult as { isError?: boolean }).isError === true;
  if (listIsError) {
    record(
      "getCourseList",
      false,
      `returned an error: ${listText.split("\n")[0]?.slice(0, 200) ?? ""}`,
    );
  } else {
    const courses = JSON.parse(listText) as {
      courses?: Array<{ code?: unknown }>;
    };
    record(
      "getCourseList",
      Array.isArray(courses.courses) && courses.courses.length > 0,
      `${courses.courses?.length ?? 0} courses`,
    );
  }

  // 3. getCourseContent (read only). Two passes: the unfiltered run shows which
  // courses the live LMS dashboard carries; the filtered run proves the course-code
  // path returns exactly that one course.
  const allContent = await callTool(client, "getCourseContent", {});
  const allText = textOf(allContent);
  const allIsError = (allContent as { isError?: boolean }).isError === true;
  // Block headers are "Course <code> | <title>" or "Course unknown | <title>"; data rows
  // begin "Course Material: ..." and must not be counted as headers.
  const HEADER = /^Course (?:[A-Z]{2,4}\s?\d{3}|unknown) \|/gm;
  const blockCodes = [...allText.matchAll(/^Course ([A-Z]{2,4}\s?\d{3}) \|/gm)].map((m) => m[1]);
  const lmsCode = blockCodes[0];
  if (allIsError || !lmsCode) {
    // Tool error text is origin+path only (no query strings, no secrets), so it
    // is safe to surface here for diagnosis; truncated to keep the line short.
    const firstLine = allText.split("\n")[0]?.slice(0, 200) ?? "";
    record(
      "getCourseContent",
      false,
      allIsError
        ? `unfiltered run returned an error: ${firstLine}`
        : `unfiltered run produced no coded course block (${blockCodes.length} coded blocks)`,
    );
  } else {
    const one = await callTool(client, "getCourseContent", { courseCode: lmsCode });
    const oneText = textOf(one);
    const oneIsError = (one as { isError?: boolean }).isError === true;
    const oneHeaders = [...oneText.matchAll(HEADER)].map((m) => m[0]);
    record(
      "getCourseContent",
      !oneIsError && oneHeaders.length === 1 && oneHeaders[0] === `Course ${lmsCode} |`,
      oneIsError
        ? `course ${lmsCode} returned an error: ${oneText.split("\n")[0]?.slice(0, 200) ?? ""}`
        : `${oneHeaders.length} block header(s) for course ${lmsCode}; dashboard carries ${blockCodes.length} coded course(s)`,
    );
  }

  // 4. askDocs (read only)
  const askText = textOf(
    await callTool(client, "askDocs", { question: "how do I register for courses" }),
  );
  const hasCitation = /source: https:\/\//.test(askText) || /https:\/\//.test(askText);
  record("askDocs", askText.length > 0 && (hasCitation || askText.includes("I do not know")), hasCitation ? "answer with cited source URL" : "below-threshold fallback text");

  // 5. prepareTicket (GET only, never posts)
  const prepText = textOf(
    await callTool(client, "prepareTicket", {
      subject: "MiMo MCP smoke test",
      message: "Benign prepared request from the MCP smoke test. Not to be submitted.",
      category: "introduction_letter",
      requestType: "unofficial",
      purposes: ["personal_records"],
      recipientEmail: "qa-sample@example.com",
    }),
  );
  const handleMatch = prepText.match(/\b[0-9a-f]{64}\b/);
  rawHandle = handleMatch ? handleMatch[0] : "";
  record(
    "prepareTicket",
    prepText.includes("nothing has been submitted") && rawHandle !== "",
    handleMatch ? "field summary returned, one-time handle captured in memory only" : "summary or handle missing",
  );

  // 6. submitTicket with confirm NOT yes -> must cancel, delete pending, post nothing
  const submitText = textOf(
    await callTool(client, "submitTicket", {
      submissionHandle: rawHandle,
      confirm: "NOT yes",
    }),
  );
  const cancelled = submitText.includes("Nothing was submitted") || submitText.includes("CANCELLED");
  const pendingGone = !existsSync(join(PROJECT_ROOT, "pending-ticket.json"));
  record(
    "submitTicket (confirm NOT yes)",
    cancelled && pendingGone,
    cancelled && pendingGone
      ? "cancelled cleanly, pending state deleted, nothing posted"
      : `cancel evidence missing (cancelled=${cancelled}, pendingGone=${pendingGone})`,
  );

  // 7. sessionStatus (non-secret state)
  const statusText = textOf(await callTool(client, "sessionStatus", {}));
  console.log("sessionStatus output:");
  for (const line of statusText.split("\n")) console.log(`  ${line}`);
  record("sessionStatus", /logged in:/.test(statusText) && /pending ticket:/.test(statusText), "non-secret state returned");

  // 8. markActivityComplete — VALIDATION ONLY. The smoke must never perform a
  // real LMS write, so it feeds a non-integer cmid: the tool must reject it
  // with a clear message BEFORE any request leaves the process.
  const mcResult = await callTool(client, "markActivityComplete", { cmid: "not-a-number" });
  const mcText = textOf(mcResult);
  const mcIsError = (mcResult as { isError?: boolean }).isError === true;
  record(
    "markActivityComplete (invalid cmid)",
    mcIsError && /cmid/i.test(mcText),
    mcIsError
      ? "rejected the bad cmid before any request (no write attempted)"
      : `unexpectedly accepted or silently ignored the bad cmid: ${mcText.split("\n")[0]?.slice(0, 160) ?? ""}`,
  );

  // 9. downloadMaterial — VALIDATION ONLY: an off-school URL must be refused
  // before any request leaves the process (no network, no local file).
  const dlResult = await callTool(client, "downloadMaterial", { url: "https://example.com/file.pdf" });
  const dlText = textOf(dlResult);
  const dlIsError = (dlResult as { isError?: boolean }).isError === true;
  record(
    "downloadMaterial (off-school url)",
    dlIsError && /school domain/i.test(dlText),
    dlIsError
      ? "refused the off-school URL before any request (no download attempted)"
      : `unexpectedly accepted the off-school URL: ${dlText.split("\n")[0]?.slice(0, 160) ?? ""}`,
  );

  const allPass = results.every((r) => r.pass);
  console.log("");
  console.log(`SUMMARY: ${allPass ? "PASS" : "FAIL"} (${results.filter((r) => r.pass).length}/${results.length} steps passed). The POST path was never reached.`);
  await client.close();
  process.exit(allPass ? 0 : 1);
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
