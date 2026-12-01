/**
 * M4 SIS fixture capture + sanitized discovery outline (PM M4 task 2026-11-24).
 *
 * Uses the EXISTING read path only: fetch + cheerio stack through the single
 * promise-tail queue with redirect:"manual" (src/auth/read.ts). GET only. No
 * Playwright. Responses are saved VERBATIM except that sensitive field values
 * are REDACTED before saving or printing (hard constraint 5; PM instruction:
 * if a response embeds a CSRF or sesskey field, the value is replaced with a
 * REDACTED placeholder and the field NAMES are noted in the .meta.txt).
 *
 * Usage:
 *   npx tsx scripts/m4-capture-fixtures.ts            # SIS root (step 0)
 *   npx tsx scripts/m4-capture-fixtures.ts name=https://sis.miva.university/...
 *
 * Each page is saved to fixtures/sis/<name>.txt (or .json for JSON) with a
 * <name>.meta.txt sidecar: url PATH only (no query strings that could carry
 * tokens), fetch date, content hash of the stored (redacted) content, and the
 * names of any redacted fields.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "cheerio";
import { PROJECT_ROOT, originAndPath } from "../src/lib/config.js";
import { fetchWithSession, sisAuthHeaders } from "../src/auth/read.js";

const fixturesDir = join(PROJECT_ROOT, "fixtures", "sis");

const SENSITIVE_KEY = /csrf|sesskey|token|secret|password|api[-_]?key|authorization|cookie|session[-_]?id/i;

/** Redact sensitive VALUES in JSON-ish and query-string contexts. Returns the
 *  redacted text plus the sensitive field NAMES that were redacted. */
export function redactSensitive(raw: string): { text: string; redacted: string[] } {
  const redacted = new Set<string>();
  let text = raw;
  // JSON string values: "csrf_token": "...", "sesskey": "..."
  text = text.replace(
    /(["']?)([A-Za-z0-9_\-]*(?:csrf|sesskey|token|secret|password|api[-_]?key|authorization|cookie|session[-_]?id)[A-Za-z0-9_\-]*)\1(\s*:\s*)(["'])([^"']*)\4/gi,
    (_m, q1: string, key: string, colon: string, q2: string) => {
      redacted.add(key);
      return `${q1}${key}${q1}${colon}${q2}REDACTED${q2}`;
    },
  );
  // Query-string style values: csrf=..., token=...
  text = text.replace(
    /([?&;]|^)([A-Za-z0-9_\-]*(?:csrf|sesskey|token|secret|password|api[-_]?key)[A-Za-z0-9_\-]*)=([^&\s"'<>]+)/gi,
    (_m, prefix: string, key: string) => {
      redacted.add(key);
      return `${prefix}${key}=REDACTED`;
    },
  );
  return { text, redacted: [...redacted].sort() };
}

function safeUrl(raw: string): string {
  try {
    return originAndPath(new URL(raw, "https://sis.miva.university"));
  } catch {
    return raw.replace(/\?.*$/, "");
  }
}

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Sanitized outline: paths and key names only, all values redaction-checked. */
function outline(name: string, contentType: string, raw: string): void {
  const { text } = redactSensitive(raw);
  console.log(`--- outline: ${name} (${contentType}) ---`);

  if (contentType.includes("json") || raw.trim().startsWith("{") || raw.trim().startsWith("[")) {
    try {
      const json: unknown = JSON.parse(raw);
      const paths = new Set<string>();
      walkKeys(json, "", paths);
      console.log(`json key paths (${paths.size}):`);
      for (const p of [...paths].slice(0, 120)) console.log(`  ${p}`);
    } catch {
      console.log("body looks like JSON but did not parse; raw length printed below only as size");
    }
    console.log(`--- end outline: ${name} ---`);
    return;
  }

  const $ = load(text);
  console.log(`title: ${normalize($("title").first().text()).slice(0, 120)}`);
  console.log(`h1: ${normalize($("h1").first().text()).slice(0, 120)}`);
  const testids = new Set<string>();
  $("[data-testid]").each((_i, el) => testids.add($(el).attr("data-testid") ?? ""));
  if (testids.size) console.log(`data-testid values: ${[...testids].join(", ")}`);

  const scripts = new Set<string>();
  $("script[src]").each((_i, el) => scripts.add(safeUrl($(el).attr("src") ?? "")));
  console.log(`script srcs (origin+path):`);
  for (const s of scripts) console.log(`  ${s}`);

  // API-like strings embedded in the page (markup + inline scripts), as paths.
  const apiLike = new Set<string>();
  for (const m of text.matchAll(/["'`](\/?[A-Za-z0-9_\-\/\.]*api[A-Za-z0-9_\-\/\.]*)["'`]/gi)) {
    apiLike.add(m[1]);
  }
  for (const m of text.matchAll(/["'`](https?:\/\/[A-Za-z0-9_\-\.]+(\/[A-Za-z0-9_\-\/\.]*)*api[A-Za-z0-9_\-\/\.]*)["'`]/gi)) {
    apiLike.add(safeUrl(m[1]));
  }
  console.log(`api-like strings found in page content (${apiLike.size}):`);
  for (const a of apiLike) console.log(`  ${a}`);

  const links = new Set<string>();
  $("a[href]").each((_i, el) => links.add(safeUrl($(el).attr("href") ?? "")));
  console.log(`link paths (${links.size}, first 30):`);
  for (const l of [...links].slice(0, 30)) console.log(`  ${l}`);
  console.log(`--- end outline: ${name} ---`);
}

function walkKeys(node: unknown, prefix: string, out: Set<string>, depth = 0): void {
  if (depth > 4 || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    if (node.length > 0) walkKeys(node[0], `${prefix}[]`, out, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    out.add(path);
    walkKeys(v, path, out, depth + 1);
  }
}

async function capture(name: string, url: string): Promise<void> {
  console.log(`Fetching ${safeUrl(url)} ...`);
  const host = new URL(url).hostname.toLowerCase();
  const extraHeaders =
    host === "sis-be.miva.university" || host === "exam-portal-be.miva.university"
      ? sisAuthHeaders()
      : undefined;
  const page = await fetchWithSession(url, extraHeaders);
  const contentType = "content-type"; // label only; header values are never printed
  const isJson = page.text.trim().startsWith("{") || page.text.trim().startsWith("[");
  const { text, redacted } = redactSensitive(page.text);
  mkdirSync(fixturesDir, { recursive: true });
  const ext = isJson ? "json" : "txt";
  const bodyPath = join(fixturesDir, `${name}.${ext}`);
  writeFileSync(bodyPath, text, "utf8");
  const contentHash = createHash("sha256").update(text, "utf8").digest("hex");
  writeFileSync(
    join(fixturesDir, `${name}.meta.txt`),
    `url: ${page.url}\nfetched: ${new Date().toISOString()}\ncontent_hash: ${contentHash}\n` +
      `redacted_fields: ${redacted.length ? redacted.join(", ") : "none"}\n`,
    "utf8",
  );
  console.log(
    `Saved fixtures/sis/${name}.${ext} (${text.length} chars, status ${page.status}); final URL path: ${page.url}` +
      (redacted.length ? `; redacted fields: ${redacted.join(", ")}` : ""),
  );
  outline(name, isJson ? "application/json" : "text/html", page.text);
}

async function main(): Promise<void> {
  const extras = process.argv.slice(2);
  const targets: Array<[string, string]> =
    extras.length > 0
      ? extras.map((a) => {
          const eq = a.indexOf("=");
          if (eq <= 0) throw new Error(`Argument must be name=url, got: ${a}`);
          return [a.slice(0, eq), a.slice(eq + 1)] as [string, string];
        })
      : [["sis-root", "https://sis.miva.university"]];
  for (const [name, url] of targets) {
    await capture(name, url); // sequential: one shared queue, one session
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
