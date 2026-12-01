/**
 * Cross-process lock for school-account access (PM M5 task 2026-11-24,
 * mandatory per the PM ruling and the Kimi M4 review recommendation).
 *
 * The in-process promise queue serializes HTTP INSIDE one process; this file
 * lock excludes CONCURRENT PROCESSES. Every process that touches the school
 * account (ticket tools and the tool CLIs: video-progress, courses, exams,
 * exam-qr, tickets) must acquire it and release it in a finally block. The
 * public-site kb scripts do NOT need it.
 *
 * Mechanics: school-account.lock in the project root (gitignored) holds the
 * holder PID and acquisition timestamp. A second process waits briefly and
 * then refuses with a clear message. STALE STEAL: if the holder PID no longer
 * exists or the lock is older than LOCK_STALE_MS, the lock is stolen with a
 * loud message (a crashed process must never wedge the account).
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "./config.js";

const LOCK_FILE = join(PROJECT_ROOT, "school-account.lock");
/** Documented stale timeout: a lock older than this is assumed abandoned. */
const LOCK_STALE_MS = 10 * 60 * 1000;
const WAIT_TIMEOUT_MS = 30 * 1000;
const WAIT_POLL_MS = 500;

interface LockHolder {
  pid: number;
  acquiredAt: string;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readHolder(): LockHolder | null {
  try {
    return JSON.parse(readFileSync(LOCK_FILE, "utf8")) as LockHolder;
  } catch {
    return null;
  }
}

/**
 * Acquire the school-account lock. Waits up to WAIT_TIMEOUT_MS for a live
 * holder, steals stale locks loudly, then refuses. Returns a release function.
 */
export async function acquireSchoolAccountLock(who: string): Promise<() => void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  for (;;) {
    if (!existsSync(LOCK_FILE)) {
      try {
        writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() } satisfies LockHolder), { flag: "wx" });
        return makeRelease(who);
      } catch {
        // lost the create race; loop and evaluate the winner's lock
      }
      continue;
    }
    const holder = readHolder();
    const age = holder ? Date.now() - Date.parse(holder.acquiredAt) : Number.POSITIVE_INFINITY;
    const dead = holder ? !pidAlive(holder.pid) : true;
    const stale = dead || age > LOCK_STALE_MS;
    if (stale) {
      console.warn(
        `[lock] STALE school-account.lock (holder pid ${holder?.pid ?? "?"}, age ${Math.round(age / 1000)} s) is being stolen by ${who} (pid ${process.pid}).`,
      );
      try {
        unlinkSync(LOCK_FILE);
      } catch {
        // someone else stole it first; re-loop
      }
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `School account is busy: ${who} waited ${WAIT_TIMEOUT_MS / 1000} s for school-account.lock held by pid ${holder?.pid}.\n` +
          `Retry shortly. If that process crashed, delete school-account.lock or wait for the stale steal.`,
      );
    }
    await new Promise((r) => setTimeout(r, WAIT_POLL_MS));
  }
}

function makeRelease(who: string): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const holder = readHolder();
    if (holder && holder.pid === process.pid) {
      try {
        unlinkSync(LOCK_FILE);
      } catch {
        // already gone
      }
    } else {
      console.warn(`[lock] ${who}: lock was stolen while held; nothing to release.`);
    }
  };
}
