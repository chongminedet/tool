/**
 * M2 fixture capture + sanitized discovery outline (PM task 2026-11-24).
 *
 * Uses the EXISTING read path only: fetch + cheerio through the single
 * promise-tail queue (src/lib/queue.ts) with redirect:"manual". No Playwright.
 * GET only — nothing is ever written to the school site.
 *
 * Usage:
 *   npx tsx scripts/m2-capture-fixtures.ts
 *       -> captures the My courses dashboard and course 361 (ids confirmed
 *          real by PM from the captured dashboard HTML).
 *   npx tsx scripts/m2-capture-fixtures.ts name=https://lms.miva.university/...
 *       -> captures one extra discovered page (repeatable).
 *
 * Each page is saved VERBATIM to fixtures/lms/<name>.html with a
 * <name>.meta.txt sidecar holding the fetch date and final URL ONLY (no
 * cookies, no sesskey, no tokens). The printed outline is sanitized: URLs are
 * reduced to origin+path, query parameter NAMES are shown without values, and
 * anything that looks like a key/token value is redacted.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "cheerio";
import { PROJECT_ROOT, originAndPath } from "../src/lib/config.js";
import { fetchWithSession } from "../src/auth/read.js";

const fixturesDir = join(PROJECT_ROOT, "fixtures", "lms");
const SITE = "https://lms.miva.university";

/** Display-safe URL: origin+path only (query strings never printed). */
function safeUrl(raw: string): string {
  try {
    return originAndPath(new URL(raw, SITE));
  } catch {
    return raw.replace(/\?.*$/, "");
  }
}

/** Belt and braces: redact anything that looks like a key/token value. */
function redact(s: string): string {
  return s.replace(/((?:sesskey|token|key|auth|session)[^=&\s"']*)=([^&\s"']*)/gi, "$1=[redacted]");
}

function text(s: string): string {
  return redact(s.replace(/\s+/g, " ").trim());
}

function outline(name: string, html: string): void {
  const $ = load(html);
  console.log(`--- outline: ${name} ---`);
  console.log(`title: ${text($("title").first().text())}`);
  const h1 = text($("h1").first().text());
  if (h1) console.log(`h1: ${h1}`);
  const ph = text($(".page-header-headings").first().text());
  if (ph) console.log(`page-header-headings: ${ph}`);

  const probes = [
    "li.activity",
    "li[id^='module-']",
    "div.activity",
    ".activity-item",
    ".instancename",
    "span.autolink",
    "a.autolink",
    ".completionstatus",
    "[class*='completion']",
    "[class*='progress']",
    "img[alt]",
    ".course-content",
    "li.section",
    ".card",
    "a[href*='course/view.php']",
    "input[type='checkbox']",
  ];
  for (const p of probes) {
    const n = $(p).length;
    if (n > 0) console.log(`probe ${p}: ${n}`);
  }

  // Per-activity summary (first 40): structure evidence only, sanitized.
  const items = $("li.activity, li[id^='module-'], div.activity, .activity-item")
    .toArray()
    .slice(0, 40);
  let i = 0;
  for (const el of items) {
    const node = $(el);
    const id = node.attr("id") ?? "(no id)";
    const cls = node.attr("class") ?? "(no class)";
    const nameEl = node.find(".instancename, span.autolink, a.autolink").first();
    const nameStr = text(nameEl.text() || node.find("a").first().text());
    const alts = node
      .find("img[alt]")
      .toArray()
      .map((im) => text($(im).attr("alt") ?? ""))
      .filter(Boolean);
    const percents = (node.text().match(/\d+\s?%/g) ?? []).slice(0, 3).map(text);
    console.log(
      `activity[${i}] id=${text(id)} class=${text(cls)} name="${nameStr}"` +
        (alts.length ? ` imgAlts=[${alts.join(" | ")}]` : "") +
        (percents.length ? ` percents=[${percents.join(" | ")}]` : ""),
    );
    i++;
  }

  // Candidate read links: path + query parameter NAMES only (no values, so no
  // sesskey can leak). Only GET-safe read pages are interesting here.
  const seen = new Set<string>();
  $("a[href]").each((_idx, el) => {
    const href = $(el).attr("href") ?? "";
    let u: URL;
    try {
      u = new URL(href, SITE);
    } catch {
      return;
    }
    if (!/(progress|completion|report|\/mod\/|view\.php|outline|grade)/i.test(u.pathname)) return;
    const params = [...u.searchParams.keys()]
      .filter((k) => !/sesskey|token|key/i.test(k))
      .sort()
      .join(",");
    const label = redact($(el).text()).slice(0, 60);
    seen.add(`${u.origin}${u.pathname}${params ? ` (params: ${params})` : ""} <- "${label}"`);
  });
  console.log("candidate read links (origin+path, param names only):");
  for (const l of [...seen].slice(0, 60)) console.log(`  ${l}`);
  console.log(`--- end outline: ${name} ---`);
}

async function capture(name: string, url: string): Promise<void> {
  console.log(`Fetching ${safeUrl(url)} ...`);
  const page = await fetchWithSession(url);
  mkdirSync(fixturesDir, { recursive: true });
  writeFileSync(join(fixturesDir, `${name}.html`), page.text, "utf8");
  writeFileSync(
    join(fixturesDir, `${name}.meta.txt`),
    `fetched: ${new Date().toISOString()}\nfinalUrl: ${page.url}\n`,
    "utf8",
  );
  console.log(
    `Saved fixtures/lms/${name}.html (${page.text.length} bytes, status ${page.status}); final URL: ${page.url}`,
  );
  outline(name, page.text);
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
      : [
          ["my-courses-dashboard", `${SITE}/my/courses.php`],
          ["course-361", `${SITE}/course/view.php?id=361`],
        ];

  for (const [name, url] of targets) {
    await capture(name, url); // sequential on purpose: one shared queue, one session
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
