/**
 * M4 getExamSchedule — upcoming and past exams per course (exam-portal JSON
 * API at exam-portal-be.miva.university).
 *
 * Endpoints: student/exams/upcoming and student/exams/past (provenance in
 * src/lib/sis-api.ts; field keys in src/selectors.ts sis group, VERIFIED
 * against fixtures/sis/api-exams-upcoming.json and api-exams-past.json).
 *
 * NEVER invents a date or deadline: fields absent in the real data print as
 * "not published". Every record line carries its origin+path source URL.
 * Read-only GETs through the existing read path (single queue, 10-min cache).
 *
 * CLI: npm run exams
 */
import { pathToFileURL } from "node:url";
import { apiUrl, endpoints, sisGetJson } from "../lib/sis-api.js";
import { acquireSchoolAccountLock } from "../lib/lock.js";
import { optionalKey, requireKey } from "../selectors.js";

export interface ExamRow {
  id: string;
  courseName: string;
  code: string;
  title: string;
  date: string;
  timing: string;
  sitting: string;
  duration: string;
  windowStart: string;
  windowEnd: string;
  status: string;
  taken: string;
  examType: string;
  publish: string;
  eligible: string;
  sourceUrl: string;
}

const COURSE_CODE_PATTERN = /^([A-Z]{2,4}\s?\d{3})\b/;

// Nullable-string wrapper evidence (fixtures/sis/api-exams-upcoming.json):
// course.name arrives as {"String":"...","Valid":true} there, while
// fixtures/sis/api-exams-past.json returns a plain string. Unwrap both shapes.
const NULLABLE_VALUE_KEY = optionalKey("sis.nullableStringValue");
const NULLABLE_VALID_KEY = optionalKey("sis.nullableStringValid");

function unwrap(v: unknown): unknown {
  if (v !== null && typeof v === "object" && NULLABLE_VALUE_KEY in v) {
    const w = v as Record<string, unknown>;
    return w[NULLABLE_VALID_KEY] ? w[NULLABLE_VALUE_KEY] : null;
  }
  return v;
}

function str(v: unknown): string {
  const u = unwrap(v);
  if (u === null || u === undefined || u === "") return "not published";
  return String(u);
}

function parseExams(body: unknown, sourceUrl: string): ExamRow[] {
  const envelope = (body ?? {}) as { data?: { data?: unknown[] } };
  const items = Array.isArray(envelope.data?.data) ? envelope.data.data : [];
  const kId = requireKey("sis.examId");
  const kTitle = requireKey("sis.examTitle");
  const kDate = requireKey("sis.examDate");
  const kTiming = requireKey("sis.examTiming");
  const kSitting = requireKey("sis.examSitting");
  const kDuration = requireKey("sis.examDuration");
  const kWindowStart = requireKey("sis.examWindowStart");
  const kWindowEnd = requireKey("sis.examWindowEnd");
  const kStatus = requireKey("sis.examStatus");
  const kTaken = requireKey("sis.examTaken");
  const kType = requireKey("sis.examType");
  const kPublish = requireKey("sis.examPublishAt");
  const kCourseName = requireKey("sis.examCourseName");
  const kEligible = requireKey("sis.examEligible");

  return items.map((raw) => {
    const e = raw as Record<string, unknown>;
    const title = str(e[kTitle]);
    const course = (e.course ?? {}) as Record<string, unknown>;
    const publishRaw = e[kPublish];
    // The API uses a zero date (0001-01-01...) when no publish date exists.
    const publish =
      typeof publishRaw === "string" && publishRaw.startsWith("0001-01-01")
        ? "not published"
        : str(publishRaw);
    return {
      id: str(e[kId]),
      courseName: str(course[kCourseName]),
      code: title.match(COURSE_CODE_PATTERN)?.[1] ?? "unknown",
      title,
      date: str(e[kDate]),
      timing: str(e[kTiming]),
      sitting: str(e[kSitting]),
      duration: str(e[kDuration]),
      windowStart: str(e[kWindowStart]),
      windowEnd: str(e[kWindowEnd]),
      status: str(e[kStatus]),
      taken: str(e[kTaken]),
      examType: str(e[kType]),
      publish,
      eligible: str(e[kEligible]),
      sourceUrl,
    };
  });
}

export async function getExamSchedule(): Promise<{ upcoming: ExamRow[]; past: ExamRow[] }> {
  const upcomingUrl = `${endpoints.examsUpcoming.base}/${endpoints.examsUpcoming.path}`;
  const pastUrl = `${endpoints.examsPast.base}/${endpoints.examsPast.path}`;
  const upcomingBody = await sisGetJson(apiUrl(endpoints.examsUpcoming));
  const pastBody = await sisGetJson(apiUrl(endpoints.examsPast));
  return {
    upcoming: parseExams(upcomingBody, upcomingUrl),
    past: parseExams(pastBody, pastUrl),
  };
}

function printSection(label: string, rows: ExamRow[]): void {
  console.log("");
  console.log(`== ${label} ==`);
  if (rows.length === 0) {
    console.log("not published (no exams in the real data)");
    return;
  }
  for (const x of rows) {
    console.log("");
    console.log(`Exam ${x.code} | ${x.title} | id ${x.id}`);
    console.log(`  Course: ${x.courseName}`);
    console.log(`  Date: ${x.date} | Timing: ${x.timing} | Duration: ${x.duration} minutes`);
    console.log(`  Window: ${x.windowStart} to ${x.windowEnd}`);
    console.log(`  Mode/venue: ${x.sitting}`);
    console.log(
      `  Status: ${x.status} | Type: ${x.examType} | Taken: ${x.taken} | Eligible: ${x.eligible} | Published: ${x.publish}`,
    );
    console.log(`  Source: ${x.sourceUrl}`);
  }
}

function printReport(r: { upcoming: ExamRow[]; past: ExamRow[] }): void {
  console.log("Exam schedule (exam portal: upcoming and past exams)");
  console.log("Dates and deadlines are printed exactly as the real data carries them.");
  printSection("Upcoming exams", r.upcoming);
  printSection("Past exams", r.past);
}

function main(): void {
  void (async () => {
    // Cross-process school-account lock (PM M5 ruling): released in finally.
    const release = await acquireSchoolAccountLock("exams");
    try {
      printReport(await getExamSchedule());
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
