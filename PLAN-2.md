# MediTrack: PLAN-2 (six more changes) for Claude Code

> **How to use (Zarif):** finish `PLAN.md` first (its changes must be on your branch or merged). Then put this file at the repo root as `PLAN-2.md`, run `claude` in the repo, and type:
> **"Read PLAN-2.md and execute it from start to finish. Follow its rules and stop only at the STOP points."**
> Add "local commits approved" if you want a commit after each phase.
>
> **Claude Code:** this file is your complete brief. Work through the phases in order without waiting for prompts. Pause only at **🛑 STOP** points. Keep a running checklist in `PLAN2_PROGRESS.md` (untracked) so you can resume.

---

## 1. Context

MediTrack is a deployed hospital system. Monorepo: `backend/` (Python 3.13, FastAPI, SQLAlchemy 2, Pydantic v2, Psycopg 3, Firebase Admin, Stripe), `frontend/` (React 19, Vite, Tailwind 4), `e2e/`. Production: Vercel (`meditrack-api` root `backend`, `meditrack` root `frontend`), Neon Postgres, Stripe test mode. **Every push to `main` deploys production.** Vercel Functions have **no persistent disk** and a **4.5 MB request body limit**, and run in UTC.

What this plan adds:

1. **Simple patient onboarding.** Remove admin "link patient file". Admin approves an account as Patient; the patient fills in their own patient profile once and can book.
2. **File uploads on Book appointment** (previous reports, prescriptions, scans).
3. **Slot race:** the second person to book the same doctor/time gets a clear, professional "slot just taken" message.
4. **NID / birth certificate required at booking**, prefilled from the patient's file and saved there the first time.
5. **Notifications** for every role, on the dashboard and a header bell, with unread counts per sidebar page.
6. **Profile pictures** for every role, set and changed on the Profile page.

Facts verified in the code (main @ 2cdbd34, before PLAN.md). Re-check them:

- `backend/app/routes/auth.py`: `POST /auth/register` creates `user_profiles` rows with role `user` ("Awaiting access"). Admin endpoints: `PATCH /auth/users/{uid}/role`, `PATCH /auth/users/{uid}/link-patient`, `PATCH /auth/users/{uid}/link-doctor`. Setting role back to `user` clears `patient_id`.
- `link-patient` also moves the account's bookings (`appointments.firebase_uid == uid`) onto the linked file when they have no medical record or bill.
- Ownership (`backend/app/auth/ownership.py`): a patient owns appointments where `firebase_uid == uid` **or** `patient_id == profile.patient_id`. `require_patient()` in `auth/dependencies.py` allows role `patient` only.
- Booking (`backend/app/services/appointment_service.py::book_appointment`, route `POST /appointments/book`): takes per-owner and per-doctor advisory locks, checks the slot, and the partial unique index `uq_appointments_doctor_active_slot` is the final guard. A clash returns 409 with `_SLOT_TAKEN = "The doctor already has an active appointment at that date and time."`. `tests/test_booking.py::test_concurrent_bookings_for_one_slot_produce_exactly_one_appointment` covers the race. Frontend `pages/patient/BookAppointment.jsx` already clears the slot and reloads availability on 409.
- Frontend: nav in `src/config/navigation.js` (`NAV_SECTIONS`, paths like `/appointments`, `/bills`), sidebar `src/components/AppSidebar.jsx`, header in `src/layouts/AppLayout.jsx` (`AccountMenu`), `src/pages/Profile.jsx` (display name only), `src/pages/AdminUsers.jsx` (role + patient/doctor link UI), `src/pages/Dashboard.jsx` (has an "Awaiting access" view and "not linked" alerts), API client `src/services/api.js`.
- Migrations: no Alembic. Additive idempotent scripts in `backend/migrations/`, registered in `STEPS` (`migrations/__main__.py`). New **tables** are created automatically by `Base.metadata.create_all` in `python -m migrations`; new **columns on existing tables** need a script. `tests/conftest.py` rebuilds the test schema from the models; `tests/test_migrations.py` checks upgrades.
- `python-multipart` is **not** in `backend/requirements.txt` (needed for `UploadFile`).

## 2. Rules (non-negotiable)

1. Never commit, push, merge or open PRs unless Zarif approves at a STOP point (or said "local commits approved", which allows local commits only).
2. Never connect to or run anything against a remote database or a real Vercel Blob store. Use local Postgres and the local storage backend. Production steps are in section 6 for Zarif.
3. Never weaken backend authorization. Deny by default. Every new endpoint has an explicit permission or ownership check and tests for allowed **and** denied roles. Never link an account to a patient file by email or name.
4. Uploaded files: validate type by content (magic bytes), enforce size limits, store under random server-generated names, never trust client filenames or content types, serve only through authenticated endpoints with `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`.
5. Never print or commit secrets (`BLOB_READ_WRITE_TOKEN`, keys, `.env`). Add placeholders to `.env.example` only.
6. Schema changes: model + migration script in `STEPS` (for new columns) + `test_migrations.py` update.
7. Every behaviour change gets tests; don't skip or weaken existing tests; update them when behaviour intentionally changes (e.g. link-patient removal), and say which in the progress file.
8. No unrelated refactors. Keep lockfiles/config. Pin any new dependency in `requirements.txt` (exact version) or `package-lock.json`.
9. Never claim tests pass without running them and showing the summary line.
10. Read the relevant model, schema, service, route, page and tests before editing each area.

## 3. Decisions (defaults; Zarif can change them before starting)

- **Onboarding:** admin approval stays (role `user` → `patient` in Users & roles, now a one-click "Approve as patient"). After approval, the patient completes **their own** patient profile once (name, DOB, gender, phone, blood group, NID or birth certificate, optional address/emergency contact). That creates their patient file linked to their own UID. Admin "link patient file" is removed (UI and endpoint). Doctor linking stays.
- **Known trade-off:** a walk-in patient file created by reception is not merged with that person's later online account; they get a second file. Acceptable for now.
- **Storage:** private **Vercel Blob** store in production (already on Vercel; private access; Hobby includes 1 GB storage and 10 GB transfer per month). Firebase Storage was rejected because it now requires the paid Blaze plan. A local-disk backend is used for development and tests.
- **Upload limits:** PDF, JPEG, PNG, WEBP; max **4 MB per file** (Vercel body limit 4.5 MB), max **5 files per appointment**, uploaded one file per request.
- **Who can open a patient's uploaded files:** the patient, the doctor of that appointment (existing `can_access` rules), and admin. Not receptionist, accountant or pharmacist.
- **Profile pictures:** JPEG/PNG/WEBP, max 2 MB, shown as a circle (CSS crop). Visible to the user themself and to admins in Users & roles.
- **Notifications:** stored in Postgres, created in the same transaction as the event, fetched by polling every 30 s and on window focus (no websockets on Vercel Functions). Opening a page marks that page's notifications read.
- **NID at booking:** required only if the patient's file lacks the document PLAN.md requires for their age. Once saved it is shown read-only on the booking page; changing it is a staff action.

---

## 4. Phases

Work on one local branch `feat/plan-2` created from the branch or `main` that contains PLAN.md's changes. After each phase: run its checks, fix failures (re-run only failing tests while fixing, then the full suite once), record results and touched files in `PLAN2_PROGRESS.md`, and continue **without stopping** unless a STOP applies.

### Phase 0: Baseline and prerequisite check

1. `git status` clean. If not, **🛑 STOP**.
2. Confirm PLAN.md is done: `Patient` model has `nid` and `birth_certificate_no`; `POST /prescription-items/bulk` exists; `stripe_currency` default is `bdt`. If any is missing, **🛑 STOP** and tell Zarif to finish PLAN.md first.
3. `git checkout -b feat/plan-2`.
4. Backend: `cd backend && source .venv/bin/activate && pip install -r requirements-dev.txt && ruff check . ../e2e --config ruff.toml && python -m pytest -q`. Frontend: `cd frontend && npm ci && npm run lint && npm run build`. Record counts. On failure, **🛑 STOP** with the error.

### Phase 1: Slot race message (small, no schema change)

- In `appointment_service.py` add a patient-facing message used by `book_appointment` when the slot is taken (both the pre-check and the `IntegrityError` path):
  `"Sorry, this time slot was just booked by another patient. Please choose another available time."`
  Keep staff paths' current message. Keep the locks and the unique index unchanged (they already guarantee only one booking wins, however close the requests are).
- Return the 409 with a stable machine-readable hint the frontend can rely on, without breaking the existing error shape: keep `detail` a string and add response header `X-Error-Code: slot_taken` (use `HTTPException(headers=...)`). Expose it via CORS `expose_headers` in `app/main.py` if CORS middleware is configured there.
- `BookAppointment.jsx`: on 409 with `slot_taken`, show the message in a prominent warning `Alert` above the time grid, keep the doctor/date/reason/files the user entered, clear only the slot, reload availability, and scroll the grid into view. Also refresh availability every 30 s while the page is open.
- Tests: extend the concurrency test to assert the losing request gets 409, the new message and the header; a sequential second booking of the same slot by another patient → same 409.

Checks: `python -m pytest -q tests/test_booking.py`, full suite, lint/build.

### Phase 2: Simple patient onboarding (replace link-patient for patients)

Backend:
- New schema `PatientSelfCreate` in `schemas/patient.py`: same fields and validation as `PatientCreate` (including PLAN.md's blood group and NID/birth-certificate rules) but **no** `email` input (use the verified email from the profile).
- New routes (prefix `/patients/me`, in `routes/patients.py`, declared before `/{patient_id}`), all `require_patient()`:
  - `GET /patients/me` → the caller's patient file, or 404 `{"detail": "Complete your patient profile."}` if `patient_id` is null.
  - `POST /patients/me` → creates the file and sets `user_profiles.patient_id` **in one transaction**; 409 if the account already has a file. Then attach the caller's own earlier bookings with `patient_id IS NULL` and `firebase_uid == uid` (no clinical data) to the new file, reusing the logic currently in `link_patient`. Email comes from the token/profile, never the body.
  - `PATCH /patients/me` → patient may edit phone, address, emergency contact; may set blood group / NID / birth certificate **only if currently empty** (validated with PLAN.md's rules). Name and DOB are read-only for patients (staff can change them).
- Remove `PATCH /auth/users/{uid}/link-patient`, `LinkPatientRequest`, and `authApi.linkPatient`. Keep `PATCH /auth/users/{uid}/role` (including clearing `patient_id` when set back to `user`) and keep link-doctor untouched.
- `require_patient_file()` dependency (in `auth/dependencies.py`): role `patient` **and** `patient_id` not null, else 409 `"Complete your patient profile before booking."`. Use it on `POST /appointments/book` (replacing `require_patient()` there).
- Patient file uniqueness: add a unique constraint on `user_profiles.patient_id` if it doesn't already exist (check `pg_constraint`; migration `user_profile_patient_unique.py` that first reports duplicates and stops without changes if any exist).
- Notifications hook points for Phase 6: approval (role → patient) and profile completion; leave a `# notify:` comment or call a no-op you implement in Phase 6.

Frontend:
- `AdminUsers.jsx`: remove the patient-file link column/modal and `linkedTo` logic. For role `user` rows add an **Approve as patient** button (calls the role endpoint with `patient`); keep the role dropdown for other roles and the doctor link UI.
- New `src/pages/patient/CompleteProfile.jsx` (route `/patient/profile`): the form for `POST /patients/me` (reuse field components and validation from `Patients.jsx`, including DOB → NID or birth certificate switching). After saving, `refreshProfile()` from `AuthContext` and go to Book appointment.
- `Dashboard.jsx`: for patients with no file, replace the "not linked" message with a **Complete your profile** card linking to `/patient/profile`. Remove `awaitingRecord` "not linked" wording. Keep the doctor "not linked" alert.
- `BookAppointment.jsx`: if the patient has no file, show the profile form (or a link to it) instead of the booking form.
- `navigation.js`: add "My profile" (patients) → `/patient/profile` (view/edit via GET/PATCH when the file exists).
- `api.js`: `patientsApi.me()`, `createMe()`, `updateMe()`.

Tests:
- Rewrite tests using link-patient (`tests/test_booking.py` ~lines 200–220, `tests/test_roles.py` ~line 27, `e2e/run.mjs` ~line 249) to use the new flow: admin sets role `patient`, patient `POST /patients/me`.
- New `tests/test_patient_onboarding.py`: role `user` → 403 on `/patients/me`; patient without file → GET 404, book → 409; POST creates file + link + attaches own null-patient bookings (not others'); second POST → 409; body `email`/`patient_id`/`firebase_uid` ignored or rejected; PATCH can't change name/DOB or overwrite an existing NID; staff roles → 403 on `/patients/me`; the old link-patient URL → 404/405; doctor linking still works; permission matrix updated.
- `test_migrations.py`: rollback drops the new unique constraint; migration restores it.

Checks: new tests + `test_booking.py` + `test_roles.py` + `test_permission_matrix.py`, full suite, `python -m migrations` twice locally, lint/build.

### Phase 3: NID / birth certificate at booking

- `PatientBookingRequest` (appointment schemas): optional `nid`, `birth_certificate_no` (reuse PLAN.md types).
- In `book_appointment`, in the **same transaction**: load the caller's patient file (row lock `with_for_update`); compute which document their age requires (PLAN.md helper, Asia/Dhaka date). If the file already has it, ignore the request values. If it doesn't, require it in the request (422 `"Enter your NID to book."` / `"Enter your birth certificate number to book."`), validate, save it to the patient file, then create the appointment. Unique clash → 409 naming the field. If booking fails (e.g. slot taken), the document is **not** saved (single rollback).
- `BookAppointment.jsx`: load `patientsApi.me()`; if the required document exists show it read-only (e.g. "NID 1234•••••890, saved in your profile"); otherwise show the right input (by age) with the same validation as PLAN.md; send it with the booking.
- Tests (`tests/test_booking.py` or new `tests/test_booking_identity.py`): adult without saved NID and none sent → 422; with valid NID → 201 and NID saved on the file; next booking without NID → 201; child → birth certificate rules; duplicate NID → 409 and no appointment; slot-taken → 409 and NID **not** saved; a sent NID when one is already saved is ignored (stored value unchanged).

Checks: booking tests, full suite, lint/build.

### Phase 4: Storage layer and appointment file uploads

Storage abstraction (`backend/app/services/storage.py`):
- `Storage` protocol: `put(path, data, content_type) -> None`, `get(path) -> (bytes, content_type)`, `delete(path) -> None`.
- `LocalStorage` (dev/tests): writes under `settings.local_storage_dir` (default `backend/.uploads/`, add to `.gitignore`), rejects path traversal.
- `VercelBlobStorage`: uses the official Vercel Blob Python SDK with **private** access (`from vercel import blob`; check https://vercel.com/docs/vercel-blob/python-sdk-reference for the exact package name and current version, private storage needs SDK ≥ 0.5.0; pin it in `requirements.txt`). Auth via OIDC on Vercel or `BLOB_READ_WRITE_TOKEN`. Never log tokens.
- Config (`core/config.py`): `storage_backend: Literal["local", "vercel_blob"] = "local"`, `local_storage_dir`, `max_upload_bytes = 4 * 1024 * 1024`, `max_avatar_bytes = 2 * 1024 * 1024`. Production guard: `storage_backend` must be `vercel_blob` in production (local disk is ephemeral on Vercel). Document in `.env.example`.
- Add `python-multipart` (pinned) to `requirements.txt`.
- `services/file_validation.py`: sniff magic bytes for PDF (`%PDF-`), JPEG (`FF D8 FF`), PNG (`89 50 4E 47 0D 0A 1A 0A`), WEBP (`RIFF....WEBP`); reject anything else (415) and oversize (413) **before** storing; read at most `max + 1` bytes.

Model and API:
- New table `appointment_attachments` (model `AppointmentAttachment`): `attachment_id` PK, `appointment_id` FK (ON DELETE CASCADE, indexed), `uploaded_by_uid` FK `user_profiles.firebase_uid`, `storage_path` (unique, server-generated `attachments/{appointment_id}/{uuid4}.{ext}`), `original_name` (sanitized, max 200), `content_type`, `size_bytes`, `created_at`. Created by `create_all`; no script needed, but add it to the migration test's expected tables if that test lists tables.
- Routes `backend/app/routes/attachments.py` (register in `main.py`):
  - `POST /appointments/{id}/attachments` (multipart, one file): only the patient who owns the appointment (`owns_appointment`) and only while it is `scheduled`/`confirmed`; max 5 per appointment (409).
  - `GET /appointments/{id}/attachments` → list metadata: owner patient, admin, and the doctor with `can_access`.
  - `GET /attachments/{attachment_id}/download` → streams the file with `Content-Disposition: attachment; filename="<sanitized>"`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`. Same access as list. 404 (not 403) for no access, like the rest of the API.
  - `DELETE /attachments/{attachment_id}`: owner patient while the appointment is still scheduled/confirmed, or admin. Delete from storage then DB.
  - If the DB insert fails after storing, delete the stored object.
- Booking flow: book first (`POST /appointments/book`), then upload each selected file to the new appointment. Show per-file progress/errors; a failed upload doesn't cancel the booking, it shows "Retry".
- Frontend: `BookAppointment.jsx` gets a "Previous medical files (optional)" picker (accept `.pdf,.jpg,.jpeg,.png,.webp`, client-side type/size checks, list with remove). `MyAppointments.jsx` shows attachments with download and delete. Doctor/admin appointment detail (`Appointments.jsx`) and the medical record view show a "Patient files" list with download. Downloads use `fetch` with the Bearer token then `URL.createObjectURL` (plain links can't send the token).
- Tests (`tests/test_attachments.py`, use `LocalStorage` with `tmp_path` via monkeypatched settings): patient uploads PDF → 201; 4 MB + 1 byte → 413; `.exe` renamed `.pdf` → 415; 6th file → 409; another patient upload/list/download → 404; the appointment's doctor can list/download; other doctor → 404; receptionist/accountant/pharmacist → 404 or 403; admin can; download headers present; delete rules; cancelled appointment → upload 409; path traversal in filename has no effect on `storage_path`; production guard rejects `storage_backend=local`.

Checks: attachment tests, full suite, lint/build. Manual: run the app, book with a PDF and an image, open them as the doctor.

### Phase 5: Profile pictures (all roles)

- Migration `user_profile_avatar.py`: add `user_profiles.avatar_path VARCHAR(255) NULL` and `avatar_updated_at TIMESTAMP NULL` if missing; rollback SQL in docstring; register in `STEPS`; update `test_migrations.py`.
- Model fields on `UserProfile`; `UserProfileResponse`/`MeResponse` get `has_avatar: bool` and `avatar_updated_at` (never the storage path).
- Routes in `auth.py` (any authenticated role, including `user`):
  - `PUT /auth/me/avatar` (multipart): JPEG/PNG/WEBP only, ≤ 2 MB, magic-byte checked; store at `avatars/{uuid4}.{ext}`; replace and delete the old object.
  - `DELETE /auth/me/avatar`.
  - `GET /auth/me/avatar` → image bytes, `Cache-Control: private, no-store`, nosniff.
  - `GET /auth/users/{uid}/avatar` → admin only (`users:manage`).
- Frontend: `Profile.jsx` gets an avatar block (current image or initials, "Upload photo", "Remove"), preview before upload, client checks. `AccountMenu.jsx`/header and `AppSidebar.jsx` show the avatar (fetch with token → object URL, cache it in `AuthContext` keyed by `avatar_updated_at`). `AdminUsers.jsx` shows small avatars.
- Tests (`tests/test_avatars.py`): each role can set/replace/delete own; GIF/PDF → 415; > 2 MB → 413; user A can't fetch B's via any route (only admin route); admin route works; old object deleted on replace; `/auth/me` shows `has_avatar`.

Checks: avatar tests + migrations test, full suite, `python -m migrations` twice locally, lint/build.

### Phase 6: Notifications (all roles, unread counts per page)

Model (new table, created by `create_all`): `notifications`: `notification_id` PK, `recipient_uid` FK `user_profiles.firebase_uid` ON DELETE CASCADE, `kind` (short string), `title` (≤120), `body` (≤500), `link` (frontend path, e.g. `/appointments`), `section` (one of the sidebar paths: `/appointments`, `/patients`, `/medical-records`, `/prescriptions`, `/prescription-items`, `/medicines`, `/bills`, `/admin/users`, `/patient/book-appointment`, `/dashboard`), `created_at`, `read_at NULL`. Index `(recipient_uid, read_at)` and `(recipient_uid, created_at DESC)`.

Service `services/notification_service.py`:
- `notify_user(db, uid, ...)` and `notify_role(db, role, ...)` (one row per active user of that role), `notify_patient_file(db, patient_id, ...)` (the account whose `patient_id` matches, if any), `notify_doctor(db, doctor_id, ...)` (the linked doctor account, if any). They only `db.add`; the caller's existing commit makes the event and its notifications atomic. Never include secrets, payment details or clinical text in `body` beyond a short summary (e.g. "New prescription from Dr. X", not the diagnosis).

Events (add calls in the existing services/routes):

| Event | Recipients | Section |
| --- | --- | --- |
| New sign-up awaiting access (`/auth/register` first time) | all admins | `/admin/users` |
| Role assigned / approved as patient | that user | `/dashboard` |
| Patient completed profile | admins, receptionists | `/patients` |
| Appointment booked (patient or staff) | the patient account, the doctor, receptionists | `/appointments` |
| Appointment cancelled / rescheduled / status changed | the patient account, the doctor, receptionists (except the actor) | `/appointments` |
| Files uploaded to an appointment | the doctor | `/appointments` |
| Medical record created | the patient account | `/medical-records` |
| Prescription created or medicines added | the patient account, pharmacists | `/prescriptions` (pharmacists: `/prescription-items`) |
| Bill created / changed | the patient account, accountants | `/bills` |
| Bill paid (verified webhook) | the patient account, accountants, admins | `/bills` |
| Medicine stock ≤ 10 after a change | pharmacists, admins | `/medicines` |

Never notify the actor about their own action.

API (`routes/notifications.py`, any authenticated user, only their own rows; another user's id → 404):
- `GET /notifications?unread=true&limit=20&before=<id>` → newest first.
- `GET /notifications/unread-counts` → `{"total": 7, "sections": {"/appointments": 3, "/bills": 4}}`.
- `POST /notifications/{id}/read`, `POST /notifications/read-all` (optional body `{"section": "/bills"}`).

Frontend:
- `src/context/NotificationsContext.jsx`: polls `unread-counts` every 30 s and on window focus/visibility change (stop when signed out); exposes counts, list loader, mark-read functions.
- `AppSidebar.jsx`: badge with the unread count next to each nav item whose `to` matches a `section` (hide at 0, "99+" cap, accessible label "3 unread").
- Header bell in `AppLayout.jsx` with total badge and a dropdown of the latest 10 (click → mark read + navigate to `link`; "Mark all read").
- `Dashboard.jsx`: a "Notifications" panel for every role (latest 5, link to all).
- Visiting a page calls `read-all` for that section (e.g. in a small hook used by `AppLayout` on route change), so the sidebar badge clears.
- Optional `src/pages/Notifications.jsx` (route `/notifications`) listing all with unread filter.

Tests (`tests/test_notifications.py`): each event row in the table creates the right recipients and no row for the actor; patient can't see others' notifications (list, read by id → 404); unread-counts groups by section; read and read-all work and only affect the caller; notifications roll back with a failed event (e.g. slot-taken booking creates none); webhook-paid bill notifies; unauthenticated → 401.

Checks: notification tests, full suite, lint/build. Manual: two browsers (patient + doctor), book, see the doctor's badge appear within 30 s, open Appointments, badge clears.

### Phase 7: Final verification and handoff

1. Full run: ruff, `python -m pytest -q`, `npm run lint`, `npm run build`; summary lines shown. Fresh local DB: `createdb meditrack_plan2_check`, `python -m migrations` twice with that `DATABASE_URL`, `dropdb meditrack_plan2_check`.
2. Update `e2e/run.mjs` for the new onboarding flow (Phase 2) and run e2e if Chrome + emulator are available; otherwise say skipped.
3. Update `README.md`: onboarding flow, storage env vars, upload limits, notifications polling.
4. `git status` / `git diff --stat`: no `.env`, tokens, `backend/.uploads/`, `PLAN-2.md` or `PLAN2_PROGRESS.md` staged.
5. Summary: files per phase, new tables/columns/migrations, tests before/after, anything skipped.
6. **🛑 STOP: ask Zarif to approve commits** (skip if local commits were approved). One commit per phase where practical; `git add -p` is interactive and unavailable, so stage by file and fold shared-file changes into the later phase's commit.
7. **🛑 STOP: ask Zarif to approve pushing** `feat/plan-2` (never `main`). Pushing runs CI and creates a Vercel preview only.

## 5. Never in this plan

- Run migrations or SQL with a non-local `DATABASE_URL`; create or use a real Blob store or token; change Vercel/Neon/Stripe/Firebase settings; push or merge to `main`.

## 6. Production rollout (Zarif, after PLAN.md is live)

Same rule as PLAN.md: **databases first, then storage and env vars, then merge.** All schema changes are additive.

1. **Backup:** Neon Console → **Branches** → **New branch** from production → `backup-before-plan-2` → **Create**.
2. **Rehearse:** create branch `plan2-test` → **Connect** (pooling off) → copy URL → locally `cd backend && DATABASE_URL='<url>' python -m migrations` twice. If the `patient_id` uniqueness step reports duplicates, stop and send the output. Delete the branch.
3. **Preview DB, then production DB:** same command with each direct (non-pooled) URL, twice each. Check `https://meditrack-api.vercel.app/health`.
4. **Create the private Blob store:** Vercel → **meditrack-api** → **Storage** tab → **Create Storage** → **Blob** → **Continue** → Access **Private** → name `meditrack-files` → connect to **Production** and **Preview**. Vercel adds the store connection to the project's env automatically (OIDC on Vercel).
5. **Env vars:** Vercel → **meditrack-api** → Settings → Environment Variables → add `STORAGE_BACKEND=vercel_blob` (Production + Preview). Check the Blob store connection created `BLOB_STORE_ID` / `BLOB_READ_WRITE_TOKEN` there; don't copy the token anywhere else.
6. **Merge:** open a PR from `feat/plan-2`, wait for green CI, check the preview deployment (sign up a test account, approve as patient, complete profile, book with a PDF, see notifications), then merge to `main`.
7. **Confirm:** Vercel → both projects → **Deployments** → newest Production is **Ready**.
8. **Smoke test live:** approve a test patient, complete profile with NID, book with a file, open it as the doctor, upload a profile picture, check sidebar badges clear after opening the page. Delete test data afterwards from the app.

Rollback: Vercel → Deployments → previous Ready deployment → ⋯ → **Promote to Production**. New tables/columns are harmless to the old code. Neon branch `backup-before-plan-2` keeps the old data.

## 7. Notes

- Vercel Hobby Blob limits: 1 GB storage, 10 GB transfer, 2,000 uploads per month; when exceeded, Blob stops until the 30-day window resets ([Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)). Upgrade or add cleanup if usage grows.
- [Vercel private Blob storage](https://vercel.com/docs/vercel-blob/private-storage): files are readable only through authenticated server code, which is why downloads go through the API.
- Firebase Storage needs the Blaze plan ([Firebase storage FAQ](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)), so it wasn't chosen.
