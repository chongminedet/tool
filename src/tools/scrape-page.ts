/**
 * V2 Phase 2 — scrapePage: dynamic markdown scraping for any school page.
 *
 * Fetches one LMS/SIS page through the SAME session layer every other read
 * uses (src/auth/read.ts: single queue, 10-minute cache, SESSION_EXPIRED on a
 * login redirect), strips heavy HTML boilerplate with cheerio, converts the
 * remaining content to Markdown with turndown, and returns it as plain text.
 *
 * No CSS selectors from src/selectors.ts are involved: the page is read as-is,
 * which is the point of the pivot — any page, not only registered ones.
 *
 * Secret hygiene (hard constraint 5): links carrying one-time or session
 * values (sesskey, ticket, token, ...) are rewritten to `[withheld]` before the
 * markdown leaves this module, and the printed Source line is origin+path only
 * (query strings are dropped by originAndPath).
 *
 * Read-only: GET only, never a POST, never a write to the school site.
 */
import { load } from "cheerio";
import TurndownService from "turndown";
import { baseUrl, originAndPath } from "../lib/config.js";
import { isSchoolHost, readPage, SessionExpiredError } from "../auth/read.js";

/**
 * Markdown cap: a whole Moodle course page must not blow up the context.
 * 15_000 (performance item 3): large enough for a single lesson page's real
 * content, small enough that the model evaluates scraped pages promptly.
 * When a page is cut, the output carries an explicit truncation note.
 */
const MAX_MARKDOWN_CHARS = 15_000;

/** Structural noise that never helps an answer: scripts, chrome and widgets. */
const BOILERPLATE =
  "script, style, noscript, template, svg, iframe, object, embed, link, meta, " +
  "nav, footer, aside, input, button, select, textarea, canvas, audio, video, " +
  "[hidden], [aria-hidden='true'], " +
  "a[href='#maincontent'], " +
  ".drawer.hidden, .navbar, .breadcrumb, .toast-wrapper, #page-loader-wrapper, #feedbackcollection";

/** Query parameters whose VALUES are secrets and must never be echoed. */
const SECRET_PARAM = /\b(sesskey|token|access_token|auth|secret|signature|sig|ticket)=([^&\s)\]"'<>]+)/gi;

/**
 * Containers that hold the actual page content, most specific first. A
 * container is accepted once it carries at least MIN_CONTENT_CHARS of text,
 * otherwise the next one is tried (Moodle's #region-main can be an empty
 * shell when the dashboard loads its cards over AJAX — then <body> minus the
 * boilerplate is the honest answer).
 */
const CONTENT_SELECTORS = [
  "main",
  "article",
  "[role='main']",
  "#region-main",
  "#page-content",
  "#page",
  "body",
];
const MIN_CONTENT_CHARS = 500;

export interface ScrapeResult {
  /** origin + path only — never a query string. */
  url: string;
  status: number;
  title: string;
  markdown: string;
  truncated: boolean;
  notes: string[];
}

/** Replace secret query-parameter values with a fixed placeholder. */
export function scrubSecrets(text: string): string {
  return text.replace(SECRET_PARAM, (_m, name: string) => `${name}=[withheld]`);
}

function absoluteSchoolUrl(raw: string): URL {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    throw new Error(
      "scrapePage needs a URL, e.g. https://lms.miva.university/my/courses.php",
    );
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`Not a valid absolute URL: ${trimmed}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Only http(s) URLs can be scraped (got ${url.protocol}).`);
  }
  if (!isSchoolHost(url)) {
    const baseHost = new URL(baseUrl()).hostname.toLowerCase();
    const schoolDomain = baseHost.split(".").slice(-2).join(".");
    throw new Error(
      `Refusing to fetch off the school domain: ${originAndPath(url)}\n` +
        `School pages live under ${schoolDomain} (e.g. lms., sis., class.${schoolDomain}).`,
    );
  }
  return url;
}

/** Pick the most specific non-empty content container; fall back to <body>. */
function pickContainer($: ReturnType<typeof load>): ReturnType<ReturnType<typeof load>> {
  for (const selector of CONTENT_SELECTORS) {
    const el = $(selector).first();
    if (el.length === 0) continue;
    const text = el.text().replace(/\s+/g, " ").trim();
    if (text.length >= 200) return el;
  }
  return $("body");
}

/**
 * Fetch one school page and return its core content as Markdown.
 * Throws SESSION_EXPIRED (same class the other tools surface) when the session
 * is gone; never posts; never logs the page contents.
 */
export async function scrapePage(rawUrl: string): Promise<ScrapeResult> {
  const target = absoluteSchoolUrl(rawUrl);
  const page = await readPage(target.toString());

  const $ = load(page.text);
  const title =
    ($("title").first().text() || $("h1").first().text()).replace(/\s+/g, " ").trim() || "unknown";

  const notes: string[] = [];
  if (page.status >= 400) {
    notes.push(`HTTP ${page.status} from the server; the content below may be an error page.`);
  }

  const container = pickContainer($);
  container.find(BOILERPLATE).remove();

  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "_",
    strongDelimiter: "**",
  });
  let markdown = turndown.turndown(container.html() ?? "");
  markdown = markdown
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  markdown = scrubSecrets(markdown); // sesskey/ticket values never leave here

  let truncated = false;
  if (markdown.length > MAX_MARKDOWN_CHARS) {
    markdown = markdown.slice(0, MAX_MARKDOWN_CHARS).trimEnd();
    truncated = true;
    notes.push(
      `Content truncated at ${MAX_MARKDOWN_CHARS} characters; the page continues beyond what is shown.`,
    );
  }
  if (!markdown) {
    notes.push("No textual content was extracted from this page.");
  }

  return {
    url: originAndPath(page.url || target.toString()),
    status: page.status,
    title,
    markdown,
    truncated,
    notes,
  };
}

/** Plain-text rendering shared by the MCP tool and the CLI. */
export function formatScrape(result: ScrapeResult): string {
  const lines = [
    `Source: ${result.url}`,
    `Title: ${result.title}`,
    `Status: ${result.status}`,
  ];
  for (const note of result.notes) lines.push(`Note: ${note}`);
  lines.push("", result.markdown);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CLI: npm run scrape -- <url>
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const url = args.join(" ").trim();
  if (!url) {
    console.error('Usage: npm run scrape -- "https://lms.miva.university/my/courses.php"');
    process.exit(1);
  }
  const result = await scrapePage(url);
  process.stdout.write(`${formatScrape(result)}\n`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  main().catch((err: unknown) => {
    if (err instanceof SessionExpiredError) {
      console.error(err.message);
      process.exit(3);
    }
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
