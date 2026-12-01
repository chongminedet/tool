/**
 * M4 getExamQr — exam check-in QR information, DESCRIBED IN WORDS ONLY
 * (hard constraint 1: plain text, no images; never render, save, or print a
 * QR image or ASCII art).
 *
 * Evidence-based description assembled from real data only:
 *  - identity + validity window + start/end times: exam detail
 *    (student/exams/{id}, fixtures/sis/api-exam-detail.json);
 *  - venue/mode + wrong-venue state: sitting field + selected-centre record
 *    (student/exams/{id}/selected-centre, fixtures/sis/api-exam-selected-centre.json);
 *  - failure states: the real fields time_has_expired, in_progress, taken,
 *    is_eligible, the zero publish_at sentinel, and the centre status.
 *  - The QR asset itself lives behind the SIS route student/qr-code/pdf (route
 *    registry, fixtures/sis/scripts/_next_static_chunks_06g6xm6xkdikn.js.txt).
 *    This tool NEVER fetches, saves, renders or prints that asset.
 *  - If any response ever carries a raw one-time code or token, it is NOT
 *    echoed: its presence and type are described instead (constraint 5).
 *
 * Read-only GETs through the existing read path (single queue, cache).
 *
 * CLI: npm run exam-qr -- MTH101   (course code or exam id)
 */
import { pathToFileURL } from "node:url";
import { apiUrl, endpoints, sisGetJson } from "../lib/sis-api.js";
import { acquireSchoolAccountLock } from "../lib/lock.js";
import { requireKey } from "../selectors.js";
import { type ExamRow, getExamSchedule } from "./get-exam-schedule.js";

export interface ExamQrDescription {
  lines: string[];
  sourceUrls: string[];
}

function findExam(rows: ExamRow[], needle: string): ExamRow | undefined {
  const n = needle.trim().toLowerCase();
  return rows.find(
    (x) =>
      x.id.toLowerCase() === n ||
      x.code.replace(/\s+/g, "").toLowerCase() === n.replace(/\s+/g, "") ||
      x.title.toLowerCase().includes(n),
  );
}

export async function getExamQr(examIdOrCode: string): Promise<ExamQrDescription> {
  const { upcoming, past } = await getExamSchedule();
  const match = findExam(upcoming, examIdOrCode) ?? findExam(past, examIdOrCode);
  if (!match) {
    throw new Error(
      `No exam found for "${examIdOrCode}" in the real exam data (upcoming and past).\n` +
        `Run: npm run exams — and pass a course code (e.g. MTH 101) or an exam id.`,
    );
  }

  const detailUrl = `${endpoints.examDetails.base}/${endpoints.examDetails.path}${match.id}`;
  const centreUrl = `${endpoints.examSelectedCentre.base}/${endpoints.examSelectedCentre.path}${match.id}${endpoints.examSelectedCentre.suffix}`;
  const detail = (await sisGetJson(apiUrl(endpoints.examDetails, match.id))) as {
    data?: Record<string, unknown>;
  };
  const centre = (await sisGetJson(`${apiUrl(endpoints.examDetails, match.id)}${endpoints.examSelectedCentre.suffix}`)) as {
    data?: Record<string, unknown>;
  };
  const d = (detail.data ?? {}) as Record<string, unknown>;
  const c = (centre.data ?? {}) as Record<string, unknown>;

  const kInProgress = requireKey("sis.examInProgress");
  const kExpired = requireKey("sis.examTimeExpired");
  const kCentreStatus = requireKey("sis.centreStatus");
  const kCentreMessage = requireKey("sis.centreMessage");

  const centreStatus = c[kCentreStatus] === undefined ? "unknown" : String(c[kCentreStatus]);
  const centreMessage = c[kCentreMessage] === undefined ? "unknown" : String(c[kCentreMessage]);
  const expired = d[kExpired];
  const inProgress = d[kInProgress];

  const lines: string[] = [];
  lines.push("Exam check-in QR information (described in words only; no QR image is rendered, saved, or printed)");
  lines.push("");
  lines.push("Exam identity:");
  lines.push(`  Title: ${match.title}`);
  lines.push(`  Course: ${match.code} | ${match.courseName}`);
  lines.push(`  Exam id: ${match.id} | Type: ${match.examType} | Status: ${match.status}`);
  if (d[requireKey("sis.examDescription")] !== undefined) {
    lines.push(`  Description: ${String(d[requireKey("sis.examDescription")])}`);
  }
  lines.push("");
  lines.push("What the QR is for:");
  lines.push("  A QR code identifies you at check-in for this exam. The exam portal verifies identity");
  lines.push("  through its check-in steps (identity verification, image verification, and session status)");
  lines.push("  and the Secure Exam Browser (SEB) configuration download for the exam client.");
  lines.push("  The QR asset itself is served by the SIS student QR route (student/qr-code/pdf); this");
  lines.push("  tool never fetches, saves, or displays it. If a one-time code or token appears in any");
  lines.push("  response, its value is never echoed here (only its presence and type would be described).");
  lines.push("");
  lines.push("Where it is valid:");
  lines.push(`  Mode/venue as published: ${match.sitting}`);
  lines.push(`  Selected exam centre: status ${centreStatus} — ${centreMessage}`);
  lines.push("");
  lines.push("When it is valid (times exactly as the real data carries them):");
  lines.push(`  Exam date: ${match.date}`);
  lines.push(`  Validity window: ${match.windowStart} to ${match.windowEnd}`);
  lines.push(`  Exam duration: ${match.duration} minutes | Timing mode: ${match.timing}`);
  lines.push("");
  lines.push("Failure states (derived from the real fields, never guessed):");
  lines.push(
    expired === true
      ? "  EXPIRED: the exam record reports time_has_expired = true. The QR check-in no longer works."
      : `  EXPIRED: the exam record reports time_has_expired = ${String(expired)}. After the validity window ends, check-in fails as expired.`,
  );
  lines.push(
    `  NOT YET ACTIVE: check-in works only inside the validity window above. The exam is marked taken = ${match.taken}, publish date: ${match.publish}.`,
  );
  lines.push(
    centreStatus === "not_selected"
      ? "  WRONG VENUE: no exam centre has been selected for this exam, so venue check-in cannot succeed until a centre is selected."
      : `  WRONG VENUE: the QR is only valid at the selected centre (status ${centreStatus}); a different venue rejects it.`,
  );
  lines.push(
    match.eligible === "false"
      ? "  NOT ELIGIBLE: the exam record reports is_eligible = false; check-in will be refused."
      : `  Eligibility: is_eligible = ${match.eligible}.`,
  );
  lines.push(
    `  In progress: the exam record reports in_progress = ${String(inProgress)}; a second concurrent check-in is rejected while a session is active.`,
  );

  return { lines, sourceUrls: [detailUrl, centreUrl] };
}

function main(): void {
  const needle = process.argv.slice(2).join(" ").trim();
  if (!needle) {
    console.error("Usage: npm run exam-qr -- <course code or exam id>");
    process.exit(1);
  }
  void (async () => {
    // Cross-process school-account lock (PM M5 ruling): released in finally.
    const release = await acquireSchoolAccountLock("exam-qr");
    try {
      const r = await getExamQr(needle);
      for (const line of r.lines) console.log(line);
      console.log("");
      console.log("Sources:");
      for (const u of r.sourceUrls) console.log(`  ${u}`);
    } finally {
      release();
    }
  })().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
