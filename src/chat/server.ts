/**
 * M7 chat bridge (PM M7 task 2026-11-25): a tiny Node HTTP server that serves
 * the plain chat UI and bridges it to the OpenCode background service through
 * @opencode/client. Bound to all interfaces for LAN access (owner decision
 * 2026-12-01); there is no authentication — expose only on a trusted network.
 *
 * The brain does NOT change: the OpenCode service runs the school-help agent
 * with the existing MCP tools and gates. This bridge never calls the school
 * site directly; every school access goes through the existing tools.
 *
 * CLIENT API USED (exact methods, from https://opencode.ai/v2/docs/build/client
 * and https://opencode.ai/v2/docs/api, verified against the generated types of
 * @opencode/client 2.4.1):
 *  - Service.ensure() / Service.headers(endpoint)  (@opencode/client/service;
 *    client guide "Local background service") — discover or start the local
 *    background service and get its auth headers;
 *  - OpenCode.make({ baseUrl, headers })           (client guide "Create a client");
 *  - client.session.create({ agent, location })    (API ref post /api/session;
 *    SessionCreateInput carries agent and location.directory);
 *  - client.session.get({ sessionID })             (API ref get /api/session/{sessionID};
 *    used only to validate a reused session);
 *  - client.session.prompt({ sessionID, text })    (API ref post /api/session/{sessionID}/prompt);
 *  - client.event.subscribe({ types })             (client guide "Stream events";
 *    async iterable, live-only with no replay, server.connected resync marker);
 *  - client.permission.list({ sessionID })         (API ref get /api/session/{sessionID}/permission);
 *  - client.permission.reply({ sessionID, requestID, decision })
 *    (API ref post /api/session/{sessionID}/permission/{requestID}/reply;
 *    PermissionReplyInput.decision is "once" | "always" | "reject").
 *
 * THE WRITE GATE (critical): a school_submitTicket permission request arrives
 * as a `permission.asked` event and is rendered in the box as two buttons.
 * "Approve once" sends decision "once" for THAT request only; "Decline" sends
 * "reject". The value "always" is NEVER sent anywhere in this codebase. The
 * literal-yes protocol additionally stays mandatory in the agent instructions
 * and in the submitTicket tool; this bridge never auto-fills or scripts a yes.
 *
 * Secrets: nothing here logs or serves cookies, JWTs, tokens or submission
 * handles; OpenCode service auth headers are used only on requests to the
 * local service and are never echoed to the browser.
 */
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import { PROJECT_ROOT } from "../lib/config.js";

const PORT = Number.parseInt(process.env.CHAT_PORT ?? "4317", 10);
// LAN exposure (owner decision 2026-12-01): bind to all interfaces so people on
// the same network can open http://<LAN-IP>:<PORT>. There is NO authentication
// on this server and it drives one shared school session — expose only on a
// trusted network. The censored copy keeps its own localhost bind.
const BIND = "0.0.0.0";
const LOCAL_URL_HOST = "127.0.0.1"; // self-probe + printed URL always use loopback
const CHAT_DIR = join(PROJECT_ROOT, "chat");
const SESSION_FILE = join(CHAT_DIR, ".session-id");
const AGENT = "school-help";

type ServerEvent =
  | { type: "assistant-delta"; text: string }
  | { type: "assistant-done" }
  | { type: "tool-status"; text: string }
  | { type: "permission"; requestID: string; action: string; resources: string[]; message: string }
  | { type: "permission-resolved"; requestID: string; reply: string }
  | { type: "notice"; text: string }
  | { type: "status"; text: string };

const clients = new Set<ServerResponse>();

// M7 no-secrets constraint: every payload that leaves this bridge toward a
// browser (or the test driver) is scrubbed of handle-like values first. Any
// 64-hex string (submission handles, sha256 field/token hashes) is replaced
// before serialization. Applied at the single egress points: emit() for SSE
// and json() for every HTTP response body.
const HANDLE_LIKE = /\b[0-9a-f]{64}\b/g;
const SCRUBBED = "[hidden]";

function scrubJson(value: unknown): string {
  return JSON.stringify(value).replace(HANDLE_LIKE, SCRUBBED);
}

function emit(event: ServerEvent): void {
  const payload = `data: ${scrubJson(event)}\n\n`;
  for (const res of clients) res.write(payload);
}

// --------------------------------------------------------------------------
// OpenCode service + session (one session with the school-help agent, in this
// project directory so opencode.jsonc, the MCP server and the agent apply).
// --------------------------------------------------------------------------

type ServerClient = ReturnType<typeof OpenCode.make>;
let client: ServerClient | null = null;
let sessionID = "";
let sessionPending: Promise<{ client: ServerClient; sessionID: string }> | null = null;

async function ensureSession(): Promise<{ client: ServerClient; sessionID: string }> {
  if (client && sessionID) return { client, sessionID };
  // In-flight memo: concurrent first requests (SSE pump + first message)
  // must create exactly ONE session, never two.
  if (!sessionPending) {
    sessionPending = createSession().finally(() => {
      sessionPending = null;
    });
  }
  return await sessionPending;
}

async function createSession(): Promise<{ client: ServerClient; sessionID: string }> {
  // discover or start the local background service (client guide)
  const endpoint = await Service.ensure();
  const c: ServerClient = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
  client = c;

  // create or reuse ONE session
  if (existsSync(SESSION_FILE)) {
    const saved = readFileSync(SESSION_FILE, "utf8").trim();
    if (saved) {
      try {
        await (c as any).session.get({ sessionID: saved });
        sessionID = saved;
      } catch {
        sessionID = ""; // stale id; create a new session below
      }
    }
  }
  if (!sessionID) {
    const created = await (c as any).session.create({
      agent: AGENT,
      location: { directory: PROJECT_ROOT },
    });
    sessionID = created.id;
    writeFileSync(SESSION_FILE, sessionID, "utf8");
  }
  return { client: c, sessionID };
}

/** SessionStatus via the EXISTING MCP tool over stdio (the bridge never
 *  touches the school site itself). Canary line is read from the last report. */
async function runStatusText(): Promise<string> {
  return await new Promise<string>((resolve) => {
    // Same spawn command as opencode.jsonc mcp.servers.school (dist entry).
    const child = spawn("node", ["dist/mcp/server.js"], {
      cwd: PROJECT_ROOT,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let out = "";
    let buf = "";
    let sentInit = false;
    const done = (text: string): void => {
      try {
        child.kill();
      } catch {
        // already gone
      }
      resolve(text);
    };
    const timer = setTimeout(() => done(out || "status unavailable (timed out)"), 60_000);
    child.stdout.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg: { result?: { content?: Array<{ text?: string }> }; id?: number };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1 && !sentInit) {
          sentInit = true;
          child.stdin.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "sessionStatus", arguments: {} } })}\n`,
          );
        }
        if (msg.id === 2) {
          out = (msg.result?.content ?? []).map((c) => c.text ?? "").join("\n");
          clearTimeout(timer);
          done(appendCanary(out));
        }
      }
    });
    child.on("error", () => {
      clearTimeout(timer);
      done("status unavailable (could not start the school MCP server)");
    });
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "chat-bridge", version: "0.1.0" } } })}\n`,
    );
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  });
}

function appendCanary(statusText: string): string {
  try {
    const logs = join(PROJECT_ROOT, "logs");
    const files = existsSync(logs)
      ? readdirSync(logs)
          .filter((f) => f.startsWith("canary-report-"))
          .sort()
      : [];
    const last = files[files.length - 1];
    if (!last) return `${statusText}\ncanary last result: not available yet`;
    const content = readFileSync(join(logs, last), "utf8");
    const line = content.split(/\r?\n/).reverse().find((l) => l.startsWith("RESULT:")) ?? "unknown";
    return `${statusText}\ncanary last result (${last.replace("canary-report-", "").replace(".log", "")}): ${line.replace("RESULT: ", "")}`;
  } catch {
    return `${statusText}\ncanary last result: not available`;
  }
}

// --------------------------------------------------------------------------
// Event pump: one subscription for the session, forwarded to the browser.
// --------------------------------------------------------------------------

let pumping = false;

async function pumpEvents(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const { client: c, sessionID: sid } = await ensureSession();
      try {
        // Live-only subscription (client guide "Stream events"): on connect the
        // server.connected marker arrives, which we use to resync pending
        // permission requests since there is no replay.
        for await (const event of (c as any).event.subscribe({
          types: [
            "server.connected",
            "session.text.delta",
            "session.text.ended",
            "session.idle",
            "session.tool.called",
            "session.tool.success",
            "session.tool.failed",
            "permission.asked",
            "permission.replied",
          ],
        })) {
          const type = String(event?.type ?? "");
          const data = (event?.data ?? {}) as Record<string, unknown>;
          if (data.sessionID && data.sessionID !== sid) continue;
          switch (type) {
            case "server.connected": {
              try {
                const pending = await (c as any).permission.list({ sessionID: sid });
                for (const req of pending ?? []) {
                  emit({
                    type: "permission",
                    requestID: String(req.id),
                    action: String(req.action ?? "unknown"),
                    resources: (req.resources ?? []).map(String),
                    message: String(req.message ?? ""),
                  });
                }
              } catch {
                // no pending permissions resync possible; ignore
              }
              break;
            }
            case "session.text.delta":
              emit({ type: "assistant-delta", text: String(data.delta ?? "") });
              break;
            case "session.text.ended":
              emit({ type: "assistant-done" });
              break;
            case "session.idle":
              emit({ type: "assistant-done" });
              break;
            case "session.tool.called":
              // The event payload carries no tool name (verified against the
              // generated SessionToolCalled type), so the status stays generic
              // and honest rather than inventing a name.
              emit({ type: "tool-status", text: "a school tool is running; its result appears in the answer" });
              break;
            case "session.tool.success":
            case "session.tool.failed": {
              // SESSION_EXPIRED friendly message (never raw tool dumps)
              const raw = JSON.stringify(data);
              if (raw.includes("SESSION_EXPIRED")) {
                emit({
                  type: "notice",
                  text: "Your school login has expired. Please run npm run login in the project folder, then ask me again.",
                });
              }
              // A declined permission aborts the whole step (the service ends
              // the turn with "Step interrupted" and never sends session.idle),
              // so without this the box would stay busy forever after Decline.
              if (/declined/i.test(raw)) {
                emit({
                  type: "notice",
                  text: "You declined that tool call, so nothing ran. Ask me again if you change your mind.",
                });
                emit({ type: "assistant-done" }); // re-enable the input box
              }
              break;
            }
            case "permission.asked": {
              emit({
                type: "permission",
                requestID: String(data.id ?? ""),
                action: String(data.action ?? "unknown"),
                resources: ((data.resources as string[] | undefined) ?? []).map(String),
                message: String(data.message ?? ""),
              });
              break;
            }
            case "permission.replied":
              emit({
                type: "permission-resolved",
                requestID: String(data.requestID ?? ""),
                reply: String(data.reply ?? ""),
              });
              break;
            default:
              break;
          }
        }
      } catch {
        // subscription ended (source failure); the docs say subscriptions are
        // live-only with no auto-reconnect, so re-subscribe after a pause.
        emit({ type: "notice", text: "Connection to the assistant was interrupted; reconnecting..." });
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  } finally {
    pumping = false;
  }
}

// --------------------------------------------------------------------------
// HTTP endpoints (127.0.0.1 only).
// --------------------------------------------------------------------------

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(scrubJson(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${LOCAL_URL_HOST}:${PORT}`);
  try {
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      res.writeHead(200, { "Content-Type": MIME[".html"] });
      res.end(readFileSync(join(CHAT_DIR, "index.html")));
      return;
    }
    if (req.method === "GET" && (url.pathname === "/style.css" || url.pathname === "/app.js")) {
      const file = url.pathname.slice(1);
      res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "text/plain" });
      res.end(readFileSync(join(CHAT_DIR, file)));
      return;
    }
    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write("data: {\"type\":\"status\",\"text\":\"connected\"}\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      void pumpEvents();
      return;
    }
    if (req.method === "POST" && url.pathname === "/message") {
      const body = await readBody(req);
      const text = String(body.text ?? "").trim();
      if (!text) return json(res, 400, { ok: false, error: "empty message" });
      const { client: c, sessionID: sid } = await ensureSession();
      // The prompt text is passed through UNCHANGED and never altered: the
      // literal-yes protocol depends on the user's own words (the box must
      // never auto-fill or script a yes).
      void (c as any).session.prompt({ sessionID: sid, text }).catch((err: unknown) => {
        emit({ type: "notice", text: `The assistant could not run that message: ${err instanceof Error ? err.message : String(err)}` });
      });
      return json(res, 202, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/permission") {
      const body = await readBody(req);
      const requestID = String(body.requestID ?? "");
      const decision = String(body.decision ?? "");
      // HARD GATE: only the one-time allow or a rejection can ever be sent.
      // "always" is intentionally unreachable from this UI and this server.
      if (decision !== "once" && decision !== "reject") {
        return json(res, 400, { ok: false, error: "decision must be once or reject" });
      }
      const { client: c, sessionID: sid } = await ensureSession();
      await (c as any).permission.reply({ sessionID: sid, requestID, decision });
      return json(res, 200, { ok: true, decision });
    }
    if (req.method === "GET" && url.pathname === "/status") {
      const text = await runStatusText();
      return json(res, 200, { ok: true, text });
    }
    json(res, 404, { ok: false, error: "not found" });
  } catch (err) {
    json(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

function openBrowser(url: string): void {
  // Open the default browser through cmd start (Windows). No direct exe
  // path is used, so paths with spaces (this user name has one) cannot
  // break the command.
  try {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
  } catch {
    console.log(`Open ${url} in your browser.`);
  }
}

// EADDRINUSE self-probe uses loopback even when bound to all interfaces.
server.on("error", (err: NodeJS.ErrnoException) => {
  const url = `http://${LOCAL_URL_HOST}:${PORT}`;
  if (err.code === "EADDRINUSE") {
    // Something already listens on the box port. If it IS our own chat box,
    // treat this as "already running": open the browser to the existing box
    // and exit cleanly instead of crashing with a raw stack trace.
    // Probe the front page (instant) rather than /status (which warms up the
    // brain and can take several seconds).
    fetch(url, { signal: AbortSignal.timeout(4000) })
      .then((res) => res.text())
      .then((html) => {
        if (html.includes("<title>Miva School Help</title>")) {
          console.log("The chat box is already running. Opening it...");
          if (process.argv.includes("--open")) openBrowser(url);
          else console.log(url);
          process.exit(0);
        }
        console.log(`Port ${PORT} is used by another program. Close it and run npm run chat again.`);
        process.exit(1);
      })
      .catch(() => {
        console.log(`Port ${PORT} is used by another program. Close it and run npm run chat again.`);
        process.exit(1);
      });
    return;
  }
  console.log("Could not start the chat box:");
  console.log(err.message);
  process.exit(1);
});

server.listen(PORT, BIND, () => {
  const url = `http://${LOCAL_URL_HOST}:${PORT}`;
  console.log(`School help chat box: ${url} (also reachable at http://<LAN-IP>:${PORT})`);
  console.log("LAN-exposed: bound to all interfaces, no authentication — trusted networks only.");
  console.log("The assistant runs in OpenCode with the school-help agent; nothing here talks to the school site directly.");
  if (process.argv.includes("--open")) openBrowser(url);
});
