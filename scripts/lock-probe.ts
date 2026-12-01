/**
 * Lock probe (used by scripts/lock-selftest.ts): attempts to acquire the
 * school-account lock with a short wait and reports the outcome. Exit 0 if
 * acquired, 1 if refused.
 */
import { acquireSchoolAccountLock } from "../src/lib/lock.js";

async function main(): Promise<void> {
  try {
    const release = await acquireSchoolAccountLock("lock-probe");
    console.log("lock-probe: ACQUIRED");
    release();
    process.exit(0);
  } catch (err) {
    console.log(`lock-probe: REFUSED (${err instanceof Error ? err.message.split("\n")[0] : String(err)})`);
    process.exit(1);
  }
}

void main();
