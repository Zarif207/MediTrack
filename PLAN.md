# MediTrack: implementation plan for Claude Code

> **How to use (Zarif):** put this file at the repo root as `PLAN.md`, open a terminal in the repo, run `claude`, and type:
> **"Read PLAN.md and execute it from start to finish. Follow its rules and stop only at the STOP points."**
> (Add "local commits approved" if you want a commit after each phase.)
>
> **Claude Code:** this file is your complete brief. Work through the phases in order without waiting for prompts. Pause only at the points marked **🛑 STOP**. Keep a running checklist in `PLAN_PROGRESS.md` (untracked) so you can resume if the session ends.

---

## 1. Context

MediTrack is a deployed hospital appointment and patient record system. It is a monorepo:

- `backend/`: Python 3.13, FastAPI, SQLAlchemy 2, Pydantic v2, Psycopg 3, Firebase Admin, Stripe. Postgres.
- `frontend/`: React 19, Vite, Tailwind CSS 4, React Router, Firebase Auth.
- `e2e/`: browser end-to-end test (`run.mjs`) with a fake Stripe (`fake_stripe.py`).
- Production: Vercel (`meditrack-api` root `backend`, `meditrack` root `frontend`), Neon Postgres, Stripe **test mode**. **Every push to `main` deploys production.**

Facts verified in the code (main @ 2cdbd34). Re-check them before relying on them:

- **No Alembic.** Migrations are small idempotent, additive scripts in `backend/migrations/`, registered in `STEPS` in `backend/migrations/__main__.py`. `python -m migrations` creates missing tables, then runs each step. Template to copy: `backend/migrations/add_doctor_link.py` (check first, single `engine.begin()` transaction, print what changed, manual rollback SQL in the docstring).
- `tests/conftest.py` rebuilds the schema in `<db>_test` from the models every run, so tests see model changes automatically. `tests/test_migrations.py` rolls the schema back and re-migrates; extend it for every new migration.
- Vercel build runs `python -m migrations.vercel_build`. It migrates only with `MIGRATE=production|preview`. Do not change this.
- Permissions: `backend/app/auth/permissions.py` (`ROLE_PERMISSIONS`, deny by default). Ownership: `backend/app/auth/ownership.py` (`can_access`, `is_patient`, `is_scoped`, `not_found`).
- PATCH schemas extend `UpdateModel` (`backend/app/schemas/common.py`); `NON_NULLABLE` lists fields that may not be set to null; `changes()` returns the set fields.
- `Patient.blood_group` **already exists** (String(5), nullable), with a `BloodGroup` Literal in `schemas/patient.py` and a dropdown in `frontend/src/pages/Patients.jsx`.
- `prescription_items` **already has** `UniqueConstraint(prescription_id, medicine_id, name="uq_prescription_medicine")`. Write access: admin and doctor (`prescription_items:write`); pharmacist and patients are read-only.
- Stripe: `to_cents(bill.amount)` (×100) in `backend/app/services/payment_service.py`; currency from `settings.stripe_currency`.
- Patients are created through `POST /patients/` by admin/receptionist. Test fixtures: `backend/tests/factories.py` (patients Alice b.1990, Bob b.1985).
- CI (`.github/workflows/`) runs: `ruff check . ../e2e --config ruff.toml`, `python -m pytest -q`, `python -m migrations` twice on an empty DB, `npm ci && npm run lint && npm run build`.

## 2. Rules (non-negotiable)

1. **Never commit, push, merge or open PRs** unless Zarif approves at a STOP point.
2. **Never connect to or run anything against a remote database** (Neon production or preview). Tests and migrations run only on local Postgres. Production steps are listed in section 6 for Zarif to do.
3. **Never weaken backend authorization.** Keep deny-by-default, keep ownership checks. New permissions may only restrict.
4. Stripe stays in test mode. Don't change key validation.
5. Never print, commit or edit secrets. Don't touch `.env` files except adding a non-secret `STRIPE_CURRENCY=bdt` line to local `backend/.env` if one exists. Don't stage `.env`, JSON keys, or DB dumps.
6. Schema changes = model change **plus** a new migration script registered in `STEPS` **plus** a `test_migrations.py` update.
7. Every behaviour change gets tests. Don't delete, skip or weaken existing tests; update their data when a new rule requires it.
8. No unrelated refactors. Keep lockfiles and config.
9. Never claim tests pass without running them and showing the summary line.
10. Read the relevant model, schema, service, route, page and tests **before** editing each area.

## 3. Defaults chosen (Zarif can change these before starting)

- Under-18 patients **may not** have an NID (they get one at 18 in Bangladesh); adults' birth certificate number is optional.
- NID and birth certificate numbers are **hidden from accountants**; visible to admin, receptionist, doctor, and the patient on their own file.
- Age is computed with today's date in `Asia/Dhaka` (Vercel runs in UTC).
- Bulk prescription items: 1 to 20 items per request.

---

## 4. Phases

Do all work on one local branch, `feat/dec-2026-changes`, created from `main` in Phase 0. After each phase: run the phase checks, fix failures (re-run only failing tests while fixing, then the full suite once), record the results and the files touched in `PLAN_PROGRESS.md`, and continue to the next phase **without stopping** unless a STOP applies.

Commits: by default nothing is committed until Phase 5. If Zarif's starting message says **"local commits approved"**, make one local commit at the end of each phase after its checks pass (never push).

### Phase 0: Baseline

1. `git status` must be clean and on `main`. If not, **🛑 STOP** and ask Zarif.
2. `git pull`, then `git checkout -b feat/dec-2026-changes`.
3. Backend: `cd backend && source .venv/bin/activate && pip install -r requirements-dev.txt && ruff check . ../e2e --config ruff.toml && python -m pytest -q`.
4. Frontend: `cd frontend && npm ci && npm run lint && npm run build`.
5. Record pass/skip counts. If local Postgres isn't reachable or the baseline fails, **🛑 STOP** and report the exact error.

### Phase 1: Currency USD → BDT (no schema change)

Changes:
- `backend/app/core/config.py`: `stripe_currency: str = "bdt"` (keep the validator).
- `backend/.env.example`: `# STRIPE_CURRENCY=bdt  # must match VITE_CURRENCY`.
- `frontend/.env.example`: add `# VITE_CURRENCY=BDT`.
- `frontend/src/utils/format.js`: `const CURRENCY = import.meta.env.VITE_CURRENCY ?? 'BDT'`; one module-level `new Intl.NumberFormat('en-BD', { style: 'currency', currency: CURRENCY })` used by `formatCurrency`.
- Search `frontend/src` for hardcoded `$`, `USD`, `usd` in UI text and route amounts through `formatCurrency`.
- `README.md`: env tables (`STRIPE_CURRENCY` → `bdt`, `VITE_CURRENCY` → `BDT`, around lines 65, 82, 238, 241). Also remove the stale `render.yaml` mentions (file was deleted).
- `backend/tests/test_payments.py`: `stripe_on` fixture `"bdt"`, `event(... currency="bdt")` default, `price_data` assertion `"bdt"`. The amount/currency mismatch test must use a currency other than `bdt` (e.g. `"usd"`).
- `e2e/fake_stripe.py`: `settings.stripe_currency = "bdt"`.
- `e2e/run.mjs`: webhook `currency: 'bdt'`; bill amounts `'1500.00'` and `'800.00'` (instead of `'45.00'`, `'20.00'`), and any `amount_total` derived from them (×100).
- Optional realism: `backend/tests/factories.py` medicine `unit_price` `12.00`; update dependent assertions if you change bill amounts (prefer leaving bill amounts as is to avoid churn).
- Do **not** change `to_cents()`.

Checks: `python -m pytest -q tests/test_payments.py`, full suite, ruff, `npm run lint && npm run build`.

### Phase 2: Patient blood group (finish existing feature)

Changes:
- `backend/app/schemas/patient.py`: `PatientCreate.blood_group: BloodGroup` (required). `PatientUpdate`: keep optional, add `"blood_group"` to `NON_NULLABLE`.
- `backend/app/models/patient.py`: `__table_args__ = (CheckConstraint("blood_group IS NULL OR blood_group IN ('A+','A-','B+','B-','AB+','AB-','O+','O-')", name="ck_patients_blood_group"),)`.
- New `backend/migrations/patient_blood_group_check.py`: print DB name; count rows where `blood_group` is not null and not one of the 8; if any, print them (ids only) and exit **without changes**; otherwise add `ck_patients_blood_group` if it isn't in `pg_constraint`. Rollback in docstring: `ALTER TABLE patients DROP CONSTRAINT IF EXISTS ck_patients_blood_group;`. Append to `STEPS`.
- `backend/app/models/medical_record.py`: property `patient_blood_group` returning `self.appointment.patient.blood_group` (None-safe). `backend/app/schemas/medical_record.py`: `patient_blood_group: str | None = None`. `medical_record_service.py` already selectinloads `Appointment.patient`; confirm no N+1.
- `frontend/src/pages/Patients.jsx`: Blood group required on create (validation "Choose a blood group."); when editing a legacy patient with no value, allow saving other fields.
- `frontend/src/pages/MedicalRecords.jsx`: add `['Blood group', viewing.patient_blood_group]` to the detail list. `frontend/src/pages/patient/MyRecords.jsx`: show it too.
- Update API patient creations lacking `blood_group`: `tests/test_ownership.py` (~line 84), `tests/test_booking.py` (~line 207), `e2e/run.mjs` (~line 248). `tests/test_crud.py` `PATIENT` already has it.
- Tests: create without blood_group → 422; PATCH `{"blood_group": null}` → 422; PATCH phone on a factory patient (null blood group) → 200; medical record GET includes `patient_blood_group`.
- `tests/test_migrations.py`: in the rollback test, also `ALTER TABLE patients DROP CONSTRAINT ck_patients_blood_group` and assert it is restored.

Checks: `python -m pytest -q tests/test_crud.py tests/test_migrations.py`, full suite; `python -m migrations` twice on the local dev DB (second run no-op); frontend lint + build.

### Phase 3: Multiple medicines per prescription (no schema change)

API:
- `POST /prescription-items/bulk` body `{"prescription_id": int, "items": [{"medicine_id", "dosage", "frequency", "duration", "quantity"}, ...]}` → `201`, `list[PrescriptionItemResponse]`.
- Dependency `require_permission("prescription_items:write")`; same ownership check as single create (`_owned_prescription`, 404 when not accessible). Declare the route **before** `/{item_id}` routes.
- All or nothing: 422 for empty list, >20 items, or duplicate `medicine_id` in the request; 404 if prescription or any medicine missing (name the ids); 409 if any medicine is already on the prescription (name them); `IntegrityError` → rollback + 409.
- `POST /prescriptions/` accepts optional `items` (same line schema, max 20, no duplicates). Prescription + items in one transaction.

Changes:
- `backend/app/schemas/prescription_item.py`: `PrescriptionItemLine` (same field limits as `PrescriptionItemCreate`, no `prescription_id`); `PrescriptionItemBulkCreate` with `items: list[PrescriptionItemLine] = Field(min_length=1, max_length=20)` and a duplicate-medicine validator.
- `backend/app/services/prescription_item_service.py`: `create_prescription_items_bulk(db, prescription_id, lines, *, commit=True)`: one query for medicines, one for existing items, `add_all`, one commit (or `flush` when `commit=False`), reload with `selectinload(PrescriptionItem.medicine)` for names.
- `backend/app/routes/prescription_items.py`: the bulk endpoint.
- `backend/app/schemas/prescription.py`: `PrescriptionCreate.items: list[PrescriptionItemLine] = Field(default_factory=list, max_length=20)` + duplicate validator.
- `backend/app/services/prescription_service.py`: `create_prescription` currently does `Prescription(**data.model_dump())`: use `model_dump(exclude={"items"})`, `flush()`, call bulk helper with `commit=False`, single commit, rollback on error.
- Keep single create/PATCH/DELETE unchanged. Do not change `permissions.py`.
- `frontend/src/services/api.js`: `prescriptionItemsApi.bulkCreate(body)` → POST `/prescription-items/bulk` (follow the existing `resource()` helper style).
- `frontend/src/pages/PrescriptionItems.jsx`: "Add medicines" modal = one prescription select + repeatable rows (medicine, dosage, frequency, duration, quantity), "Add another medicine" button, remove button per row (minimum 1, max 20). In each row's medicine dropdown, disable medicines chosen in another row or already on the selected prescription. Per-row validation (reuse current rules) and server error display. Editing an existing item keeps the single-item form. Users without write permission see no add button (unchanged).
- `frontend/src/pages/Prescriptions.jsx`: offer the same rows in the New prescription modal (optional rows), sent as `items`; update the success toast.

Tests (new `backend/tests/test_prescription_items_bulk.py`, using `factories.py`; add extra `Medicine` rows inside tests as needed):
- doctor adds 3 → 201, 3 rows; admin can too.
- unknown medicine among 3 → 404, 0 new rows.
- duplicate in request → 422; medicine already on prescription → 409, 0 new rows.
- empty list → 422; 21 items → 422.
- patient, pharmacist, accountant, receptionist → 403; doctor not linked / other doctor's prescription → 404.
- `POST /prescriptions/` with 2 items → both created; with one bad medicine → neither prescription nor items created.
- Add the bulk route to `tests/test_permission_matrix.py` (writers: admin, doctor).

Checks: new test file + permission matrix, full suite, ruff, frontend lint + build.

### Phase 4: Patient NID / birth certificate (schema change)

Rules:
- Age from `date_of_birth` with `datetime.now(ZoneInfo("Asia/Dhaka")).date()`; 18th birthday counts as adult.
- Age ≥ 18: `nid` required, digits only, length 10, 13 or 17. `birth_certificate_no` optional.
- Age < 18: `birth_certificate_no` required, exactly 17 digits. `nid` must be empty.
- `""`/whitespace → `null`. Each number unique when present (duplicate → 409 naming the field).
- Applies on create; on update only when `date_of_birth`, `nid` or `birth_certificate_no` is in the PATCH (validate the **merged** stored+new values). Other edits on incomplete legacy patients succeed.

Changes:
- `backend/app/models/patient.py`: `nid: Mapped[str | None] = mapped_column(String(17), nullable=True, unique=True)`, same for `birth_certificate_no`; CHECKs `ck_patients_nid_format` (`nid IS NULL OR nid ~ '^([0-9]{10}|[0-9]{13}|[0-9]{17})$'`) and `ck_patients_birth_cert_format` (`birth_certificate_no IS NULL OR birth_certificate_no ~ '^[0-9]{17}$'`). Constraint names for uniques: `uq_patients_nid`, `uq_patients_birth_certificate_no`.
- New `backend/migrations/patient_identity_docs.py`: idempotent single transaction; add each column/constraint only if missing; print count of patients missing their required document. Rollback in docstring: `ALTER TABLE patients DROP COLUMN IF EXISTS nid, DROP COLUMN IF EXISTS birth_certificate_no;`. Append to `STEPS` after the blood-group step.
- `backend/app/schemas/patient.py`: `NID` and `BirthCertificate` annotated types (strip, empty→None, regex); `dhaka_today()` and `age_on()` helpers; a shared `check_identity(dob, nid, bc)` used by a `model_validator(mode="after")` on `PatientCreate` and by the service on update. `PatientResponse`: `nid: str | None`, `birth_certificate_no: str | None`, `identity_complete: bool` (computed from the rule; legacy nulls serialize fine).
- `backend/app/services/patient_service.py`: `update_patient` merges and validates as above (422 via `HTTPException`); map unique violations on `nid` / `birth_certificate_no` (check `exc.orig.diag.constraint_name`) to 409 messages; keep the existing email message for email.
- `backend/app/auth/permissions.py`: add `"patients:identity"` to admin, receptionist, doctor only.
- `backend/app/routes/patients.py`: for users who are not patients and lack `patients:identity`, return responses with `nid` and `birth_certificate_no` set to `None` (build the response model and blank the fields; don't mutate ORM objects). Patients still see their own.
- `frontend/src/pages/Patients.jsx`: after DOB is set, show "NID" (18+) or "Birth certificate number" (<18), `inputMode="numeric"`, same validation as backend, send `null` when empty and clear the hidden field when DOB flips. Detail view shows the number. List shows a "Complete profile" badge when `identity_complete` is false (use the existing `StatusBadge`).
- `frontend/src/services/api.js`: field labels `nid: 'NID'`, `birth_certificate_no: 'Birth certificate number'`.
- Update every API patient creation for adults with a valid NID (`tests/test_crud.py` `PATIENT`, `tests/test_ownership.py`, `tests/test_booking.py`, `e2e/run.mjs`), making them unique across tests.

Tests (new `backend/tests/test_patient_identity.py`): adult with 10/13/17-digit NID → 201; adult without NID → 422; 11 digits / letters → 422; child with 17-digit birth cert → 201; child without → 422; child with NID → 422; duplicate NID → 409; duplicate birth cert → 409; factory patient (nulls) PATCH phone → 200 and `identity_complete` false; PATCH DOB making a child an adult without NID → 422; 18th birthday today (Dhaka) → adult; accountant GET sees `nid` null, receptionist sees it, patient sees own. `test_permission_matrix.py`/`test_roles.py` updated if they assert the exact permission sets. `test_migrations.py`: rollback drops both columns; migration restores them.

Checks: new test file + `test_migrations.py`, full suite, ruff, `python -m migrations` twice on local dev DB, also on a fresh local DB (`createdb meditrack_plan_check`, run twice, then `dropdb meditrack_plan_check`), frontend lint + build.

### Phase 5: Final verification and handoff

1. Full run on the combined working tree: ruff, `python -m pytest -q`, `npm run lint`, `npm run build`. Show the summary lines.
2. If Chrome and the Firebase emulator are available, run the e2e per `e2e/README.md`; otherwise say it was skipped.
3. `git status` and `git diff --stat`: confirm no `.env`, keys, dumps, `PLAN.md` or `PLAN_PROGRESS.md` staged.
4. Write a short summary: files changed per phase, new migrations, test counts before/after, anything skipped.
5. **🛑 STOP: ask Zarif to approve commits** (skip if local commits were already approved). On approval, commit, preferably one commit per phase (messages: "Switch currency to BDT", "Require patient blood group and show it on records", "Add bulk prescription items", "Add patient NID and birth certificate"). `git add -p` is interactive and unavailable, so stage by file; where phases share a file, fold those changes into the later phase's commit.
6. **🛑 STOP: ask Zarif to approve pushing** `feat/dec-2026-changes` (never `main`). Pushing a branch runs CI and creates Vercel preview deployments only. Never push or merge to `main`: that deploys production and is done by Zarif in section 6, step 8.

---

## 5. Things Claude Code must never do in this plan

- Run `python -m migrations` (or any SQL) with a non-local `DATABASE_URL`.
- Use `vercel` CLI deploys, change Vercel/Neon/Stripe/Firebase settings, or set `MIGRATE`.
- Push to or merge into `main`.

## 6. Production rollout (Zarif does these; Claude Code only lists them at the end)

Order matters: **migrate the databases first, then set env vars, then merge to `main`.** Migrations only add, so the live code keeps working on the new schema; merging first would deploy code expecting columns that don't exist.

1. **Inspect:** Vercel → Storage → production Neon DB → *Open in Neon Console* → **Tables**: note row counts of `patients`, `bills`, and how many bills are `pending` (their amounts will be read as taka).
2. **Backup branch:** Neon → **Branches** → **New branch** → parent = production branch, data = current point in time → name `backup-before-dec-2026` → **Create**.
3. **Rehearsal branch:** create `migrate-test` the same way → **Connect** → select `migrate-test`, **Connection pooling off** → copy URL → locally: `cd backend && DATABASE_URL='<url>' python -m migrations` twice. Output must show the `migrate-test` host and no invalid-row warnings. Delete the branch after.
4. **Preview DB (MediTrack-2):** same command with its direct (non-pooled) URL.
5. **Production DB:** Neon → production branch → **Connect** → pooling off → copy → `DATABASE_URL='<url>' python -m migrations` twice. Check `https://meditrack-api.vercel.app/health` → `{"status":"ok","database":"connected"}`.
6. **Stripe:** Dashboard → **Test mode** on → Settings → Business → Account details: check settlement currency; confirm BDT and its minimum charge on https://docs.stripe.com/currencies. Webhooks need no change.
7. **Vercel env vars:** `meditrack-api` → Settings → Environment Variables → `STRIPE_CURRENCY=bdt` (Production + Preview). Frontend project `meditrack` → `VITE_CURRENCY=BDT` (Production + Preview). Save; don't redeploy yet.
8. **Merge:** on GitHub open a PR from `feat/dec-2026-changes` and merge it into `main` once CI is green. The merge deploys both projects.
9. **Confirm:** Vercel → each project → **Deployments**: newest Production deployment is **Ready** on the merge commit. If the frontend deployment was skipped, ⋯ → **Redeploy** so `VITE_CURRENCY` is built in.
10. **Smoke test live:** `/health` OK; amounts show `৳`; add then delete a test adult and child patient; doctor adds 3 medicines at once; patient pays a small bill with `4242 4242 4242 4242` and it turns paid.

Rollback: Vercel → Deployments → previous Ready production deployment → ⋯ → **Promote to Production**. Data: Neon branch `backup-before-dec-2026` or Neon **Restore** (discards later writes; decide carefully). Manual SQL rollback is in each migration's docstring (Neon → SQL Editor), only after rolling the code back.

## 7. Open item (not code)

Confirm the leaked Firebase service-account key is revoked: Google Cloud Console → IAM & Admin → Service Accounts → `firebase-adminsdk-…@meditrack-7fe46` → **Keys**. Only the key currently in Vercel's `FIREBASE_SERVICE_ACCOUNT_JSON` should remain.
