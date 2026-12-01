/**
 * Minimal environment configuration for M1.
 *
 * Values come from the process environment. If a .env file exists in the
 * project root it is loaded first (Node's built-in loader — no dotenv
 * dependency). No secrets belong in .env; see docs/decisions.md "Proposed
 * environment variables" for the naming contract.
 */
import { existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const envFile = join(PROJECT_ROOT, ".env");
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export function requireEnv(name: string, hint: string): string {
  const v = (process.env[name] ?? "").trim();
  if (!v) {
    throw new Error(
      `Missing ${name}. ${hint}\nCopy .env.example to .env and fill it in (never put secrets in that file).`,
    );
  }
  return v;
}

/** Canonical school-site origin (no trailing slash). */
export function baseUrl(): string {
  return requireEnv(
    "BASE_URL",
    "Set it to the school-site origin, e.g. https://lms.miva.university (see docs/site-map.md).",
  ).replace(/\/+$/, "");
}

/** Site login path relative to BASE_URL, or an absolute login URL (CAS). */
export function loginPath(): string {
  return requireEnv(
    "LOGIN_PATH",
    "Set it to the site login path, e.g. /login/index.php (see docs/site-map.md).",
  );
}

/**
 * Expected dashboard marker — the rendered page title that confirms a
 * successful login (PM ruling 2026-11-24). Optional: when empty, login-once
 * falls back to its KNOWN_TITLE anchor. This was originally specified as a
 * CSS selector; under the ruling it temporarily holds the verified title text
 * until fixtures/portal/dashboard-captured.html is captured and a VERIFIED
 * selector in src/selectors.ts takes over for subsequent logins.
 */
export function dashboardMarker(): string {
  return (process.env.DASHBOARD_MARKER ?? "").trim();
}

/**
 * LEGACY login-state path (V2 Phase 1): the session now lives in
 * .data/app.sqlite. This path only names where an old auth.json may still be
 * lying around — store.migrateLegacyAuthFile() imports it once and deletes it.
 */
export function authStatePath(): string {
  const raw = (process.env.AUTH_STATE_PATH ?? "./auth.json").trim() || "./auth.json";
  return resolve(PROJECT_ROOT, raw);
}

/** Read-cache TTL in front of the request queue (default 600 s = 10 minutes). */
export function readCacheTtlSeconds(): number {
  const raw = (process.env.READ_CACHE_TTL_SECONDS ?? "600").trim();
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(
      `READ_CACHE_TTL_SECONDS must be a non-negative number of seconds (got "${raw}").`,
    );
  }
  return n;
}

/**
 * origin + path only. Query strings and fragments are dropped before any
 * logging: CAS URLs can carry one-time ticket tokens, which are secrets
 * (docs/decisions.md binding rule 10).
 */
export function originAndPath(urlLike: string | URL): string {
  const u = typeof urlLike === "string" ? new URL(urlLike) : urlLike;
  return u.origin + u.pathname;
}
