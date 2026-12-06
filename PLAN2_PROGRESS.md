# PLAN-2 progress (untracked)

## Phase 0: Baseline [done]
- Tree not clean only because PLAN.md's work is uncommitted (user: build on it). PLAN.md prerequisites present:
  Patient.nid / birth_certificate_no, POST /prescription-items/bulk, stripe_currency="bdt".
- Branch feat/plan-2 created from feat/dec-2026-changes (carries PLAN.md's uncommitted changes).
- ruff: All checks passed. pytest: 623 passed, 6 skipped. npm ci OK; lint clean; build OK.

## Phase 1: Slot race message [done]
- Backend: services/appointment_service.py (SLOT_TAKEN_FOR_PATIENT used by book_appointment's pre-check and the
  unique-index path; X-Error-Code: slot_taken header on every slot clash; staff message unchanged; locks/index untouched),
  main.py (CORS expose_headers X-Error-Code).
- Frontend: services/api.js (ApiError.code from X-Error-Code), pages/patient/BookAppointment.jsx (warn Alert above the
  grid, keeps other inputs, clears slot, reloads + scrolls; quiet 30 s availability refresh; taken selection deselected).
- Tests: test_booking.py: updated test_slot_conflict_with_another_patient (message intentionally changed), concurrency
  test asserts losers' 409 + message + header; new staff-message, CORS-expose and unique-index-path tests.
- Checks: booking 34 passed; ruff clean; full 626 passed, 6 skipped; lint + build OK.

## Phase 2: Simple patient onboarding [done]
- Backend: models/user_profile.py (uq_user_profiles_patient_id), migrations/user_profile_patient_unique.py (new, in
  STEPS; reports shared files and stops), schemas/patient.py (_PatientFields base; PatientSelfCreate and
  PatientSelfUpdate, extra="forbid"), services/patient_service.py (create_own_patient: profile row locked with
  populate_existing, file + link + attach own null-patient bookings in one commit; email copied only if no other file has
  it, never matched; update_own_patient: write-once blood group/NID/birth cert), routes/patients.py (GET/POST/PATCH
  /patients/me before /{patient_id}, require_patient), auth/dependencies.py (require_patient_file -> 409),
  routes/appointments.py (/book uses require_patient_file), routes/auth.py (link-patient + LinkPatientRequest removed;
  "# notify:" hooks for sign-up and role change).
- Frontend: utils/patientForm.js (new; rules moved out of Patients.jsx), pages/patient/CompleteProfile.jsx (new,
  /patient/profile: create form, then view + edit contact details / fill empty write-once fields), App.jsx route,
  config/navigation.js ("My profile"), pages/AdminUsers.jsx (patient link modal removed, "Approve as patient", read-only
  profile status), pages/Dashboard.jsx ("Complete your profile" card; staff "bookings without a file" figure removed),
  pages/patient/BookAppointment.jsx (shows the profile form until a file exists), services/api.js (me/createMe/updateMe,
  linkPatient removed), utils/identity.js (maskIdNumber).
- Tests changed on purpose: test_booking.py (autouse fixture onboards patient_u; "unlinked can book" became "no profile ->
  409"; link-patient test moved to onboarding), test_roles.py (link-doctor instead of link-patient in the 403 check),
  test_ownership.py / test_crud.py (legacy account-only bookings inserted directly via factories.legacy_booking),
  test_firebase_emulator.py (approve -> 409 -> POST /patients/me -> book), test_permission_matrix.py (/patients/me).
- New: tests/test_patient_onboarding.py (46 cases; concurrency test caught a stale-row bug, fixed), test_migrations.py
  (rollback drops + restores uq_user_profiles_patient_id; shared-file stop test).
- Checks: ruff clean; full 688 passed, 6 skipped; dev DB migrate run 1 added uq_user_profiles_patient_id, run 2 no-op;
  lint + build OK.

## Phase 3: NID / birth certificate at booking [done]
- Backend: schemas/appointment.py (PatientBookingRequest nid / birth_certificate_no, PLAN.md types),
  services/appointment_service.py (_fill_identity_document: file row locked, required doc by Dhaka age; saved value wins;
  missing -> 422 "Enter your NID to book." / "...birth certificate number..."; saved in the booking's commit; unique clash
  -> 409 naming the field), services/patient_service.py (UNIQUE_MESSAGES made public for reuse).
- Frontend: pages/patient/BookAppointment.jsx (loads patientsApi.me(); step 4 shows the masked saved number or the right
  input by age, client validation, server errors on the field).
- Tests: tests/test_booking_identity.py (new, 15 cases incl. slot-taken and unique-index race leave the NID unsaved);
  factories.py: world patients now have NIDs (booking needs one) + make_legacy(); test_patient_identity.py and
  test_patient_onboarding.py legacy tests call make_legacy() first (they relied on patient_a having no NID).
- Checks: ruff clean; full 702 passed, 6 skipped; lint + build OK.

## Phase 4: Storage and appointment uploads [done]
- Deps (pinned in requirements.txt): python-multipart==0.0.34, vercel-blob==0.6.2 (+ vercel-headers 0.8.0,
  vercel-internal-core 0.3.2, vercel-oidc 0.12.0, httpcore2 2.18.0, httpx2 2.18.0, truststore 0.10.5). Private storage
  needs vercel-blob >= 0.5.0 (Vercel docs). Sync API: put_blob(access="private"), get_blob, delete_blob.
- Backend: core/config.py (storage_backend, local_storage_dir=backend/.uploads, max_upload_bytes 4 MB, max_avatar_bytes
  2 MB; production guard: STORAGE_BACKEND must be vercel_blob), .env.example placeholders, .gitignore (.uploads/),
  services/storage.py (Storage protocol, LocalStorage with strict path regex + traversal check, VercelBlobStorage),
  services/file_validation.py (magic bytes, read max+1, 413/415, display_name sanitiser), models/attachment.py
  (appointment_attachments, created by create_all), models/appointment.py (attachments relationship, cascade),
  schemas/attachment.py, routes/attachments.py (POST/GET list/GET download/DELETE; 404 for no access; row lock for the
  5-file limit; stored object removed if the DB insert fails), main.py (router), appointment_service.delete_appointment
  (removes stored files).
- Frontend: services/api.js (XHR upload with progress, authenticated download, attachmentsApi), utils/files.js,
  components/attachments/{FilePicker,UploadProgress,AttachmentList}.jsx, BookAppointment.jsx (optional files step,
  uploads after booking with per-file progress and Retry), MyAppointments.jsx (Files toggle; remove while upcoming),
  Appointments.jsx and MedicalRecords.jsx ("Patient files" for admin/doctor).
- Tests: tests/test_attachments.py (new, 56 cases), conftest.py (autouse local_storage -> tmp_path), test_errors.py
  (production "ok" settings now pass storage_backend="vercel_blob"; new guard test), test_migrations.py (table dropped
  in the upgrade test and recreated).
- Checks: ruff clean; full 759 passed, 6 skipped; lint + build OK. Manual browser check: see Phase 7.

## Phase 5: Profile pictures [done]
- Backend: migrations/user_profile_avatar.py (new, in STEPS), models/user_profile.py (avatar_path, avatar_updated_at,
  has_avatar property), routes/auth.py (PUT/GET/DELETE /auth/me/avatar for any authenticated role incl. user; admin
  GET /auth/users/{uid}/avatar; image-only magic bytes, 2 MB, avatars/{uuid4}.{ext}, old object deleted on replace, new
  object deleted if the save fails; responses expose has_avatar + avatar_updated_at, never the path), main.py (CORS PUT).
- Frontend: services/api.js (setAvatar/removeAvatar/myAvatar/userAvatar), context/AuthContext.jsx (avatarUrl object URL
  keyed by avatar_updated_at, setAvatar/removeAvatar), components/ui/Avatar.jsx, components/ProfilePhoto.jsx (preview,
  client checks), components/UserAvatar.jsx, AccountMenu.jsx, AppSidebar.jsx (account footer), Profile.jsx (photo
  panel; patient file row links to /patient/profile), AdminUsers.jsx (small avatars).
- Tests: tests/test_avatars.py (new, 24 cases), test_migrations.py (avatar columns dropped and restored).
- Checks: ruff clean; full 783 passed, 6 skipped; dev DB migrate run 1 created appointment_attachments + 2 avatar
  columns, run 2 no-op; lint + build OK.

## Phase 6: In-app notifications [done]
- Backend: models/notification.py (notifications table, created by create_all; recipient FK ON DELETE CASCADE; indexes
  ix_notifications_recipient_unread, ix_notifications_recipient_created), services/notification_service.py (notify()
  adds rows in the caller's transaction, dedupes, skips the actor; event helpers for sign-up, role change, profile
  completed, appointment created/booked/cancelled/status/rescheduled, files uploaded, medical record, prescription +
  items, bill created/changed/paid, low stock <= 10), routes/notifications.py (GET list ?unread/limit 1-50/before,
  GET unread-counts, POST read-all {section?} validated against SECTIONS, POST {id}/read, another account's id = 404),
  main.py (router). Events wired into routes/auth.py, auth/dependencies.py (provisioning), patient/appointment/
  attachment/medical-record/prescription/prescription-item/bill/payment/medicine services; services took an actor_uid
  kwarg; bills/medicines/appointments routes renamed the unused `_` user to current_user.
- Frontend: services/api.js (notificationsApi), context/NotificationsContext.jsx + useNotifications.js (poll
  unread-counts every 30 s while visible, on focus/visibility; mounted in AppLayout so it stops on sign-out; visiting
  a section's page calls read-all for it), components/notifications/{CountBadge,NotificationList,NotificationBell,
  NotificationsPanel}.jsx, AppSidebar.jsx (per-item badge, hidden at 0, "99+", aria "N unread"), AppLayout.jsx
  (provider + header bell, latest 10, Mark all read), Dashboard.jsx (Notifications panel for every role incl. awaiting
  access), pages/Notifications.jsx + App.jsx route /notifications (paged with "Load older").
- Tests: tests/test_notifications.py (new, 33 cases: recipients per event, actor excluded, isolation, read/read-all,
  section validation, paging, cascade). No existing tests changed in this phase.
- Checks: ruff clean; full 816 passed, 6 skipped; lint clean; build OK (601 modules).

## Phase 7: Final verification and handoff [done up to the commit STOP]
- ruff (backend + e2e): All checks passed. pytest: 816 passed, 6 skipped (baseline before PLAN-2: 623 passed, 6 skipped).
  The 6 skipped are tests/test_firebase_emulator.py; with the Auth Emulator: 6 passed.
- npm run lint: clean. npm run build: OK, 601 modules.
- Fresh DB: createdb meditrack_plan2_check, python -m migrations x2 (both exit 0, "Schema is up to date."), dropdb.
  Dev DB meditrack_db: run 1 created notifications, run 2 no-op.
- test_migrations.py: notifications table now dropped in the upgrade test and asserted recreated.
- e2e/run.mjs: onboarding flow (booking gate in UI + 409 from API, POST /patients/me with adult NID, second POST 409,
  admin notified + /patients badge count, booking stored on the patient's own file); link-patient removed; the
  sidebar-order check reads the link label only (unread badges sit inside nav links). e2e/README.md updated.
  Local run (Auth Emulator, meditrack_db_test): fake Stripe 112/112 passed, Stripe off 103/103 passed.
- README.md: storage env vars, patient onboarding, files/avatars/limits, notification polling, known limitations.
- git: nothing staged or committed; no .env, backend/.uploads, tokens; PLAN*.md, PLAN2_PROGRESS.md and
  PLAN_BACKUP_pre-existing-changes.patch are untracked and must stay out of commits.
