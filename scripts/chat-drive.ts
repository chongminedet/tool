/**
 * M7 scripted chat driver (PM M7 verification): drives the chat bridge over
 * localhost exactly like the browser box does (SSE stream + POST /message),
 * and prints the streamed reply verbatim. Read-only usage; it can never post
 * to any school site (the bridge goes through the gated tools only).
 *
 * Usage: npx tsx scripts/chat-drive.ts "your question"
 */
import http from "node:http";

const PORT = Number.parseInt(process.env.CHAT_PORT ?? "4317", 10);
const HOST = "127.0.0.1";
const question = process.argv.slice(2).join(" ").trim();

async function main(): Promise<void> {
  if (!question) {
    console.error("Usage: npx tsx scripts/chat-drive.ts \"your question\"");
    process.exit(1);
  }
  console.log(`DRIVER: opening the SSE stream at http://${HOST}:${PORT}/events`);
  const req = http.request({ host: HOST, port: PORT, path: "/events", method: "GET" }, (res) => {
    let done = false;
    const finish = (code: number): void => {
      if (done) return;
      done = true;
      req.destroy();
      process.exit(code);
    };
    const idle = setTimeout(() => {
      console.log("DRIVER: no further events for 300 s; ending capture.");
      finish(0);
    }, 300_000);

    let buf = "";
    res.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const frames = buf.split("\n\n");
      buf = frames.pop() ?? "";
      for (const frame of frames) {
        const line = frame.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;
        let msg: { type: string; text?: string; requestID?: string; action?: string; reply?: string };
        try {
          msg = JSON.parse(line.slice(6));
        } catch {
          continue;
        }
        idle.refresh(); // any event counts as activity; end only on 90 s of silence
        switch (msg.type) {
          case "assistant-delta":
            process.stdout.write(msg.text ?? "");
            break;
          case "assistant-done":
            process.stdout.write("\n");
            console.log("DRIVER: turn complete.");
            idle.refresh();
            setTimeout(() => finish(0), 500);
            break;
          case "tool-status":
            console.log(`\nDRIVER: ${msg.text}`);
            break;
          case "permission":
            console.log(`\nDRIVER: PERMISSION REQUEST ${msg.requestID} action=${msg.action}`);
            console.log("DRIVER: this driver never answers permissions; the human does.");
            break;
          case "notice":
            console.log(`\nDRIVER: notice: ${msg.text}`);
            break;
          default:
            break;
        }
      }
    });
    res.on("end", () => finish(0));
    res.on("error", () => finish(1));

    // send the message once the stream is open
    const body = JSON.stringify({ text: question });
    const post = http.request(
      {
        host: HOST,
        port: PORT,
        path: "/message",
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      },
      (pres) => {
        pres.resume();
        console.log(`DRIVER: message sent (POST /message -> HTTP ${pres.statusCode}).`);
      },
    );
    post.on("error", (err) => {
      console.log(`DRIVER: could not send the message: ${err.message}`);
      finish(1);
    });
    post.end(body);
  });
  req.on("error", (err) => {
    console.log(`DRIVER: bridge not reachable: ${err.message}`);
    console.log("DRIVER: start it first with: npm run chat:bridge");
    process.exit(1);
  });
  req.end();
}

void main();
