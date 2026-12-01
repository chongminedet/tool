/**
 * M6 canary self-test (PM M6 task 2026-11-24): unit-style demonstration of
 * the two message paths that cannot be safely triggered against the live
 * site, without any school HTTP:
 *   1. the SUSPICIOUS RENDER rule (course heading present, zero activity
 *      rows) — the M2 truncated-response anomaly case;
 *   2. the fingerprint DIFF output (selector name, expected count, actual
 *      count) with a non-zero verdict.
 * Touches no network, no school surface, no write.
 */
import { compareFingerprints, evaluateCoursePage } from "../src/canary.js";

function show(label: string, lines: string[]): void {
  console.log(`== ${label} ==`);
  if (lines.length === 0) {
    console.log("(no findings)");
    return;
  }
  for (const l of lines) console.log(`  FINDING: ${l}`);
}

show(
  "suspicious render path (heading present, zero activity rows)",
  evaluateCoursePage("361", "MTH 101 - Elementary Mathematics I", 0),
);
show(
  "healthy contrast (heading present, 135 activity rows)",
  evaluateCoursePage("361", "MTH 101 - Elementary Mathematics I", 135),
);
show(
  "fingerprint diff path (simulated drift: expected 135 rows, actual 9; one selector appeared)",
  compareFingerprints(
    { "li.activity": 135, ".activity-completion-indicator.complete_icon": 4 },
    { "li.activity": 9, ".activity-completion-indicator.complete_icon": 4, "a[href*='login/logout.php']": 2 },
  ),
);
show(
  "fingerprint match contrast (no drift)",
  compareFingerprints({ "li.activity": 135 }, { "li.activity": 135 }),
);

console.log("self-test complete (no network used).");
