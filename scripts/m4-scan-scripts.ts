/**
 * M4 SIS bundle scanner (discovery step, PM M4 task 2026-11-24).
 *
 * The SIS root page is a Next.js JS shell with no data endpoints in its
 * markup, so the endpoint strings must be discovered from the app's own
 * script bundles. This script:
 *  1) reads the captured fixtures/sis/sis-root.txt and takes the script srcs
 *     literally found there (nothing is guessed);
 *  2) fetches each bundle through the EXISTING read path (single queue,
 *     redirect manual, GET only);
 *  3) scans each bundle for API-like and resource-like path strings;
 *  4) saves the bundles that reveal such strings into fixtures/sis/scripts/
 *     (redacted like every fixture) as the PROVENANCE for the endpoints.
 *
 * Output is sanitized: paths only, query strings stripped, sensitive values
 * redacted. Never prints cookies, tokens or response headers.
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

/** Keywords that mark a string as an app resource/API path worth reporting. */
const RESOURCE_HINT = /(api|exam|ticket|course|student|registration|schedule|qr|checkin|check-in|support|cas|auth|login|profile|semester|result|grade)/i;

function pathOnly(raw: string): string {
  try {
    return originAndPath(new URL(raw, SIS));
  } catch {
    return raw.replace(/\?.*$/, "");
  }
}

function bundleName(url: string): string {
  const p = new URL(url, SIS).pathname;
  return p.split("/").filter(Boolean).join("_").replace(/[^A-Za-z0-9_\-\.]/g, "") || "bundle";
}

function scan(text: string): Set<string> {
  const found = new Set<string>();
  // Quoted absolute or root-relative path strings inside the bundle.
  for (const m of text.matchAll(/["'`](\/[A-Za-z0-9_\-\/\.]{3,})["'`]/g)) {
    const p = m[1];
    if (RESOURCE_HINT.test(p) && !p.startsWith("/_next/static")) found.add(pathOnly(p));
  }
  // Relative API route strings such as "student/get", "enrollment/enrol".
  for (const m of text.matchAll(/["'`]([a-z][a-z0-9_\-]+(?:\/[A-Za-z0-9_\-\.]+)+)["'`]/g)) {
    const p = m[1];
    if (RESOURCE_HINT.test(p) && !p.includes("node_modules") && !p.startsWith("text/")) found.add(p);
  }
  // Absolute URLs to any host (reported as origin+path).
  for (const m of text.matchAll(/["'`](https?:\/\/[A-Za-z0-9_\-\.]+(\/[A-Za-z0-9_\-\/\.]*)+)["'`]/g)) {
    const p = pathOnly(m[1]);
    if (RESOURCE_HINT.test(p)) found.add(p);
  }
  // Template-literal API paths such as `api/v1/exams/${id}`: capture the
  // static prefix up to the interpolation.
  for (const m of text.matchAll(/["'`]((?:https?:\/\/[A-Za-z0-9_\-\.]+)?\/?[A-Za-z0-9_\-\/\.]*api[A-Za-z0-9_\-\/\.]*?)\$\{/gi)) {
    found.add(pathOnly(m[1]));
  }
  return found;
}

async function main(): Promise<void> {
  // Optional args: <fixture-name> <origin> (default: sis-root at the SIS origin).
  const [fixtureName = "sis-root", origin = SIS] = process.argv.slice(2);
  const root = readFileSync(join(sisDir, `${fixtureName}.txt`), "utf8");
  const $ = load(root);
  const srcs: string[] = [];
  $("script[src]").each((_i, el) => {
    const href = $(el).attr("href") ?? $(el).attr("src") ?? "";
    if (href) srcs.push(new URL(href, origin).toString());
  });
  if (srcs.length === 0) throw new Error(`No script srcs found in fixtures/sis/${fixtureName}.txt.`);
  console.log(`Scanning ${srcs.length} bundles from fixtures/sis/${fixtureName}.txt (sequential, one queue)...`);

  const everything = new Map<string, Set<string>>();
  for (const src of srcs) {
    const page = await fetchWithSession(src);
    const hits = scan(page.text);
    const name = `${fixtureName}__${bundleName(src)}`;
    console.log(`  ${name}: ${page.text.length} chars, ${hits.size} resource-like strings`);
    if (hits.size > 0) {
      everything.set(name, hits);
      // Save the bundle as the provenance fixture (redacted like all fixtures).
      const { text, redacted } = redactSensitive(page.text);
      mkdirSync(scriptsDir, { recursive: true });
      writeFileSync(join(scriptsDir, `${name}.txt`), text, "utf8");
      writeFileSync(
        join(scriptsDir, `${name}.meta.txt`),
        `url: ${pathOnly(src)}\nfetched: ${new Date().toISOString()}\n` +
          `content_hash: ${createHash("sha256").update(text, "utf8").digest("hex")}\n` +
          `redacted_fields: ${redacted.length ? redacted.join(", ") : "none"}\n`,
        "utf8",
      );
    }
  }

  console.log("--- discovered resource-like strings by bundle (paths only) ---");
  for (const [name, hits] of everything) {
    console.log(`${name}:`);
    for (const h of [...hits].sort()) console.log(`  ${h}`);
  }
  const union = new Set<string>();
  for (const hits of everything.values()) for (const h of hits) union.add(h);
  console.log(`--- union (${union.size}) ---`);
  for (const h of [...union].sort()) console.log(`  ${h}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
