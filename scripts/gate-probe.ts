/**
 * M7 gate probe (verification only): creates ONE throwaway chat session that
 * carries an extra session-level permission rule with effect "ask" on a READ
 * tool (school_getCourseList), then writes the session id to chat/.session-id
 * so the chat bridge reuses it.
 *
 * WHY: the write gate (school_submitTicket ask) can only be observed live when
 * a real submission is attempted, which the M5 ruling reserves for the PM
 * watching the user type literal yes. This probe proves the SAME machinery
 * (permission.asked event -> bridge SSE -> two-button reply -> permission.replied
 * -> tool denied) through the identical code path, using a read tool so the
 * risk is zero: the tool only lists courses, and the probe session always gets
 * rejected.
 *
 * After the probe: delete chat/.session-id (and stop the bridge first) so the
 * next bridge start creates a clean session without the extra rule.
 *
 * Session id is written to a file only; it is never printed or logged.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import { PROJECT_ROOT } from "../src/lib/config.js";

async function main(): Promise<void> {
  const endpoint = await Service.ensure();
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
  const session = await (client as any).session.create({
    agent: "school-help",
    location: { directory: PROJECT_ROOT },
    permissions: [{ action: "school_getCourseList", resource: "*", effect: "ask" }],
  });
  if (!session?.id) {
    console.error("GATE PROBE: session.create returned no id");
    process.exit(1);
  }
  writeFileSync(join(PROJECT_ROOT, "chat", ".session-id"), String(session.id), "utf8");
  console.log("GATE PROBE: throwaway session created with an ask rule on school_getCourseList.");
  console.log("GATE PROBE: session id written to chat/.session-id (never printed).");
}

void main();
