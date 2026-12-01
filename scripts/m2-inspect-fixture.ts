/**
 * M2 fixture inspector (discovery aid, PM task 2026-11-24).
 *
 * Prints a SANITIZED structural report for one saved fixture in
 * fixtures/lms/: completion/progress markup, per-activity evidence (name,
 * module link path, completion classes, image alts, checkbox names, percent
 * text), and header/course-code text. All output passes through redact();
 * URLs are printed as origin+path or path only; query values, sesskey, token,
 * and cookie values can never appear.
 *
 * Usage: npx tsx scripts/m2-inspect-fixture.ts <fixture-name> [name-filter]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load, type CheerioAPI } from "cheerio";
import { PROJECT_ROOT } from "../src/lib/config.js";

const SITE = "https://lms.miva.university";

function redact(s: string): string {
  return s
    .replace(/((?:sesskey|token|key|auth|session)[^=&\s"']*)=([^&\s"']*)/gi, "$1=[redacted]")
    .replace(/\s+/g, " ")
    .trim();
}

function pathOf(href: string): string {
  try {
    return new URL(href, SITE).pathname;
  } catch {
    return href.replace(/\?.*$/, "");
  }
}

function classTokens(el: { attr(n: string): string | undefined }): string[] {
  return (el.attr("class") ?? "").split(/\s+/).filter(Boolean);
}

function completionTokens($: CheerioAPI, scope: ReturnType<CheerioAPI>): string[] {
  const tokens = new Set<string>();
  scope.find("[class*='completion']").each((_i, el) => {
    for (const t of classTokens($(el))) {
      if (/completion|complete|state/i.test(t)) tokens.add(t);
    }
  });
  return [...tokens];
}

function inspect(name: string, filter: string | undefined): void {
  const html = readFileSync(join(PROJECT_ROOT, "fixtures", "lms", `${name}.html`), "utf8");
  const $ = load(html);
  console.log(`=== inspect ${name} ===`);

  console.log("-- header evidence --");
  for (const sel of ["title", "h1", ".page-header-headings", ".page-header", ".breadcrumb", "span.h2"]) {
    const t = redact($(sel).first().text());
    if (t) console.log(`${sel}: ${t.slice(0, 200)}`);
  }

  console.log("-- completion-related class tokens (histogram) --");
  const hist = new Map<string, number>();
  $("[class*='completion'], [class*='complete'], [class*='state-']").each((_i, el) => {
    for (const t of classTokens($(el))) {
      if (/complet|state/i.test(t)) hist.set(t, (hist.get(t) ?? 0) + 1);
    }
  });
  for (const [t, n] of [...hist.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${t}: ${n}`);
  }

  console.log("-- progress-related class tokens (histogram) --");
  const phist = new Map<string, number>();
  $("[class*='progress']").each((_i, el) => {
    for (const t of classTokens($(el))) phist.set(t, (phist.get(t) ?? 0) + 1);
  });
  for (const [t, n] of [...phist.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${t}: ${n}`);
  }

  console.log("-- image alt histogram (completion evidence) --");
  const alts = new Map<string, number>();
  $("img[alt]").each((_i, el) => {
    const a = redact($(el).attr("alt") ?? "");
    if (a) alts.set(a, (alts.get(a) ?? 0) + 1);
  });
  for (const [a, n] of [...alts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 30)) {
    console.log(`  "${a}": ${n}`);
  }

  console.log("-- checkbox attribute names (histogram) --");
  const attrs = new Map<string, number>();
  $("input[type='checkbox']").each((_i, el) => {
    for (const a of Object.keys((el as unknown as { attribs?: Record<string, string> }).attribs ?? {})) {
      attrs.set(a, (attrs.get(a) ?? 0) + 1);
    }
  });
  for (const [a, n] of [...attrs.entries()].sort((x, y) => y[1] - x[1])) {
    console.log(`  ${a}: ${n}`);
  }

  console.log("-- per-activity evidence --");
  $("li.activity, li[id^='module-']").each((i, el) => {
    const li = $(el);
    const nameStr = redact(li.find(".instancename").first().text());
    if (filter && !nameStr.toLowerCase().includes(filter.toLowerCase())) return;
    if (!filter && i > 4) return; // full list already captured; keep output focused
    const link = li.find("a[href*='/mod/']").first().attr("href") ?? "(no mod link)";
    const mods = pathOf(link);
    let cmid = "?";
    try {
      cmid = new URL(link, SITE).searchParams.get("id") ?? "?";
    } catch {
      // leave "?"
    }
    const ct = completionTokens($, li);
    const imgAlts = li
      .find("img[alt]")
      .toArray()
      .map((im) => redact($(im).attr("alt") ?? ""))
      .filter(Boolean);
    const percents = (li.text().match(/\d+\s?%/g) ?? []).slice(0, 3);
    const liClasses = classTokens(li).join(" ");
    const cbNames = li
      .find("input[type='checkbox']")
      .toArray()
      .map((im) => redact($(im).attr("name") ?? "(unnamed)"));
    console.log(
      `activity[${i}] name="${nameStr}" link=${mods} cmid=${cmid} liClass=${liClasses}` +
        (ct.length ? ` completionTokens=[${ct.join(",")}]` : "") +
        (imgAlts.length ? ` imgAlts=[${imgAlts.join(" | ")}]` : "") +
        (percents.length ? ` percents=[${percents.join("|")}]` : "") +
        (cbNames.length ? ` checkboxNames=[${cbNames.join(",")}]` : ""),
    );
    if (filter) {
      // Shallow sanitized dump of the completion region for the matched rows.
      const region = li.find("[class*='completion'], .actions, .activity-item").first();
      const dump = (region.length ? region : li).html() ?? "";
      console.log(`  regionHTML(sanitized, truncated): ${redact(dump).slice(0, 1200)}`);
    }
  });

  console.log("-- completion regions: one representative per shape (sanitized) --");
  const seenShape = new Set<string>();
  $("li.activity, li[id^='module-']").each((_i, el) => {
    const li = $(el);
    const ct = completionTokens($, li).sort().join(",");
    if (!ct || seenShape.has(ct)) return;
    seenShape.add(ct);
    const nameStr = redact(li.find(".instancename").first().text());
    const region = li.find("[class*='completion']").first().closest("div, form, section");
    const container = region.length ? region : li.find("[class*='completion']").first();
    const dump = redact(container.html() ?? "").slice(0, 1500);
    console.log(`shape [${ct}] first seen at: "${nameStr}"`);
    console.log(`  html: ${dump}`);
  });

  console.log("-- progress wrapper anatomy (first 5) --");
  $("[class*='name-progress-wrapper'], [class*='progress-text']").toArray().slice(0, 5).forEach((el, i) => {
    const node = $(el);
    const chain: string[] = [];
    let cur = node;
    for (let up = 0; up < 5 && cur.length; up++) {
      chain.push(`${cur.get(0)?.tagName ?? "?"}.${(cur.attr("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 4).join(".")}`);
      cur = cur.parent();
    }
    console.log(`progress[${i}] ancestors: ${chain.join(" < ")}`);
    console.log(`  html: ${redact(node.parent().html() ?? "").slice(0, 1200)}`);
  });

  console.log("-- completion state markers (sanitized) --");
  const toggles = new Map<string, { count: number; sample: string }>();
  $("button[data-action='toggle-manual-completion']").each((_i, el) => {
    const t = redact($(el).attr("data-toggletype") ?? "(none)");
    const sample = redact($(el).attr("title") ?? $(el).text()).slice(0, 90);
    const cur = toggles.get(t) ?? { count: 0, sample };
    cur.count += 1;
    toggles.set(t, cur);
  });
  for (const [t, v] of toggles) console.log(`  toggletype ${t}: ${v.count} (sample title: "${v.sample}")`);
  const ddTexts = new Map<string, number>();
  $("[data-region='completionrequirements'] button, .completion-dropdown > button").each((_i, el) => {
    const t = redact($(el).text());
    ddTexts.set(t, (ddTexts.get(t) ?? 0) + 1);
  });
  for (const [t, n] of ddTexts) console.log(`  completion-dropdown button text "${t}": ${n}`);
  $(".activity-completion-indicator, .complete_icon").each((_i, el) => {
    const node = $(el);
    const chain: string[] = [];
    let cur = node;
    for (let up = 0; up < 6 && cur.length; up++) {
      chain.push(`${cur.get(0)?.tagName ?? "?"}.${(cur.attr("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 3).join(".")}`);
      cur = cur.parent();
    }
    console.log(`  indicator ancestors: ${chain.join(" < ")}`);
    console.log(`  indicator html: ${redact(node.parent().html() ?? "").slice(0, 700)}`);
  });

  console.log("-- course links --");
  $("a[href*='course/view.php']").each((_i, el) => {
    const a = $(el);
    let id = "?";
    try {
      id = new URL(a.attr("href") ?? "", SITE).searchParams.get("id") ?? "?";
    } catch {
      // leave "?"
    }
    console.log(`  courseId=${id} path=/course/view.php name="${redact(a.text()).slice(0, 80)}"`);
  });

  console.log("-- candidate read links with text (origin+path, param names only) --");
  const seenLinks = new Set<string>();
  $("a[href]").each((_idx, el) => {
    const href = $(el).attr("href") ?? "";
    let u: URL;
    try {
      u = new URL(href, SITE);
    } catch {
      return;
    }
    if (!/(progress|completion|report|outline|grade|overview)/i.test(u.pathname)) return;
    const params = [...u.searchParams.keys()]
      .filter((k) => !/sesskey|token|key/i.test(k))
      .sort()
      .join(",");
    const label = redact($(el).text()).slice(0, 60);
    seenLinks.add(`${u.origin}${u.pathname}${params ? ` (params: ${params})` : ""} <- "${label}"`);
  });
  for (const l of seenLinks) console.log(`  ${l}`);

  console.log("-- strings that look like a course code (e.g. ABC 101) --");
  const codes = new Set<string>();
  for (const m of html.matchAll(/\b([A-Z]{2,4}\s?\d{3})\b/g)) {
    codes.add(m[1] ?? "");
  }
  console.log(`  candidates: ${[...codes].slice(0, 20).join(", ")}`);
  console.log(`=== end inspect ${name} ===`);
}

const [name, filter] = process.argv.slice(2);
if (!name) {
  console.error("Usage: npx tsx scripts/m2-inspect-fixture.ts <fixture-name> [name-filter]");
  process.exit(1);
}
inspect(name, filter);
