/**
 * Lock self-test (PM M5 task 2026-11-24): proves the cross-process
 * school-account lock works. The parent acquires the lock, spawns a child
 * probe process (which must be REFUSED while the parent holds it), then
 * releases and lets the probe succeed. No school HTTP is involved.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { PROJECT_ROOT } from "../src/lib/config.js";
import { acquireSchoolAccountLock } from "../src/lib/lock.js";

function runProbe(): { status: number | null; out: string } {
  // shell: true because npx is npx.cmd on Windows (spawnSync cannot exec .cmd
  // without a shell).
  const r = spawnSync("npx tsx scripts/lock-probe.ts", {
    cwd: PROJECT_ROOT,
    encoding: "utf8",
    timeout: 90_000,
    shell: true,
  });
  const errText = r.error ? ` spawn error: ${r.error.message}` : "";
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}${errText}`.trim() };
}

async function main(): Promise<void> {
  console.log("lock self-test: acquiring the lock in this process (pid " + process.pid + ")...");
  const release = await acquireSchoolAccountLock("lock-selftest");
  console.log("lock self-test: held. Spawning a child probe (must be refused)...");

  // The probe waits up to 30 s; shorten the test by killing the wait: the probe
  // itself refuses after its own timeout. For a fast verdict we simply run it.
  const whileHeld = runProbe();
  console.log(`lock self-test: child probe while held -> exit ${whileHeld.status}`);
  console.log(`  ${whileHeld.out.split("\n").join("\n  ")}`);

  release();
  console.log("lock self-test: released. Spawning a child probe (must acquire)...");
  const afterRelease = runProbe();
  console.log(`lock self-test: child probe after release -> exit ${afterRelease.status}`);
  console.log(`  ${afterRelease.out.split("\n").join("\n  ")}`);

  const refusedWhileHeld = whileHeld.status === 1 && whileHeld.out.includes("REFUSED");
  const acquiredAfter = afterRelease.status === 0 && afterRelease.out.includes("ACQUIRED");
  if (refusedWhileHeld && acquiredAfter) {
    console.log("lock self-test: PASS");
    process.exit(0);
  }
  console.log("lock self-test: FAIL");
  process.exit(1);
}

void main();
