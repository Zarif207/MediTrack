# Browser end-to-end tests

`run.mjs` drives headless Chrome over the DevTools protocol through the real app:

```
Chrome → Vite app (Firebase Web SDK → Auth Emulator) → FastAPI (Admin SDK → Auth Emulator) → meditrack_db_test
```

Nothing here contacts production Firebase or the development database. `start_backend.py`,
`seed.py` and `set_role.py` refuse to run against any database whose name does not end in `_test`.
Ports default to 8001 (API) and 5174 (app), so they do not clash with normal dev servers on 8000/5173.

Requirements: Google Chrome, Node 22+, and the backend virtualenv. No packages are added to the project.

## Run

Four terminals, from the repository root:

```bash
# 1. Firebase Auth Emulator (local only; no Java needed for auth)
npx firebase-tools@15.34.0 emulators:start --only auth --project meditrack-7fe46

# 2. API on the test database, verifying emulator tokens
cd backend && E2E_FAKE_STRIPE=1 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 .venv/bin/python ../e2e/start_backend.py

# 3. App with the Web SDK pointed at the emulator
cd frontend && VITE_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 VITE_API_BASE_URL=http://127.0.0.1:8001 npx vite --port 5174

# 4. Headless Chrome, then the test (it resets the test DB and emulator accounts itself)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/meditrack-e2e about:blank &
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node e2e/run.mjs
```

Set `E2E_SHOTS=/some/dir` to save screenshots.

## Responsive and touch audit (`responsive.mjs`)

Same four terminals as above, then instead of (or after) `run.mjs`:

```bash
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 E2E_SHOTS=/tmp/meditrack-shots node e2e/responsive.mjs
```

It resets the test DB and emulator, creates one account per role (patient, doctor, pharmacist,
receptionist, accountant, admin) plus a patient file, two bookings with an image and a PDF attached,
a medicine, a record, a prescription and a bill. Then, for each viewport — 375×812, 414×896,
768×1024 and 1024×768 with mobile + touch emulation, and 1280×800 desktop — and for signed-out plus
every role, it opens every route that role can reach (the public pages, or the role's own sidebar
links plus profile, notifications and home) and checks:

- no horizontal scroll: `document.documentElement.scrollWidth <= innerWidth`;
- on touch viewports, every link, button, form control and ARIA widget is at least 44×44 px
  (inline links inside running text are allowed, as WCAG 2.5.8 does);
- on phones, no input, select or textarea under 16px (iOS zooms into those);
- no uncaught page errors; `(pointer: coarse)` really matches on the touch viewports.

Overlays, at every size: the app drawer (opens, moves focus in, traps Tab, locks the page, closes on
Escape and returns focus to the menu button), an "Add patient" form (submit button on screen,
full-screen sheet on phones, focus trap, Escape), the notifications panel (fits the screen,
full-width sheet on phones), the account menu, the attachment viewer (overflow, scroll lock, focus
trap, a real touch swipe to the next file, an Open/Download card instead of a PDF iframe on touch,
arrow keys on desktop) and the public mobile menu (scroll lock, Escape).

Screenshots go to `$E2E_SHOTS/<viewport>/<role>/<route>.png`, with a `responsive-report.json` that
lists every undersized target and small control by page. Narrow a run with
`E2E_VIEWPORTS=375x812,768x1024` and/or `E2E_ROLES=patient,admin`; `E2E_SKIP_ROUTES=1` runs only
the overlay checks.

Notes on headless Chrome (macOS):

- The script opens its own tab, keeps it in front and turns on focus emulation. A hidden tab gets no
  animation frames, so framer-motion enter/exit animations would never finish. Chrome's updater can
  open `chrome://settings/help` in the test browser at any time and take the foreground.
- Start Chrome for this suite with flags that do not depend on the display's vsync:

  ```bash
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 \
    --user-data-dir=/tmp/meditrack-e2e --no-first-run --no-default-browser-check --disable-component-update \
    --disable-gpu --disable-gpu-vsync --disable-frame-rate-limit \
    --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows about:blank &
  ```

- Swipes are sent as touch `PointerEvent`s dispatched on the viewer, because CDP's
  `Input.dispatchTouchEvent` hangs in headless Chrome. That exercises the app's gesture code, not
  Chrome's own touch pipeline; pinch zoom is not automated.
- Key presses are sent as full `keyDown` events (a bare `rawKeyDown` is what CDP examples often use).

## What it covers (112 checks with fake Stripe, 103 with Stripe off)

Homepage, signed out and signed in: every link and CTA lands on the right route, all photos load with alt text, one h1, no overflow, mobile header and menu. Sign-up through the UI lands straight on the patient dashboard (no admin approval); booking is
gated until the patient completes its profile (UI prompt and `409` from the API); the patient creates its
own file (`POST /patients/me`, a second attempt is `409`) and the admin is notified; booking through the
UI; the booking is listed and survives a reload; it is stored against the account UID and the patient's
own file; another
patient gets `404`; patient-only navigation; **Back to home** from the desktop sidebar and the mobile
drawer keeps the session and returning to the dashboard does not loop; sign-out lands on the home
page signed out; protected pages then redirect to sign-in; sign-in through the UI returns to the
requested page; an unlinked doctor sees no appointments or records and is told why; doctor navigation
has no admin or billing pages; a linked doctor sees their own appointment and loses it when re-linked
to another doctor record; no uncaught page errors.

Stripe modes for `start_backend.py`: **off by default** (a key in `backend/.env` is ignored),
`E2E_FAKE_STRIPE=1` for the fake below, or `E2E_REAL_STRIPE=1` to use your `sk_test_` key (then run
`stripe listen`; the signed-webhook checks in `run.mjs` only pass in fake mode). Run the suite in both
the default and fake modes: it checks the right Pay-button state for each, and that only patients can pay.

`E2E_FAKE_STRIPE=1` replaces Stripe's API calls with `fake_stripe.py` (no network, test key only).
Webhook signatures are still verified by the real code: `run.mjs` signs events with the fake's secret.
The payment checks cover Pay → redirect to `checkout.stripe.com` (intercepted, never loaded), cancel and
success returns, signed and forged webhooks, duplicates, and the staff "Pending payments" / "Fully paid"
groups. For a real Stripe test-mode run see *Stripe (test mode)* in the root README.

## Emulator limitations

In emulator mode the Admin SDK does **not** check token signatures or expiry (verified in
`firebase_admin/_token_gen.py`). Expiry handling is covered by `backend/tests/test_auth.py`; signature
checks are done by Google's verifier in production. For this reason the backend refuses to start with
`APP_ENV=production` while `FIREBASE_AUTH_EMULATOR_HOST` is set, and logs a warning otherwise. The
frontend ignores `VITE_FIREBASE_AUTH_EMULATOR_HOST` in production builds.

## Manual check against real Firebase

The emulator tests prove the code paths; this confirms the real project configuration. Use
**dedicated test accounts** only — never real patient accounts — and do not paste their passwords
into tickets, chat or commit messages.

1. In Firebase Console → Authentication → Users, add three test users with addresses you control
   (for example `meditrack.qa.patient+1@yourdomain`, `…admin+1@…`, `…doctor+1@…`). Store their passwords
   in your password manager.
2. Start the normal servers (`uvicorn app.main:app`, `npm run dev`) **without** any `*_EMULATOR_HOST`
   variable. Check the API log does not show the emulator warning.
3. Sign up / sign in as each account once so a profile exists. Make the admin with
   `python create_admin.py <uid>`; assign Patient and Doctor in **Users & roles**, and link the doctor
   account to a doctor record.
4. As the patient: book, reload, sign out, sign back in — the booking is still listed.
5. In the browser dev tools Network tab, confirm API calls carry `Authorization: Bearer …` and that a
   request with the header removed returns `401`.
6. Token refresh: leave the tab open for over an hour (ID tokens last 60 minutes), then navigate — the
   page should load without signing in again.
7. Revocation: revoke the test user's sessions (Admin SDK `revoke_refresh_tokens`, or disable then
   re-enable the user in the Console). The next API call returns `401` and the app returns to sign-in.
8. Afterwards delete the test users in the Console and set their profiles back to *Awaiting access* in
   **Users & roles** (the app has no profile-delete action).
