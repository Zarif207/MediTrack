# PLAN progress (untracked; do not commit)

Branch: `feat/dec-2026-changes` (from local `main` @ ed48710; tree identical to `origin/main` @ 2cdbd34, history diverged, so `git pull` skipped: it would modify `main`).

Pre-existing uncommitted work found at start (backed up verbatim in `PLAN_BACKUP_pre-existing-changes.patch`):
- Currency (config.py, backend/.env.example, test_payments.py, fake_stripe.py, format.js): reviewed, kept.
- Partial Phase 2-4 work NOT matching the plan (nid_number/birth_certificate_number names, `date.today()` age,
  no CHECKs, migration `add_patient_id_docs.py` without template/rollback, bulk endpoint keyed by path with
  wrapper response and no 20 cap): reconciled to the plan's spec in the matching phase.

## Phase 0: Baseline [done]
- Local DB: `localhost/meditrack_db` (verified local).
- ruff: All checks passed. pytest on clean HEAD: **541 passed, 6 skipped** (539 + the 2 test_errors cases that only
  failed because the worktree run exported .env; they pass in the real tree: 14 passed).
- Frontend: npm ci, lint clean, build OK.

## Phase 1: Currency USD -> BDT [done]
- Files: backend/app/core/config.py, backend/.env.example, frontend/.env.example, frontend/src/utils/format.js,
  README.md (env tables + stale render.yaml lines removed), backend/tests/test_payments.py, e2e/fake_stripe.py, e2e/run.mjs.
- format.js: module-level `Intl.NumberFormat('en-BD', ..., currencyDisplay: 'narrowSymbol')` so BDT renders as ৳
  (plain 'symbol' renders "BDT 1,500.00"). No hardcoded $/USD found in frontend/src.
- Mismatch test already uses "eur" (not bdt). to_cents unchanged. Factories unit_price left as is (optional item).
- Checks: test_payments 62 passed; ruff clean; lint + build OK. Full suite 536 passed / 5 failed / 6 skipped:
  the 5 failures come from the pre-existing partial patient work (blood group + NID required), fixed in Phases 2/4.

## Phase 2: Patient blood group [done]
- Patient model/schema/service reset to HEAD, then Phase 2 applied (the partial NID work is in the backup patch and is
  rebuilt to spec in Phase 4). Superseded untracked `migrations/add_patient_id_docs.py` removed (in backup patch).
- Files: app/models/patient.py (ck_patients_blood_group), app/schemas/patient.py (required on create, NON_NULLABLE on
  update), migrations/patient_blood_group_check.py (new, in STEPS), migrations/__main__.py, app/models/medical_record.py
  (patient_blood_group), app/schemas/medical_record.py, frontend Patients.jsx / MedicalRecords.jsx / patient/MyRecords.jsx,
  tests test_crud.py / test_migrations.py / test_ownership.py / test_booking.py, e2e/run.mjs.
- N+1: list endpoint already selectinloads appointment->patient; new test asserts SELECT count is constant (mutation-checked).
- Checks: ruff clean; full suite 547 passed, 6 skipped; migrations on local dev DB: run 1 added the CHECK, run 2 no-op;
  lint + build OK.

## Phase 3: Multiple medicines per prescription [done]
- Pre-existing partial bulk work (path-keyed, wrapper response, per-row queries, blank-line churn in the service) replaced
  with the spec (originals in backup patch); prescription_item schema/service restarted from HEAD.
- Backend: schemas/prescription_item.py (PrescriptionItemLine, PrescriptionItemBulkCreate, unique_medicines, max 20),
  services/prescription_item_service.py (create_prescription_items_bulk: 1 medicine query, 1 existing query, add_all,
  commit or flush), routes/prescription_items.py (POST /bulk before /{item_id}), schemas/prescription.py (items),
  services/prescription_service.py (one transaction, rollback on error). permissions.py untouched.
- Frontend: services/api.js (bulkCreate), components/prescriptions/MedicineRows.jsx (new), utils/medicineLines.js (new),
  pages/PrescriptionItems.jsx ("Add medicines" modal; edit keeps single form), pages/Prescriptions.jsx (optional rows).
- Tests: tests/test_prescription_items_bulk.py (new, 26 cases incl. a forced IntegrityError race), permission matrix + bulk.
- Checks: ruff clean; bulk + matrix 308 passed; full suite 576 passed, 6 skipped; lint + build OK.

## Phase 4: Patient NID / birth certificate [done]
- Backend: app/models/patient.py (nid, birth_certificate_no, uq_/ck_ constraints, identity_complete property),
  app/schemas/patient.py (NID/BirthCertificate types, dhaka_today, age_on, identity_problem/check_identity, create
  validator, response fields), app/services/patient_service.py (merged-value check on PATCH -> 422; unique violations by
  constraint_name -> 409), app/auth/permissions.py (patients:identity: admin, receptionist, doctor), app/routes/patients.py
  (numbers blanked for roles without patients:identity; identity_complete kept accurate), migrations/patient_identity_docs.py
  (new, in STEPS after blood group).
- Frontend: utils/identity.js (new), pages/Patients.jsx (NID or birth cert field by Dhaka age, flip clears hidden field,
  unchanged identity fields not sent on edit, detail rows, "Complete profile" badge), services/api.js labels.
- Tests: tests/test_patient_identity.py (new, 46 cases), test_migrations.py (rollback drops columns; pre-flight/report test),
  adult NIDs added to test_crud.py / test_ownership.py / test_booking.py / e2e/run.mjs.
- Checks: ruff clean; full suite 623 passed, 6 skipped; dev DB migrate run 1 added 2 columns + 4 constraints, run 2 no-op
  (4 legacy adults reported without NID); fresh DB meditrack_plan_check: 2 runs exit 0, then dropped; lint + build OK.

## Phase 5: Final verification [done; stopped at commit STOP: user said do not commit]
- ruff: All checks passed. pytest: 623 passed, 6 skipped (baseline 541 passed, 6 skipped). lint clean; build OK.
- e2e (local Auth Emulator + meditrack_db_test): fake-Stripe mode exit 0 "All checks passed" (106 checks);
  Stripe-off mode exit 0 "All checks passed" (97 checks). Services stopped afterwards.
- Nothing staged. No .env, keys or dumps touched (backend/.env already had STRIPE_CURRENCY=bdt).
