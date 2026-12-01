/**
 * V2 Phase 1 ask — local LanceDB vector search (replaces the pgvector scan).
 *
 * askDocs(question) embeds the question with the SAME local model used for
 * indexing, runs a cosine vector search over .data/vectors.lance/doc_chunks
 * (exact scan: no ANN index is built, same design decision as the M3 corpus),
 * and returns the hits above the similarity threshold with score, source_url
 * and chunk text. EVERY hit carries its source_url so answers can always be
 * cited.
 *
 * BELOW threshold it returns NOTHING — never a guess (constraint 6). The CLI
 * then prints the plain-text no-answer message with the public support routes
 * from docs/kb-seed-list.md. With no index on disk it also returns nothing:
 * an empty local store is "nothing known", not an error to paper over.
 */
import { assertIndexCompatible, kbConfig, openChunksTable } from "./db.js";
import { embedTexts } from "./embed.js";

/**
 * Similarity threshold (cosine similarity = 1 - cosine distance).
 * PM provisional 2026-11-24: start at 0.35 and tune after the user tries real
 * questions. Held in one constant on purpose.
 */
export const SIMILARITY_THRESHOLD = 0.35;

const TOP_K = 5;
/** Over-fetch, then apply the model filter and the threshold in JS. */
const CANDIDATES = 25;

export interface DocHit {
  score: number;
  source_url: string;
  content: string;
}

export async function askDocs(question: string): Promise<DocHit[]> {
  const { model } = kbConfig();
  const table = await openChunksTable();
  if (!table) return []; // index not built yet → nothing known, never a guess
  assertIndexCompatible(); // binding rule 9: fail closed on mismatch
  const [qvec] = await embedTexts([question]);
  const rows = await table
    .vectorSearch(new Float32Array(qvec))
    .distanceType("cosine")
    .limit(CANDIDATES)
    .toArray();
  return rows
    .filter((r) => String(r.embedding_model) === model)
    .map((r) => ({
      score: 1 - Number(r._distance), // cosine distance -> cosine similarity
      source_url: String(r.source_url),
      content: String(r.content),
    }))
    .filter((h) => Number.isFinite(h.score) && h.score >= SIMILARITY_THRESHOLD)
    .slice(0, TOP_K);
}

function printAnswer(question: string, hits: DocHit[]): void {
  console.log(`Question: ${question}`);
  if (hits.length === 0) {
    console.log(`No answer found in the indexed MIVA documentation (similarity below ${SIMILARITY_THRESHOLD}).`);
    console.log("I don't know from the indexed MIVA documentation. For help, use the public support routes:");
    console.log("  Contact page: https://miva.edu.ng/contact/");
    console.log("  Email: help@miva.university");
    console.log("  Phone: +234 700 044 4000");
    console.log("  WhatsApp: +234 913 230 0000");
    return;
  }
  console.log(`Top matches (cosine similarity, threshold ${SIMILARITY_THRESHOLD}):`);
  for (const hit of hits) {
    console.log("");
    console.log(`score: ${hit.score.toFixed(4)} | source: ${hit.source_url}`);
    console.log(hit.content);
  }
}

async function main(): Promise<void> {
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) {
    console.error('Usage: npm run kb:ask -- "your question"');
    process.exit(1);
  }
  const hits = await askDocs(question);
  printAnswer(question, hits);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
