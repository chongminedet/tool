/**
 * M4 bundle context extractor (discovery aid, PM M4 task 2026-11-24).
 *
 * Prints SANITIZED context windows around regex matches inside a saved bundle
 * fixture in fixtures/sis/scripts/. Every window passes through the same
 * redaction as the fixtures (tokens/keys REDACTED), so no secret can leak.
 *
 * Usage: npx tsx scripts/m4-bundle-context.ts <bundle-file-name> <pattern>
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../src/lib/config.js";
import { redactSensitive } from "./m4-capture-fixtures.js";

const [file, pattern] = process.argv.slice(2);
if (!file || !pattern) {
  console.error("Usage: npx tsx scripts/m4-bundle-context.ts <bundle-file-name> <pattern | slice:START:END>");
  process.exit(1);
}

const raw = readFileSync(join(PROJECT_ROOT, "fixtures", "sis", "scripts", file), "utf8");
const { text } = redactSensitive(raw);

if (pattern.startsWith("slice:")) {
  const [, s, e] = pattern.split(":");
  const start = Number.parseInt(s, 10);
  const end = Number.parseInt(e, 10);
  console.log(text.slice(start, Math.min(end, text.length)));
  process.exit(0);
}

const re = new RegExp(pattern, "gi");
const WINDOW = 110;
const seen = new Set<string>();
let count = 0;
for (const m of text.matchAll(re)) {
  const at = m.index ?? 0;
  const start = Math.max(0, at - WINDOW);
  const end = Math.min(text.length, at + m[0].length + WINDOW);
  const ctx = text.slice(start, end).replace(/\s+/g, " ");
  if (seen.has(ctx)) continue;
  seen.add(ctx);
  console.log(`[${at}] ...${ctx}...`);
  count += 1;
  if (count >= 40) {
    console.log("(truncated at 40 windows)");
    break;
  }
}
console.log(`total unique windows: ${count}`);
