/**
 * Local MiniLM embeddings (M3; decisions.md section 2; PM M3 task 2026-11-24).
 *
 * Provider: local @huggingface/transformers 4.3.2 with Xenova/all-MiniLM-L6-v2,
 * feature extraction with MEAN pooling and NORMALIZED output, 384 dimensions.
 * The first run downloads the model once into EMBEDDING_CACHE_DIR; afterwards
 * inference is local and free. Chunks stay at roughly 400 tokens or fewer.
 *
 * Note on concurrency: embedding is LOCAL compute, so the sequential loop here
 * is intentional and allowed (the single-queue rule covers school/miva HTTP,
 * not model inference). No Promise.all is used anywhere.
 */
import { resolve } from "node:path";
import { pipeline, env } from "@huggingface/transformers";
import { PROJECT_ROOT } from "../lib/config.js";
import { kbConfig } from "./db.js";

type TensorLike = { data: Float32Array | Float64Array };
type ExtractorFn = (
  text: string,
  opts: { pooling: "mean"; normalize: boolean },
) => Promise<TensorLike>;

let extractor: ExtractorFn | null = null;

async function getExtractor(): Promise<ExtractorFn> {
  if (extractor) return extractor;
  const { model, dim } = kbConfig();
  const cacheDir = resolve(
    PROJECT_ROOT,
    (process.env.EMBEDDING_CACHE_DIR ?? "./cache/embedding-models").trim() || "./cache/embedding-models",
  );
  // Cache the downloaded model inside the project (gitignored "cache/").
  env.cacheDir = cacheDir;
  console.error(`Loading local embedding model ${model} (first run downloads it once to cache)...`);
  const pipe = await pipeline("feature-extraction", model);
  extractor = pipe as unknown as ExtractorFn;
  console.error(`Embedding model ready (${dim} dims, mean pooling, normalized).`);
  return extractor;
}

/** Embed texts one at a time with the SAME model used for indexing. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  const { dim } = kbConfig();
  const pipe = await getExtractor();
  const out: number[][] = [];
  for (const text of texts) {
    const tensor = await pipe(text, { pooling: "mean", normalize: true });
    const vec = Array.from(tensor.data);
    if (vec.length !== dim) {
      throw new Error(
        `Embedding dimension mismatch (binding rule 9): model returned ${vec.length} dims, EMBEDDING_DIM is ${dim}.`,
      );
    }
    out.push(vec);
  }
  return out;
}
