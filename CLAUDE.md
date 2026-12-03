# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

"Gelişim Takip" — a Turkish-language PWA for tracking students' religious-education progress (daily activity tracker / "çetele", homework, memorization/"ezber", lessons, weekly targets, reports). Teachers and students log in to separate panels. Backend is Supabase (auth, Postgres with RLS, Storage bucket `ogrenci-dosyalari`). UI text, identifiers and code comments are largely Turkish; keep new code consistent with that.

## Commands

```bash
npm start                    # static dev server (servor) with live reload
npm test                     # all vitest tests (unit + integration)
npm run test:unit            # vitest run tests/unit
npm run test:integration     # vitest run tests/integration
npx vitest run tests/unit/dates.test.js        # single file
npx vitest run -t "getCurrentWeekBounds"       # single test by name
npm run test:e2e             # Playwright (starts servor on :4173 itself)
npx playwright test e2e/login.spec.mjs --project=chromium   # single E2E file
npm run test:all             # vitest + playwright
bash supabase/tests/run_local.sh   # RLS tests for migrations in local Docker (supabase/postgres image); never touches live DB
```

There is no build step and no linter. CI (`.github/workflows/tests.yml`, Node 24) runs unit, integration and E2E (Chromium only) on push to `main` and on PRs.

## Architecture

**The whole app is `index.html`** (~10k lines): HTML for all screens, CSS, and one large classic `<script>` with ~300 global functions and top-level `let`/`const` state. There are no modules or framework. `supabase-js` v2 is loaded from the jsDelivr CDN and the client is created as the global `db`.
- `index.backup.html`, `page2.html`, `script.js`, `styles.css` are leftovers from the StackBlitz starter / an old backup — not used by the app.
- `service-worker.js` caches the app shell (network-first for navigation; never caches cross-origin/Supabase or non-GET). Bump `CACHE_NAME` if shell-caching behavior must be invalidated.

**Roles and screens.** Three top-level sections: `#login`, `#app` (teacher panel), `#ogrenciPaneli` (student panel). Role comes from `profiles.role` (`student` / `teacher` / `admin`). The hard-coded `ANA_OGRETMEN_ID` (main teacher, now `admin`) gets extra `mainOnly` pages and admin-only actions.

**Navigation** is generated from `TEACHER_NAV_GROUPS` / `TEACHER_PAGE_ORDER` / `STUDENT_PAGE_ORDER` (single source for menu, breadcrumb and URL hash). Routes are hashes of the form `#o/<key>` (teacher) and `#s/<key>` (student), pushed with `history.pushState`.

**Data.** Main tables: `students`, `profiles`, `activity_settings`, `daily_activity_logs`, `student_activity_targets`, `student_target_assignments`, `homeworks`, `homework_submissions`, `memory_records`, `memorization_items`, `lesson_materials`, `lesson_sessions`, `teacher_classes`, `class_students`. Some features also persist to `localStorage` under `gelisim_takip_*` keys (see the `*_STORAGE_KEY` constants near the top of the script).

**Class memberships** (`class_students`) live only in the DB, never in localStorage. A student can be in several classes (unique only on `(class_id, student_id)`). Writes go through RPCs: `teacher_add_student_to_class` (add, keeps other classes) and `teacher_move_student_class(p_student_id, p_class_id, p_from_class_id)` (move out of one class only). Every insert/delete is logged in `class_students_audit` (admin-readable).

**Database changes** go in `supabase/migrations/YYYYMMDD_*.sql` and are applied manually to the live project (e.g. via Supabase MCP). Migrations are written to be idempotent and re-runnable, create backup tables first, and many must ship together with the matching `index.html` change (the header comment of each migration says so). `supabase/baseline/` holds a dump of the live schema used as the starting point for local RLS tests.

**Homework reviews.** Each teacher evaluation is a row in `homework_reviews` (+ files in `homework_review_media`), written only through the `teacher_submit_homework_review` RPC, which also sets `homework_submissions.status` (`reviewed` / `revision_requested`). A resubmission overwrites the submission row but never the reviews (history). Review files go to `s/<student_id>/odev_degerlendirme/<review_id>/` in the private bucket; size/type limits live in `REVIEW_MEDIA_LIMITS` (client) and in the RPC (server). Files ≥ 2 MB upload via XHR (`uploadFileWithProgress`) to show progress. If the RPC is missing, the client falls back to the legacy `legacy*SubmissionWithEvaluation` path.

**Weekly homework tracking** (`20261209_weekly_homework_tracking.sql`). A weekly homework is a `homework_assignments` row (title + Monday `week_start`, never deleted: `archived_at`) linked to classes in `homework_assignment_classes` (no FK on `class_id`, class name copied, so history survives class deletion). Creating one (`teacher_create_weekly_homework` RPC, idempotent via `client_request_id`, rejects same week+class+title) inserts one ordinary `homeworks` row per class member with `assignment_id`/`class_id`, so submissions, reviews and media use the existing flow unchanged. Per-student status (`getWeeklyHomeworkStatus`: missing / pending / resubmitted / revise / approved) is derived from `homework_submissions` + `homework_reviews`. Late joiners appear as "Atanmadı" and are added with `teacher_assign_weekly_homework_missing`; archive via `teacher_set_weekly_homework_archived`. A trigger blocks non-admins from deleting or relinking weekly-linked `homeworks` rows. UI: teacher page `#o/haftalikodev`, student page `#s/haftalikodev`.

**App icon.** Central setting in `app_branding` (single row), PNGs in the public `app-assets` bucket under a new folder per save; only admins change it (`admin_set_app_icon`). On Netlify, `_redirects` proxies `/manifest.json` to the `app-manifest` Edge Function (`supabase/functions/app-manifest`, deploy with `--no-verify-jwt`), which builds the manifest icons from `app_branding`. The static `manifest.json` is only what local dev/tests see. iOS never refreshes an installed home-screen icon; the app shows a one-time re-add notice (`maybeShowIconUpdateNotice`).

## Testing

All JS tests run against the **unmodified `index.html`** with an in-memory fake backend — no Supabase project or secrets needed:
- `tests/fake-supabase.js` is a plain browser script that fakes the subset of supabase-js used by the app (query builder, auth, rpc, storage). It records every call in `__fakeDb.calls` and can queue failures. If the app starts using a new supabase-js method/filter, it must be added here.
- **Vitest (unit + integration):** `tests/helpers/loadApp.js` loads `index.html` into jsdom, strips the CDN script, injects the fake, freezes the date to **Wed 2026-11-25 10:00 Europe/Berlin** (TZ set in `vitest.config.mjs`), and stubs `confirm`/`alert`/`prompt`/Notification/MediaRecorder. Tests access app globals via `app.call("fn", ...)`, `app.g("varName")`, `app.setVar(...)`. Seed data and logged-in helpers (`teacherApp`, `studentApp`, `baseSeed`) are in `tests/helpers/fixtures.js`. `APP_HTML=<path>` runs the suite against another copy of the page.
- **Playwright (E2E):** `e2e/support/app.mjs` serves `tests/fake-supabase.js` in place of the CDN bundle, aborts any `supabase.co` traffic, freezes the clock to the same date, and blocks service workers. Projects: `chromium` (desktop) plus `mobile-iphone` / `mobile-small` which only run `mobile.spec.mjs`.
- `tests/integration/known-bugs.test.js` uses `it.fails` for unfixed bugs: when you fix one, change `it.fails` to `it`.
