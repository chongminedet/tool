/**
 * M5 call-site hunter (discovery aid, PM M5 task 2026-11-24).
 *
 * Fetches every script bundle listed in the captured SIS root and searches for
 * service-request registry keys and create-call markers, printing SANITIZED
 * context windows (redaction applied; paths only). Bundles with matches are
 * saved to fixtures/sis/scripts/ as provenance. GET only, single queue.
 *
 * Usage: npx tsx scripts/m4-hunt-callsites.ts <pattern>
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "cheerio";
import { PROJECT_ROOT, originAndPath } from "../src/lib/config.js";
import { fetchWithSession } from "../src/auth/read.js";
import { redactSensitive } from "./m4-capture-fixtures.js";

const SIS = "https://sis.miva.university";
const sisDir = join(PROJECT_ROOT, "fixtures", "sis");
const scriptsDir = join(sisDir, "scripts");

const pattern = process.argv.slice(3).join(" ") || "LIST_SERVICE_REQUEST|LETTER_REQUEST|ID_CARD_REQUEST|TRANSCRIPT_REQUEST|SWITCH_ENROLMENT";
const fixtureName = process.argv[2] || "sis-root";
const re = new RegExp(pattern, "gi");

function bundleName(url: string): string {
  const p = new URL(url, SIS).pathname;
  return p.split("/").filter(Boolean).join("_").replace(/[^A-Za-z0-9_\-\.]/g, "") || "bundle";
}

async function main(): Promise<void> {
  const root = readFileSync(join(sisDir, `${fixtureName}.txt`), "utf8");
  const $ = load(root);
  const srcs: string[] = [];
  $("script[src]").each((_i, el) => {
    const src = $(el).attr("src") ?? "";
    if (src) srcs.push(new URL(src, SIS).toString());
  });
  console.log(`Hunting pattern /${pattern}/ across ${srcs.length} bundles from ${fixtureName}.txt (sequential, one queue)...`);

  for (const src of srcs) {
    const page = await fetchWithSession(src);
    const { text } = redactSensitive(page.text);
    const name = bundleName(src);
    const windows: string[] = [];
    for (const m of text.matchAll(re)) {
      const at = m.index ?? 0;
      const ctx = text.slice(Math.max(0, at - 140), Math.min(text.length, at + m[0].length + 210)).replace(/\s+/g, " ");
      if (!windows.includes(ctx)) windows.push(ctx);
      if (windows.length >= 12) break;
    }
    if (windows.length > 0) {
      console.log(`== ${name} (${windows.length} windows) ==`);
      for (const w of windows) console.log(`  ...${w}...`);
      // Save as provenance (redacted like every fixture).
      const { text: red, redacted } = redactSensitive(page.text);
      mkdirSync(scriptsDir, { recursive: true });
      writeFileSync(join(scriptsDir, `${name}.txt`), red, "utf8");
      writeFileSync(
        join(scriptsDir, `${name}.meta.txt`),
        `url: ${originAndPath(src)}\nfetched: ${new Date().toISOString()}\n` +
          `content_hash: ${createHash("sha256").update(red, "utf8").digest("hex")}\n` +
          `redacted_fields: ${redacted.length ? redacted.join(", ") : "none"}\n`,
        "utf8",
      );
      console.log(`  (saved fixture ${name}.txt)`);
    }
  }
  console.log("hunt complete");
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
