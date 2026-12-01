# MIVA M3 Public Knowledge-Base Seed List

Prepared: 2026-11-22. Scope: public pages on `https://miva.edu.ng` only; no login or credentials used.
This is the initial 15-page corpus for questions a new MIVA student is likely to ask.

## Acquisition and robots.txt

- Checked `https://miva.edu.ng/robots.txt` before downloading pages. It disallows `/wp-admin/`, allows
  `/wp-admin/admin-ajax.php`, and declares `https://miva.edu.ng/sitemap_index.xml`. None of these seed
  pages is disallowed.
- Verified every seed path against an actual homepage `href`; no school-page slug was guessed.
- Fetched the homepage and then the other 14 pages one at a time with a 1.5-second pause between
  requests. All 15 returned HTTP 200; none returned 404 or a bot-block response.
- Raw HTML fixtures are in `fixtures/public/`: `home.html`, `contact.html`,
  `digital-learning-tools.html`, `admissions.html`, `direct-entry.html`,
  `inter-university-transfer.html`, `tuition.html`, `scholarships.html`, `student-life.html`,
  `about.html`, `miva-career.html`, `terms-of-service.html`, `privacy-policy.html`,
  `school-of-computing.html`, and `school-of-management-and-social-sciences.html`.

## Fifteen seed pages

“Visible last-updated” means a date presented in the page's readable content, not a hidden WordPress
or SEO field. None of the 15 pages displayed such a date. Their HTML does contain
`article:modified_time`/`dateModified` metadata; M3 may store that separately as machine metadata but
must not describe it as a visible page date.

| # | Public URL and fixture | New-student questions this page helps answer | Visible last-updated |
|---|---|---|---|
| 1 | [Home](https://miva.edu.ng/) — `home.html` | What is Miva Open University? Is it NUC-licensed? What makes it flexible, affordable, and career-focused? Which undergraduate programmes are featured? Where do I find admissions, tuition, schools, student life, and contact information? | None displayed |
| 2 | [Contact](https://miva.edu.ng/contact/) — `contact.html` | How do I reach an Admissions Advisor by email, phone, or WhatsApp? What is the Abuja campus address? What are Miva Study & Community Centres? What do the FAQs say about NUC licensing, JAMB/UTME, NYSC exclusion, admission requirements, degree duration, online classes, physical attendance, study breaks, tuition, and examinations? | None displayed |
| 3 | [Digital Learning Tools](https://miva.edu.ng/digital-learning-tools/) — `digital-learning-tools.html` | How does asynchronous learning work? What does a dedicated Success Advisor do? How do I access adjunct faculty, pre-recorded videos, masterclasses, the student portal, classrooms, e-library, and virtual labs? How do assessments and examinations work, including physical centres and proctoring for students outside Nigeria? | None displayed |
| 4 | [Admissions](https://miva.edu.ng/admissions/) — `admissions.html` | What are the four application/enrolment steps? Which contact details and O'level documents are required? How many credits and sittings are accepted? Is JAMB mandatory at application, and what later regularisation is mentioned? What intake timelines are currently published? What happens after acceptance, payment, and orientation? | None displayed |
| 5 | [Direct Entry](https://miva.edu.ng/direct-entry/) — `direct-entry.html` | Who is eligible for Direct Entry? What general and programme-specific qualifications are required? Is there an application fee? What are the application, admission-review, orientation, and course-enrolment steps? Where are tuition details and faculty links? | None displayed |
| 6 | [Inter-University Transfer](https://miva.edu.ng/inter-university-transfer/) — `inter-university-transfer.html` | Who can transfer from another university? What general and programme-specific transfer requirements apply? Is the application free? How do application, admission review, orientation, and course enrolment work? Where are tuition and faculty information? | None displayed |
| 7 | [Tuition](https://miva.edu.ng/tuition/) — `tuition.html` | What does Miva tuition cover? What are the published semester and session payment options? Which programme-specific fee applies? What payment plans are described? What does the page say about application fees, hidden charges, and fixed tuition? | None displayed |
| 8 | [Scholarships](https://miva.edu.ng/scholarships/) — `scholarships.html` | How does Miva connect students with education funding? How can a donor create a scholarship fund? How can a Miva student access available scholarships? Where is the scholarship/donation route? | None displayed |
| 9 | [Student Life](https://miva.edu.ng/student-life/) — `student-life.html` | What are live lessons and office hours like? What does competency-based education mean at Miva? How can students join the community? What are Miva Community Centres and the Miva Student Community? | None displayed |
| 10 | [About](https://miva.edu.ng/about/) — `about.html` | What is Miva's mission and NUC-licensing status? What are its core values? What is the journey from choosing a programme to learning anywhere? What are recorded/live lessons, masterclasses, and the e-library? Which awards, memberships, and public news are listed? | None displayed |
| 11 | [Miva Career](https://miva.edu.ng/miva-career/) — `miva-career.html` | What does the Career Advancement Centre offer? How do career workshops, the job board, mentorship, alumni networking, and career resources work? How can students become ambassadors or join Miva Elite? What opportunities exist for student leadership and employer connections? | None displayed |
| 12 | [Terms of Service](https://miva.edu.ng/terms-of-service/) — `terms-of-service.html` | What minimum-age and acceptable-use rules apply? What do the terms say about tuition processing, examinations, communication services, accounts/security, intellectual property, termination, liability, and governing law? What is Miva's published AI-usage policy for staff and students? | None displayed |
| 13 | [Privacy Policy](https://miva.edu.ng/privacy-policy/) — `privacy-policy.html` | What personal data does Miva collect? How do consent, cookies, user profiles, retention, third-party links, and security work? What legal rights do users have? How does Miva describe policy changes, and how can users contact it about privacy? | None displayed |
| 14 | [School of Computing](https://miva.edu.ng/school-of-computing/) — `school-of-computing.html` | Which computing programmes are offered—Computer Science, Cybersecurity, Data Science, Software Engineering, and Information Technology? What practical experience, industry connections, expert faculty, and flexible learning are described? Who are the listed professors and lecturers? | None displayed |
| 15 | [School of Management and Social Sciences](https://miva.edu.ng/school-of-management-and-social-sciences/) — `school-of-management-and-social-sciences.html` | Which management and social-science programmes are listed, including Business Management, Economics, Accounting, Entrepreneurship, Public Policy and Administration, Criminology and Security Studies, International Relations, Political Science, Logistics and Supply Chain Management, and Project Management? What practical/flexible learning is described, and who are the faculty? | None displayed |

## Support-contact block for low-confidence answers

Use the most relevant seed page as the first citation. If retrieved evidence is below threshold or does
not answer the question, say **“I don't know from the indexed MIVA documentation”**, link that relevant
page, and provide the applicable public support route—never invent a deadline, fee, rule, or contact.

- **Email:** `help@miva.university`
- **Phone:** `+234 700 044 4000`
- **WhatsApp:** `+234 913 230 0000`
- **Enrolled-student support:** the student's dedicated **Success Advisor**, described on the
  [Digital Learning Tools page](https://miva.edu.ng/digital-learning-tools/); general contact details
  and Admissions Advisor routing are on the [Contact page](https://miva.edu.ng/contact/).

## Candidate PDF corpus

**No PDF links found.** A case-insensitive search for `.pdf` across all 15 saved HTML fixtures returned
no matches, including no direct PDF `href` values. No PDF was downloaded. Recheck for PDF links during
future crawls or when MIVA supplies programme/handbook documents; do not manufacture PDF corpus entries.

## M3 ingestion notes

- Keep navigation, footer, cookie-consent text, and duplicated site-wide FAQ markup out of chunks where
  possible so they do not dominate retrieval.
- Preserve each canonical source URL with every chunk. Store crawl time separately from any WordPress
  modification metadata and from a human-visible update date.
- Fees, intake timelines, eligibility, examination arrangements, NYSC statements, and policies are
  time-sensitive: answer only from current retrieved chunks, cite the exact page, and use the support
  fallback when evidence is absent or uncertain.
