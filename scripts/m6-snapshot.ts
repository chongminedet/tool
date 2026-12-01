/**
 * M6 nightly video snapshot (PM M6 task 2026-11-24; decisions.md section 6).
 *
 * Calls the existing getVideoProgress function by IMPORT (never shells out),
 * and writes one snapshot file per local night into SNAPSHOT_DIR
 * (default ./snapshots, gitignored).
 *
 * WEEK BOUNDARY and FILENAME (this script owns them, per decisions.md
 * section 6): everything is computed from the LOCAL clock, never UTC. The
 * week start is Monday 00:00 local. The filename carries the local date AND
 * the week start it belongs to, e.g.
 *   snapshot-2026-11-24-week-2026-11-23.json
 * (today Tue 2026-11-24 belongs to the week starting Mon 2026-11-23 00:00
 * local). IDEMPOTENCY: one snapshot per local date; re-running the same night
 * OVERWRITES that night's file.
 *
 * CONTENT: plain JSON with per-course and per-activity states and source
 * URLs. It contains NO cookies, tokens or JWT (it lives on disk; .gitignore
 * covers snapshots/).
 *
 * FALLBACK ROLE (note only, not built here): this file is the fallback basis
 * for the weekly count when the LMS page exposes no timestamps:
 *   thisWeek = today's snapshot MINUS the last snapshot dated before the
 *   Monday 00:00 local boundary (equivalently the sum of nightly diffs since
 *   week start; the today-minus-yesterday diff only identifies newly-completed
 *   ids and is NOT the weekly count — PM M2 ruling Q5). onPace is
 *   intentionally NOT built in this milestone.
 *
 * LOCK: acquires the school-account lock before touching school surfaces; if
 * the lock is held the run logs a skipped note and exits ZERO (a missed
 * snapshot night is tolerable, the next night overwrites/complements).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../src/lib/config.js";
import { acquireSchoolAccountLock } from "../src/lib/lock.js";
import { getVideoProgress, type CourseReport } from "../src/tools/get-video-progress.js";

const SNAPSHOT_DIR = join(
  PROJECT_ROOT,
  (process.env.SNAPSHOT_DIR ?? "./snapshots").trim() || "./snapshots",
);

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Local wall-clock date as YYYY-MM-DD (never UTC). */
function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local wall-clock datetime as YYYY-MM-DDTHH:mm:ss (never UTC). */
function localDateTime(d: Date): string {
  return `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Monday 00:00 local of the week containing d (local time, never UTC). */
function weekStartLocal(d: Date): Date {
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const daysSinceMonday = (monday.getDay() + 6) % 7; // Mon=0 ... Sun=6
  monday.setDate(monday.getDate() - daysSinceMonday);
  return monday;
}

interface SnapshotActivity {
  name: string;
  state: string;
  sourceUrl: string;
}

interface SnapshotCourse {
  courseId: string;
  code: string;
  name: string;
  sourceUrl: string;
  activities: SnapshotActivity[];
}

interface SnapshotFile {
  note: string;
  generated_at_local: string;
  local_date: string;
  week_start_local: string;
  week_start_weekday: string;
  courses: SnapshotCourse[];
}

function toSnapshot(reports: CourseReport[], now: Date, weekStart: Date): SnapshotFile {
  return {
    note:
      "Nightly video progress snapshot. Plain data only: NO cookies, tokens or JWT are stored. " +
      "Fallback basis for the weekly count: thisWeek = today's snapshot minus the last snapshot " +
      "dated before the Monday 00:00 local boundary (PM M2 ruling Q5). onPace is not built yet.",
    generated_at_local: localDateTime(now),
    local_date: localDate(now),
    week_start_local: localDateTime(weekStart),
    week_start_weekday: "Monday",
    courses: reports.map((r) => ({
      courseId: r.courseId,
      code: r.code,
      name: r.name,
      sourceUrl: r.sourceUrl,
      activities: r.activities.map((a) => ({ name: a.activity, state: a.state, sourceUrl: a.sourceUrl })),
    })),
  };
}

async function main(): Promise<number> {
  // Returns the process exit code and NEVER calls process.exit inside the
  // lock try/catch: exiting there would skip the finally release. The caller
  // exits with the returned code afterwards.
  const now = new Date();
  const weekStart = weekStartLocal(now);
  const date = localDate(now);

  let release: (() => void) | null = null;
  try {
    release = await acquireSchoolAccountLock("m6-snapshot");
  } catch (err) {
    console.log(
      `snapshot: SKIPPED (school account busy: ${err instanceof Error ? err.message.split("\n")[0] : String(err)})`,
    );
    console.log("snapshot: nothing fetched and nothing written; exit 0 per the M6 skip rule.");
    return 0;
  }

  try {
    console.log(`Nightly video snapshot for ${date} (week starting ${localDateTime(weekStart)} local, Monday).`);
    const reports = await getVideoProgress();
    const snapshot = toSnapshot(reports, now, weekStart);
    mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const fileName = `snapshot-${date}-week-${localDate(weekStart)}.json`;
    const filePath = join(SNAPSHOT_DIR, fileName);
    writeFileSync(filePath, JSON.stringify(snapshot, null, 2), "utf8");

    const courseCount = snapshot.courses.length;
    const activityCount = snapshot.courses.reduce((n, c) => n + c.activities.length, 0);
    const byState: Record<string, number> = {};
    for (const c of snapshot.courses) {
      for (const a of c.activities) byState[a.state] = (byState[a.state] ?? 0) + 1;
    }
    console.log(`Snapshot written: snapshots/${fileName}`);
    console.log(`Week boundary check: today ${date} belongs to the week starting ${localDate(weekStart)} (Monday 00:00 local).`);
    console.log(`Counts: ${courseCount} courses, ${activityCount} video activities (${Object.entries(byState).map(([k, v]) => `${k} ${v}`).join(", ")}).`);
    console.log("Idempotency: one snapshot per local date; re-running the same night overwrites this file.");
    console.log("No cookies, tokens or JWT are stored in the snapshot.");
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/queue is reserved/i.test(msg)) {
      console.log("snapshot: SKIPPED (a prepared ticket submission is holding the school-account queue).");
      console.log("snapshot: nothing written; exit 0 per the M6 skip rule.");
      return 0;
    }
    console.error(`snapshot: FAILED to produce a snapshot: ${msg}`);
    return 1;
  } finally {
    release?.();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href) {
  void main()
    .then((code) => {
      process.exit(code);
    })
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
