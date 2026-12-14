# CampusLog Project Roadmap

## Current local features

- Local student account creation and sign-in, with each signed-in student seeing only their own profile, marks, and attendance.
- Personal profile details, including email, class/section, and admission year, with input validation.
- Six-semester subject marks and percentage calculation.
- Daily personal attendance prompt with date and subject, Present/Absent choices, and a per-day Cancel option.
- Local device storage for account profiles, semester marks, and per-account attendance.
- Dashboard-first navigation with separate sections for My Profile, Attendance, Semester Results, Reports & Export, Backup & Restore, and Cloud Sync planning. The dashboard contains only the signed-in student's summary.

## Complete before cloud integration

- Finalize attendance tracking, including the required subject/date history and Present/Absent/Late workflow.
- Add attendance summaries and useful student progress reports.
- Add academic result analysis using the college's confirmed grading rules.
- Add report export and local backup/restore.
- Review the app on Chrome and Android, fix issues, and finish screenshots and project documentation.

## Final phase: Supabase

Supabase integration is deliberately reserved for the final phase. Do not start the backend connection until the agreed local features, review, and documentation are complete. Then plan authentication, database tables, access rules, and data migration before enabling sync.
