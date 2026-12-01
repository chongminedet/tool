/**
 * Local data root — School Help Agent V2, Phase 1 (zero-setup embedded stores).
 *
 * Everything the app persists now lives under <project>/.data, which is
 * gitignored. No Docker, no Postgres, no external services:
 *
 *   .data/app.sqlite         relational store: session cookies, localStorage
 *                            (the SIS JWT), the Moodle sesskey and the KB
 *                            index metadata (better-sqlite3, synchronous)
 *   .data/vectors.lance      LanceDB vector store for KB doc embeddings
 *   .data/storage-state.json transient Playwright storageState written by
 *                            `npm run login`, imported into SQLite, then deleted
 *
 * Secrets live in this folder: it must never be committed (see .gitignore) and
 * nothing here is ever logged or printed (hard constraint 5).
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { PROJECT_ROOT } from "./config.js";

/** `.data` folder (override with DATA_DIR for tests). */
export function dataDir(): string {
  const raw = (process.env.DATA_DIR ?? "./.data").trim() || "./.data";
  return resolve(PROJECT_ROOT, raw);
}

export function ensureDataDir(): string {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function sessionDbPath(): string {
  return join(dataDir(), "app.sqlite");
}

export function vectorDbPath(): string {
  return join(dataDir(), "vectors.lance");
}

/** Playwright storageState landing spot for `npm run login` (transient). */
export function storageStatePath(): string {
  return join(dataDir(), "storage-state.json");
}

let db: Database.Database | null = null;

/**
 * One process-wide connection to .data/app.sqlite. better-sqlite3 is fully
 * synchronous, so no queue entry and no await point is involved. WAL keeps
 * the chat bridge, the MCP server and the CLIs from blocking each other.
 * All tables are created here so every caller sees the same schema.
 */
export function openDataDb(): Database.Database {
  if (db) return db;
  ensureDataDir();
  db = new Database(sessionDbPath());
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS cookies (
      domain    TEXT NOT NULL,
      path      TEXT NOT NULL,
      name      TEXT NOT NULL,
      value     TEXT NOT NULL,
      expires   INTEGER NOT NULL,
      httpOnly  INTEGER NOT NULL DEFAULT 0,
      secure    INTEGER NOT NULL DEFAULT 0,
      sameSite  TEXT,
      PRIMARY KEY (domain, path, name)
    );
    CREATE TABLE IF NOT EXISTS local_storage (
      origin TEXT NOT NULL,
      name   TEXT NOT NULL,
      value  TEXT NOT NULL,
      PRIMARY KEY (origin, name)
    );
    CREATE TABLE IF NOT EXISTS session_meta (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS kb_index_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    -- Performance item 1: persistent HTTP read cache. Makes readPage results
    -- survive process restarts (keyed by the exact request URL, TTL enforced
    -- by the caller with readCacheTtlSeconds). Bodies live in .data/ next to
    -- the cookies (gitignored, never logged). Cleared on a fresh login
    -- (store.importAuthFile) and after any LMS write (read.invalidateReadCache).
    CREATE TABLE IF NOT EXISTS http_cache (
      url        TEXT PRIMARY KEY,
      status     INTEGER NOT NULL,
      final_url  TEXT,
      body       TEXT NOT NULL,
      fetched_at INTEGER NOT NULL
    );
  `);
  return db;
}

/** Close the shared connection (tests and short-lived CLIs). */
export function closeDataDb(): void {
  db?.close();
  db = null;
}
