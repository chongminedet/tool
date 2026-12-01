/**
 * V2 Phase 1 indexer — LanceDB (replaces the M3 Postgres/pgvector indexer).
 *
 * Reads fixtures/kb/*.txt (+ .meta.txt sidecars) produced by crawl.ts, chunks
 * the text to roughly 400 tokens or fewer, embeds each chunk with the local
 * MiniLM model (src/kb/embed.ts, sequential: local compute), and stores rows in
 * the local LanceDB table .data/vectors.lance/doc_chunks with source_url,
 * last_updated, chunk_index, content, content_hash, embedding_model and the
 * 384-dim embedding.
 *
 * The metadata columns course_code / content_type / exist for Phase 5 filters;
 * they are written as NULL by this pass (the crawl fixtures carry no such
 * metadata yet) and filled in when that phase lands.
 *
 * last_updated semantics: the column carries the CRAWL time (ISO) from the
 * sidecar. Per docs/kb-seed-list.md none of the pages shows a visible update
 * date, and the WordPress machine metadata must NOT be described as a visible
 * page date — the agent must never present last_updated as one.
 *
 * Idempotent, same contract as the Postgres version: a page whose chunk hashes
 * all match is skipped untouched; a changed page is deleted and re-embedded in
 * full (so a shrunken page cannot leave stale chunks behind). Binding rule 9:
 * fails closed when the configured model/dimensions differ from the index
 * metadata (src/kb/db.ts).
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../lib/config.js";
import {
  assertIndexCompatible,
  ensureChunksTable,
  kbConfig,
  writeIndexMeta,
  type ChunkRow,
} from "./db.js";
import { embedTexts } from "./embed.js";

const MAX_CHUNK_CHARS = 1500; // roughly 350-400 tokens of English prose (~4 chars/token)

const kbDir = join(PROJECT_ROOT, "fixtures", "kb");

interface PageDoc {
  slug: string;
  url: string;
  fetched: string;
  text: string;
}

function loadPages(): PageDoc[] {
  const files = readdirSync(kbDir).filter((f) => f.endsWith(".txt") && !f.endsWith(".meta.txt"));
  const pages: PageDoc[] = [];
  for (const file of files) {
    const slug = file.replace(/\.txt$/, "");
    const text = readFileSync(join(kbDir, file), "utf8");
    const meta = readFileSync(join(kbDir, `${slug}.meta.txt`), "utf8");
    const url = /^url:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? "";
    const fetched = /^fetched:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? new Date().toISOString();
    if (!url) throw new Error(`fixtures/kb/${slug}.meta.txt has no url: line.`);
    pages.push({ slug, url, fetched, text });
  }
  return pages;
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** SQL string literal for a LanceDB `where` predicate (URLs are trusted, still escaped). */
function sqlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Pack paragraphs into chunks of at most MAX_CHUNK_CHARS; split oversize
 *  paragraphs on sentence-ish boundaries. Never invents content. */
export function chunkText(text: string): string[] {
  const paragraphs = text
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  const flush = (): void => {
    if (current) {
      chunks.push(current);
      current = "";
    }
  };
  for (const p of paragraphs) {
    if (p.length > MAX_CHUNK_CHARS) {
      flush();
      let rest = p;
      while (rest.length > MAX_CHUNK_CHARS) {
        let cut = rest.lastIndexOf(". ", MAX_CHUNK_CHARS);
        if (cut < Math.floor(MAX_CHUNK_CHARS / 2)) cut = MAX_CHUNK_CHARS;
        chunks.push(rest.slice(0, cut + 1).trim());
        rest = rest.slice(cut + 1).trim();
      }
      current = rest;
      continue;
    }
    if (current && current.length + 1 + p.length > MAX_CHUNK_CHARS) {
      flush();
    }
    current = current ? `${current}\n${p}` : p;
  }
  flush();
  return chunks;
}

async function main(): Promise<void> {
  const { model } = kbConfig();
  const pages = loadPages();
  if (pages.length === 0) {
    throw new Error("No crawled pages found in fixtures/kb. Run: npm run kb:crawl");
  }
  assertIndexCompatible(); // binding rule 9: fail closed on mismatch
  const table = await ensureChunksTable();

  let pagesUnchanged = 0;
  let pagesReindexed = 0;
  let chunksStored = 0;
  let chunksSkipped = 0;
  let staleRows = 0;

  for (const page of pages) {
    const chunks = chunkText(page.text);
    const where = `source_url = ${sqlQuote(page.url)}`;
    const existing = await table
      .query()
      .where(where)
      .select(["chunk_index", "content_hash"])
      .limit(10_000)
      .toArray();
    const have = new Map<number, string>(
      existing.map((r) => [Number(r.chunk_index), String(r.content_hash)]),
    );

    const unchanged =
      have.size === chunks.length && chunks.every((content, i) => have.get(i) === sha256(content));
    if (unchanged) {
      pagesUnchanged += 1;
      chunksSkipped += chunks.length;
      continue;
    }

    // Changed page: drop every row for this source_url, then re-add all of its
    // chunks (a page that shrank must not leave stale chunks behind).
    if (existing.length > 0) {
      await table.delete(where);
      staleRows += existing.length;
    }

    const rows: ChunkRow[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const content = chunks[i];
      const [vec] = await embedTexts([content]); // sequential: local compute only
      rows.push({
        source_url: page.url,
        last_updated: page.fetched,
        chunk_index: i,
        content,
        content_hash: sha256(content),
        embedding_model: model,
        course_code: null, // Phase 5 fills the metadata columns
        content_type: null,
        date: null,
        vector: new Float32Array(vec),
      });
      chunksStored += 1;
    }
    await table.add(rows);
    pagesReindexed += 1;
  }

  writeIndexMeta(); // binding rule 9: record model + dim with the index

  const total = await table.countRows();
  console.log(
    `Index complete: ${pages.length} pages (${pagesUnchanged} unchanged, ${pagesReindexed} reindexed).`,
  );
  console.log(`Chunks stored this run: ${chunksStored}; unchanged: ${chunksSkipped}; stale rows removed: ${staleRows}.`);
  console.log(`Rows in doc_chunks: ${total}`);
  console.log(`Embedding model: ${model} (local MiniLM, mean pooling, normalized).`);
  console.log("last_updated records the CRAWL time; the pages show no visible update date (docs/kb-seed-list.md).");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
