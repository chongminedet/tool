/**
 * V2 Phase 1 local data setup — idempotent, safe to run twice.
 *
 * Creates the zero-setup local stores that replace the old Docker/Postgres
 * requirement:
 *
 *   .data/                 the local data root (gitignored)
 *   .data/app.sqlite       session + KB metadata tables (created by openDataDb)
 *   .data/vectors.lance    LanceDB connection with the doc_chunks table created
 *                          at the canonical schema (embedding_model, metadata
 *                          columns for Phase 5)
 *
 * Nothing here contacts the school site, and no secret is printed: paths only,
 * plus row counts. Run order for a fresh machine:
 *   npm run data:setup  ->  npm run kb:crawl  ->  npm run kb:index
 */
import { closeDataDb, dataDir, ensureDataDir, openDataDb, sessionDbPath, vectorDbPath } from "../src/lib/data.js";
import { CHUNK_TABLE, ensureChunksTable, kbConfig } from "../src/kb/db.js";

async function main(): Promise<void> {
  const { model, dim } = kbConfig();
  ensureDataDir();

  // Relational store: openDataDb() creates every table in one place.
  const db = openDataDb();
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{
      name: string;
    }>
  ).map((r) => r.name);

  // Vector store: create the chunks table with the canonical schema if absent.
  await ensureChunksTable();

  console.log("Local data setup complete (no Docker, no external services).");
  console.log(`Data root:      ${dataDir()}`);
  console.log(`Session store:  ${sessionDbPath()}`);
  console.log(`SQLite tables:  ${tables.join(", ")}`);
  console.log(`Vector store:   ${vectorDbPath()} (table ${CHUNK_TABLE})`);
  console.log(`Embedding:      ${model} (${dim} dims)`);
  console.log("Next: npm run kb:crawl, then npm run kb:index, then npm run kb:ask -- \"your question\".");

  closeDataDb();
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
