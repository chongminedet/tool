# MIVA Open University — Site Map (verified 2026-11-22)

Discovered by PM (t24) via public fetches. No login performed, no credentials used.

## Systems
| System | URL | Tech (evidence) | Likely data |
|---|---|---|---|
| SIS student portal | https://sis.miva.university (dashboard: /dashboard) | Next.js (Turbopack) + React + Chakra UI SPA; HTML is a JS shell with `data-testid="loading"`, RSC payload, `/_next/static/chunks/*` | Dashboard, courses, exams + QR, support tickets, profile |
| CAS login gateway | https://class.miva.university | Same Next.js app; RSC payload shows route segment `cas` and `login?service=https://lms.miva.university/login/index.php?authCASattras=CASattras&gateway=true` | Central login for SIS + LMS |
| LMS ("My Classroom") | https://lms.miva.university | **Moodle (PHP)** — `/login/index.php` + `authCASattras` CAS auth plugin; `thing.php?id=` URL pattern | Video lessons, course content, completion/progress, quizzes |
| Public website | https://miva.edu.ng | WordPress, server-rendered | FAQ (/contact), admissions, tuition, scholarships, student life, policies, contacts — M3 knowledge base |
| E-library | https://library.miva.university | unknown | Research resources (out of scope for now) |
| Legacy profile portal | https://portal.miva.university/student/#/login | hash-routed SPA | possibly deprecated; linked as "My Profile" |
| Referrals | https://referrals.miva.university/login | separate app | NOT the student portal — ignore |

## Auth flow (from CAS service URL)
SIS/CAS is the identity provider. Moodle delegates login via CAS
(`authCASattras` plugin). One headed login at the CAS login page should
establish sessions for both SIS and Moodle (CAS ticket -> Moodle session).
SIS SPA almost certainly talks to a JSON API (Bearer token or cookie) —
to be discovered by recording network traffic during the M1 login.

## Support contacts (for the "I don't know" fallback)
- help@miva.university
- +234 700 044 4000
- WhatsApp +234 913 230 0000
- Every student has a dedicated Success Advisor (per /digital-learning-tools)

## Implications for the build (deviations from the original brief, to be approved)
1. The brief's "bespoke PHP, PHPSESSID" matches the **Moodle LMS** (MoodleSession
   cookie), not the SIS portal. M2 video progress likely lives in Moodle ->
   fetch + cheerio works there as specced.
2. SIS (exams, QR, tickets) is a Next.js SPA -> cheerio cannot read it.
   Reads should use the **JSON API the SPA calls**, via fetch with captured
   auth. Browser stays login-only; this honors constraint 2's spirit.
   Any page that provably needs a live browser gets a declared escalation.
3. M3 public docs = WordPress pages -> fetch + cheerio exactly as specced.
4. Fixtures no longer need manual saving: after the user's first headed
   login (M1), the agent can capture real dashboard/course/exam/ticket
   HTML+JSON into fixtures/ itself, with permission.
5. Serialization queue stays (Moodle PHP sessions lock; SIS API rate limits).
   SESSION_EXPIRED detection: Moodle 302 to login + SIS 401/redirect.

## Open questions for the user
- Which system do you actually use for: videos? exams/QR? support tickets?
- Credentials go into specify/.env (SCHOOL_ID / SCHOOL_PASS) at M1 — never chat.
- LLM key choice (Anthropic recommended) + embeddings (free local vs OpenAI).
