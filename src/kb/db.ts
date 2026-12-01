/**
 * Local knowledge-base store — School Help Agent V2, Phase 1.
 *
 * Replaces the M3 Postgres + pgvector layer (and its Docker requirement) with
 * two embedded stores that live in .data/ and need zero setup:
 *
 *   .data/vectors.lance   LanceDB table `doc_chunks` (embeddings + chunk text)
 *   .data/app.sqlite      table `kb_index_meta` (embedding model + dimension)
 *
 * Binding rule 9 is unchanged: index and query FAIL CLOSED when the configured
 * embedding model or dimension differs from what the index holds, so two vector
 * spaces are never mixed. Nothing here prints a path secret or an env secret.
 */
import { connect, makeArrowTable, type Connection, type Table } from "@lancedb/lancedb";
import { ensureDataDir, openDataDb, vectorDbPath } from "../lib/data.js";

export const CHUNK_TABLE = "doc_chunks";

export interface KbConfig {
  model: string;
  dim: number;
}

/** One row of the `doc_chunks` table (metadata columns are Phase 5-ready).
 *  A type alias on purpose: rows are passed straight to LanceDB's `add()`,
 *  which takes `Record<string, unknown>[]`. */
export type ChunkRow = {
  source_url: string;
  /** CRAWL time from the sidecar; never presented as a visible page date. */
  last_updated: string | null;
  chunk_index: number;
  content: string;
  content_hash: string;
  embedding_model: string;
  course_code: string | null;
  content_type: string | null;
  date: string | null;
  vector: Float32Array;
};

export function kbConfig(): KbConfig {
  const provider = (process.env.EMBEDDING_PROVIDER ?? "").trim();
  if (provider !== "local") {
    throw new Error(
      `EMBEDDING_PROVIDER must be "local" (decisions.md binding rule 9: never silently switch providers). Got: "${provider || "(empty)"}"`,
    );
  }
  const model = (process.env.EMBEDDING_MODEL ?? "").trim();
  const dim = Number.parseInt((process.env.EMBEDDING_DIM ?? "").trim(), 10);
  if (!model || !Number.isInteger(dim) || dim <= 0) {
    throw new Error(
      "EMBEDDING_MODEL and EMBEDDING_DIM must be set (expected Xenova/all-MiniLM-L6-v2 and 384; see .env.example).",
    );
  }
  return { model, dim };
}

let dbPromise: Promise<Connection> | null = null;

/** Shared LanceDB connection over .data/vectors.lance (created on demand). */
export async function vectorDb(): Promise<Connection> {
  ensureDataDir();
  if (!dbPromise) dbPromise = connect(vectorDbPath());
  return dbPromise;
}

/** The chunks table, or null when the index has never been built. */
export async function openChunksTable(): Promise<Table | null> {
  const db = await vectorDb();
  const names = await db.tableNames();
  return names.includes(CHUNK_TABLE) ? db.openTable(CHUNK_TABLE) : null;
}

/** The chunks table, created with the canonical schema when missing. */
export async function ensureChunksTable(): Promise<Table> {
  const existing = await openChunksTable();
  if (existing) return existing;
  const { dim } = kbConfig();
  // Schema comes from a probe row so every column (including the Phase 5
  // metadata columns) exists from the very first install. No options: the
  // default vectorColumns maps the "vector" column to a float32 vector.
  const probe = makeArrowTable([
    {
      source_url: "",
      last_updated: "", // schema probe only: null cannot be type-inferred
      chunk_index: 0,
      content: "",
      content_hash: "",
      embedding_model: "",
      course_code: "",
      content_type: "",
      date: "",
      vector: new Float32Array(dim),
    } satisfies ChunkRow,
  ]);
  const db = await vectorDb();
  return db.createEmptyTable(CHUNK_TABLE, probe.schema, { mode: "create" });
}

/**
 * Binding rule 9 (fail closed): the index metadata must match the configured
 * model and dimensions exactly, or indexing/querying refuses to run.
 * Returns quietly when the index has no metadata yet (first run).
 */
export async function assertIndexCompatible(): Promise<void> {
  const { model, dim } = kbConfig();
  const rows = openDataDb().prepare("SELECT key, value FROM kb_index_meta").all() as Array<{
    key: string;
    value: string;
  }>;
  const meta = new Map(rows.map((r) => [r.key, r.value]));
  const heldModel = meta.get("embedding_model");
  const heldDim = meta.get("embedding_dim");
  if (heldModel !== undefined && heldModel !== model) {
    throw new Error(
      `Embedding model mismatch (binding rule 9): index holds "${heldModel}" but EMBEDDING_MODEL is "${model}".\n` +
        `Refusing to mix vector spaces. Rebuild the index with the configured model first.`,
    );
  }
  if (heldDim !== undefined && Number.parseInt(heldDim, 10) !== dim) {
    throw new Error(
      `Embedding dimension mismatch (binding rule 9): index holds ${heldDim} but EMBEDDING_DIM is ${dim}.\n` +
        `Refusing to mix vector spaces. Rebuild the index with the configured dimension first.`,
    );
  }
}

/** Record index metadata after a successful index run (binding rule 9). */
export function writeIndexMeta(): void {
  const { model, dim } = kbConfig();
  const upsert = openDataDb().prepare(
    `INSERT INTO kb_index_meta (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  );
  upsert.run("embedding_model", model);
  upsert.run("embedding_dim", String(dim));
}

/** Chunk count for status surfaces; 0 when the index does not exist yet. */
export async function countChunks(): Promise<number> {
  const table = await openChunksTable();
  if (!table) return 0;
  return table.countRows();
}
