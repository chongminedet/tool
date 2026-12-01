/**
 * M4 getCourseList — the student's registered courses from the SIS JSON API.
 *
 * Data path (all provenance in src/lib/sis-api.ts and src/selectors.ts sis
 * group): student/get -> data.personal_details.id (UUID) is the student_id
 * query proven by fixtures/sis/api-enrolled-courses.json errors and
 * fixtures/sis/api-enrolled-courses-v2.json success; then
 * enrollment/student/enrolled-courses?student_id=<uuid> ->
 * data[].programme_levels[].semesters[].courses[].
 *
 * Read-only GETs through the existing read path (single queue, 10-minute
 * cache). Fields absent in the real data print as unknown — never guessed.
 * Every record line carries its origin+path source URL (query stripped).
 *
 * CLI: npm run courses
 */
import { pathToFileURL } from "node:url";
import { apiUrl, endpoints, sisGetJson } from "../lib/sis-api.js";
import { acquireSchoolAccountLock } from "../lib/lock.js";
import { requireKey } from "../selectors.js";

export interface CourseRow {
  code: string;
  title: string;
  creditUnit: string;
  level: string;
  semester: string;
  semesterStatus: string;
  status: string;
  groupType: string;
  retakeRequired: string;
  sourceUrl: string;
}

export interface CourseListReport {
  programme: string;
  faculty: string;
  currentSemester: string;
  courses: CourseRow[];
  sourceUrl: string;
}

function str(v: unknown): string {
  if (v === null || v === undefined || v === "") return "unknown";
  return String(v);
}

export async function getCourseList(): Promise<CourseListReport> {
  // 1) student UUID (verified key: data.personal_details.id)
  const student = (await sisGetJson(apiUrl(endpoints.studentGet))) as {
    data?: Record<string, unknown>;
  };
  const personal = (student.data?.personal_details ?? {}) as Record<string, unknown>;
  const studentId = personal[requireKey("sis.studentId")];
  if (typeof studentId !== "string" || !studentId) {
    throw new Error(
      `Could not read the student id (key data.personal_details.id) from ${endpoints.studentGet.provenance.split(";")[0]}.`,
    );
  }

  // 2) enrolments + courses (the student_id param is evidence-based, see provenance)
  const url = `${apiUrl(endpoints.enrolledCourses)}?student_id=${encodeURIComponent(studentId)}`;
  const body = (await sisGetJson(url)) as { data?: unknown[] };
  const enrolments = Array.isArray(body.data) ? body.data : [];

  const sourceUrl = `${endpoints.enrolledCourses.base}/${endpoints.enrolledCourses.path}`;
  const kProgramme = requireKey("sis.programmeName");
  const kFaculty = requireKey("sis.facultyName");
  const kCurrentSemester = requireKey("sis.currentSemester");
  const kLevel = requireKey("sis.level");
  const kSemesterName = requireKey("sis.semesterName");
  const kSemesterStatus = requireKey("sis.semesterStatus");
  const kCode = requireKey("sis.courseCode");
  const kTitle = requireKey("sis.courseTitle");
  const kCredits = requireKey("sis.courseCreditUnit");
  const kStatus = requireKey("sis.courseStatus");
  const kGroup = requireKey("sis.courseGroupType");
  const kRetake = requireKey("sis.courseRetake");

  const courses: CourseRow[] = [];
  let programme = "unknown";
  let faculty = "unknown";
  let currentSemester = "unknown";
  for (const enrolment of enrolments) {
    const e = enrolment as Record<string, unknown>;
    programme = str(e[kProgramme]) !== "unknown" ? str(e[kProgramme]) : programme;
    faculty = str(e[kFaculty]) !== "unknown" ? str(e[kFaculty]) : faculty;
    const cs = (e[kCurrentSemester] ?? {}) as Record<string, unknown>;
    const csName = (e.current_semester as Record<string, unknown> | undefined)?.[kCurrentSemester];
    currentSemester = csName !== undefined ? str(csName) : currentSemester;
    void cs;
    const levels = Array.isArray(e.programme_levels) ? e.programme_levels : [];
    for (const level of levels) {
      const l = level as Record<string, unknown>;
      const semesters = Array.isArray(l.semesters) ? l.semesters : [];
      for (const semester of semesters) {
        const s = semester as Record<string, unknown>;
        const list = Array.isArray(s.courses) ? s.courses : [];
        for (const course of list) {
          const c = course as Record<string, unknown>;
          courses.push({
            code: str(c[kCode]),
            title: str(c[kTitle]),
            creditUnit: str(c[kCredits]),
            level: str(l[kLevel]),
            semester: str(s[kSemesterName]),
            semesterStatus: str(s[kSemesterStatus]),
            status: str(c[kStatus]),
            groupType: str(c[kGroup]),
            retakeRequired: str(c[kRetake]),
            sourceUrl,
          });
        }
      }
    }
  }

  return { programme, faculty, currentSemester, courses, sourceUrl };
}

function printReport(r: CourseListReport): void {
  console.log("Course list (SIS: registered courses)");
  console.log(`Programme: ${r.programme} | Faculty: ${r.faculty} | Current semester: ${r.currentSemester}`);
  console.log(`Source: ${r.sourceUrl}`);
  if (r.courses.length === 0) {
    console.log("unknown (no courses found in the real data) (source: " + r.sourceUrl + ")");
    return;
  }
  for (const c of r.courses) {
    console.log("");
    console.log(`Course ${c.code} | ${c.title}`);
    console.log(
      `  Level: ${c.level} | Semester: ${c.semester} (${c.semesterStatus}) | Credits: ${c.creditUnit} | ` +
        `Status: ${c.status} | Group: ${c.groupType} | Retake required: ${c.retakeRequired}`,
    );
    console.log(`  Source: ${c.sourceUrl}`);
  }
}

function main(): void {
  void (async () => {
    // Cross-process school-account lock (PM M5 ruling): released in finally.
    const release = await acquireSchoolAccountLock("courses");
    try {
      printReport(await getCourseList());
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
