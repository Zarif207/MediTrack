// Responsive / touch audit: every route each role can open, at phone, tablet and
// desktop sizes, through the real app on the Auth Emulator and the *_test DB.
// Same setup as run.mjs (see e2e/README.md). No packages are added.
//
// Per page:   no horizontal overflow, tappable elements ≥44×44 on touch viewports,
//             no form control under 16px on phones, no uncaught page errors.
// Overlays:   app drawer, a FormModal, the notifications sheet, the attachment
//             viewer and the public mobile menu — overflow, focus trap, Escape,
//             focus return, body scroll lock.
// Screenshots: $E2E_SHOTS/<viewport>/<role>/<route>.png
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const APP = process.env.E2E_APP_URL ?? 'http://localhost:5174'
const API = process.env.E2E_API_URL ?? 'http://127.0.0.1:8001'
const EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'
const CDP = process.env.CDP_URL ?? 'http://127.0.0.1:9333'
const SHOTS = process.env.E2E_SHOTS
const PY = join(here, '..', 'backend', '.venv', 'bin', 'python')
// Optional filters: E2E_VIEWPORTS=375x812,1280x800  E2E_ROLES=patient,admin
const only = (env) => (process.env[env] ? new Set(process.env[env].split(',')) : null)
const ONLY_VP = only('E2E_VIEWPORTS')
const ONLY_ROLE = only('E2E_ROLES')

const VIEWPORTS = [
  { name: '375x812', width: 375, height: 812, touch: true },
  { name: '414x896', width: 414, height: 896, touch: true },
  { name: '768x1024', width: 768, height: 1024, touch: true },
  { name: '1024x768', width: 1024, height: 768, touch: true },
  { name: '1280x800', width: 1280, height: 800, touch: false },
].filter((v) => !ONLY_VP || ONLY_VP.has(v.name))

let failures = 0
let passes = 0
const check = (ok, msg) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); if (ok) passes++; else failures++ }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── Emulator + API helpers ──
async function emu(path, body) {
  const r = await fetch(`http://${EMU}/identitytoolkit.googleapis.com/v1/accounts:${path}?key=e2e`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, returnSecureToken: true }),
  })
  return r.json()
}
const api = (path, token, opts = {}) => fetch(`${API}${path}`, {
  ...opts,
  headers: { ...(opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), Authorization: `Bearer ${token}`, ...(opts.headers ?? {}) },
})
const json = async (res) => {
  const r = await res
  if (!r.ok) throw new Error(`${r.url} → HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.json()
}
const setRole = (uid, role) => execFileSync(PY, [join(here, 'set_role.py'), uid, role], { cwd: join(here, '..', 'backend') })

// ── CDP ──
// A tab of our own, in front: background tabs do not process touch input.
const tab = await (await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' })).json()
const ws = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let msgId = 0
const pending = new Map()
let pageErrors = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails.exception?.description?.split('\n')[0] ?? m.params.exceptionDetails.text)
  if (pending.has(m.id)) { pending.get(m.id)(m.result ?? m); pending.delete(m.id) }
})
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++msgId
  const timer = setTimeout(() => { pending.delete(id); console.log(`  (CDP ${method} timed out)`); resolve({}) }, 15000)
  pending.set(id, (v) => { clearTimeout(timer); resolve(v) })
  ws.send(JSON.stringify({ id, method, params }))
})
const js = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value
async function waitFor(expr, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { if (await js(expr)) return true; await sleep(120) }
  return false
}
async function key(k, { shift = false } = {}) {
  if (k === 'Escape') await front()
  const codes = { Tab: 9, Escape: 27, Enter: 13 }
  const base = { key: k, code: k, windowsVirtualKeyCode: codes[k], nativeVirtualKeyCode: codes[k], modifiers: shift ? 8 : 0 }
  // A full keyDown (what a real keyboard produces); Chrome does not route a bare
  // rawKeyDown for Escape to the page's listeners reliably.
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}
async function setViewport(v) {
  await send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: 1, mobile: v.touch })
  await send('Emulation.setTouchEmulationEnabled', { enabled: v.touch, maxTouchPoints: v.touch ? 5 : 1 })
}
// Wait for the route's data: no skeletons or spinners left in the page.
const SETTLED = `document.readyState === 'complete' && !!document.querySelector('#root > *') &&
  ![...document.querySelectorAll('.animate-pulse, .animate-spin')].some((n) => n.getClientRects().length)`
// Chrome's updater can open chrome://settings/help in the test browser and bring it to
// the front; a hidden tab gets no animation frames. Keep our tab in front.
const front = () => send('Page.bringToFront')
async function go(path) {
  await front()
  await send('Page.navigate', { url: `${APP}${path}` })
  await sleep(350)
  await waitFor(SETTLED, 12000)
  await sleep(250)
}
const slug = (p) => (p === '/' ? 'home' : p.replace(/^\//, '').replace(/[/?#=&]+/g, '_'))
async function shot(vp, role, name) {
  if (!SHOTS) return
  const dir = join(SHOTS, vp.name, role)
  mkdirSync(dir, { recursive: true })
  const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  if (s.data) writeFileSync(join(dir, `${name}.png`), Buffer.from(s.data, 'base64'))
}

// ── In-page audit ──
// Tappable: links, buttons, form controls, ARIA widgets. Ignored: invisible or
// sr-only elements, and inline links inside running text (WCAG 2.5.8 exception).
const AUDIT = `(() => {
  const vw = innerWidth
  const sel = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=menuitem],[role=radio],[role=option]'
  const describe = (el, r) => {
    const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.name || el.type || '').trim().replace(/\\s+/g, ' ').slice(0, 40)
    return el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? '[' + el.type + ']' : '') + ' "' + name + '" ' + Math.round(r.width) + 'x' + Math.round(r.height)
  }
  const inText = (el) => {
    if (el.tagName !== 'A' || getComputedStyle(el).display !== 'inline') return false
    const block = el.parentElement?.closest('p,li,dd,td,label,div')
    return !!block && block.textContent.trim().length > el.textContent.trim().length + 2
  }
  const small = []
  const smallFonts = []
  const offscreen = []
  // With a modal open, the page behind it is covered by the backdrop: only the top dialog counts.
  const modals = [...document.querySelectorAll('[role=dialog][aria-modal=true]')]
  const top = modals.at(-1)
  for (const el of document.querySelectorAll(sel)) {
    if (!el.getClientRects().length || el.closest('[aria-hidden=true],[inert]')) continue
    if (top && !top.contains(el)) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.pointerEvents === 'none' && !el.disabled) continue
    let r = el.getBoundingClientRect()
    if (r.width <= 2 || r.height <= 2) continue
    // Stretched link/button (an absolutely positioned ::after over its card): the card is the target.
    const after = getComputedStyle(el, '::after')
    if (after.content !== 'none' && after.position === 'absolute' && el.offsetParent) r = el.offsetParent.getBoundingClientRect()
    if (el.matches('input[type=checkbox],input[type=radio]')) {
      const label = el.closest('label') ?? (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]'))
      if (label) r = label.getBoundingClientRect()
    }
    if (!inText(el) && (r.width < 43.5 || r.height < 43.5)) small.push(describe(el, r))
    if (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]):not([type=submit]):not([type=button]),select,textarea')
      && parseFloat(cs.fontSize) < 16) smallFonts.push(describe(el, r) + ' ' + cs.fontSize)
    if (r.right > vw + 1 && !el.closest('[class*=overflow-x-auto],[class*=overflow-auto]')) offscreen.push(describe(el, r))
  }
  return {
    overflow: document.documentElement.scrollWidth - vw,
    coarse: matchMedia('(pointer: coarse)').matches,
    small, smallFonts, offscreen,
  }
})()`

const totals = { pages: 0, overflow: 0, small: 0, smallFonts: 0, errors: 0 }
const report = []
async function auditPage(vp, role, label) {
  const a = await js(AUDIT)
  if (!a) {
    totals.pages++
    totals.errors++
    check(false, `[${vp.name}] ${role} ${label} — the page did not respond to the audit`)
    return null
  }
  const phone = vp.width < 640
  const small = vp.touch ? a.small : []
  const fonts = phone ? a.smallFonts : []
  const errs = pageErrors.splice(0)
  totals.pages++
  totals.overflow += a.overflow > 0 ? 1 : 0
  totals.small += small.length
  totals.smallFonts += fonts.length
  totals.errors += errs.length
  report.push({ viewport: vp.name, role, page: label, ...a, small, smallFonts: fonts, errors: errs })
  const ok = a.overflow <= 0 && !small.length && !fonts.length && !errs.length && (!vp.touch || a.coarse)
  const why = [
    a.overflow > 0 && `overflow +${a.overflow}px`,
    small.length && `${small.length} targets <44px: ${small.slice(0, 4).join('; ')}${small.length > 4 ? '; …' : ''}`,
    fonts.length && `${fonts.length} controls <16px: ${fonts.slice(0, 3).join('; ')}`,
    errs.length && `page errors: ${errs.join(' | ')}`,
    vp.touch && !a.coarse && 'pointer:coarse not active',
  ].filter(Boolean).join(' · ')
  check(ok, `[${vp.name}] ${role} ${label}${why ? ` — ${why}` : ''}`)
  return a
}

// Tab past the last focusable element and Shift+Tab past the first: focus must
// stay inside `container` the whole time (so the wrap-around is really tested).
async function focusTrapped(container) {
  const n = await js(`[...document.querySelector(${JSON.stringify(container)}).querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((e) => e.getClientRects().length).length`)
  for (const shift of [false, true]) {
    for (let i = 0; i < n + 2; i++) {
      await key('Tab', { shift })
      if (!(await js(`!!document.activeElement?.closest(${JSON.stringify(container)})`))) return false
    }
  }
  return true
}
const bodyLocked = `getComputedStyle(document.body).overflow === 'hidden' || getComputedStyle(document.documentElement).overflow === 'hidden'`
const overflowNow = 'document.documentElement.scrollWidth - innerWidth'
const inViewport = (sel) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 })()`

// ── Seed accounts and data (test DB + emulator only) ──
execFileSync(PY, [join(here, 'seed.py')], { cwd: join(here, '..', 'backend') })
await fetch(`http://${EMU}/emulator/v1/projects/${process.env.FIREBASE_PROJECT_ID ?? 'meditrack-7fe46'}/accounts`, { method: 'DELETE' })
const stamp = Date.now().toString(36)
const PASSWORD = `Resp-${stamp}-pass`
const accounts = {}
async function account(role) {
  const email = `${role}-${stamp}@example.com`
  const a = await emu('signUp', { email, password: PASSWORD })
  await json(api('/auth/register', a.idToken, { method: 'POST', body: '{}' }))
  accounts[role] = { email, uid: a.localId, token: a.idToken }
  return accounts[role]
}
const admin = await account('admin')
setRole(admin.uid, 'admin')
const patient = await account('patient')
for (const role of ['doctor', 'pharmacist', 'receptionist', 'accountant']) {
  const acct = await account(role)
  await json(api(`/auth/users/${acct.uid}/role`, admin.token, { method: 'PATCH', body: JSON.stringify({ role }) }))
}
const file = await json(api('/patients/me', patient.token, { method: 'POST', body: JSON.stringify({
  first_name: 'Erin', last_name: 'Longname-Example-Hyphenated', date_of_birth: '1990-02-03', gender: 'Female',
  phone: '+880 1711 000000', blood_group: 'B+', nid: `19900203${String(Date.now()).slice(-5)}`, address: '12 Example Road, Dhaka',
}) }))
const dayISO = (ahead) => {
  const d = new Date(); d.setDate(d.getDate() + ahead); while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const appt = await json(api('/appointments/book', patient.token, { method: 'POST', body: JSON.stringify({
  doctor_id: 1, appointment_date: dayISO(7), appointment_time: '10:00', reason: 'Recurring chest discomfort after exercise, about two weeks.',
}) }))
await json(api('/appointments/book', patient.token, { method: 'POST', body: JSON.stringify({ doctor_id: 2, appointment_date: dayISO(9), appointment_time: '11:30' }) }))
await json(api(`/auth/users/${accounts.doctor.uid}/link-doctor`, admin.token, { method: 'PATCH', body: JSON.stringify({ doctor_id: 1 }) }))
// Two attachments, so the viewer has something to swipe between. A real
// 320×200 PNG is built in-process (zlib + CRC), no image files are committed.
const { deflateSync, crc32 } = await import('node:zlib')
function png(w, h) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 30 + x % 200; raw[o + 1] = 100 + y % 120; raw[o + 2] = 90 }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')
for (const [name, type, data] of [['chest-xray-scan.png', 'image/png', png(320, 200)], ['previous-discharge-summary.pdf', 'application/pdf', pdf]]) {
  const fd = new FormData(); fd.append('file', new Blob([data], { type }), name)
  await json(api(`/appointments/${appt.appointment_id}/attachments`, patient.token, { method: 'POST', body: fd }))
}
// Clinical and billing rows so tables and cards have content.
const med = await json(api('/medicines/', admin.token, { method: 'POST', body: JSON.stringify({
  medicine_name: 'Atorvastatin', generic_name: 'Atorvastatin calcium', dosage_form: 'Tablet', strength: '20 mg', manufacturer: 'Example Pharmaceuticals Limited', unit_price: '12.50', stock_quantity: 140,
}) }))
const record = await json(api('/medical-records/', admin.token, { method: 'POST', body: JSON.stringify({
  appointment_id: appt.appointment_id, diagnosis: 'Stable angina, suspected; exercise stress test ordered.', symptoms: 'Chest tightness on exertion, relieved by rest.', treatment_notes: 'Start statin. Review in two weeks with results.',
}) }))
await json(api('/prescriptions/', admin.token, { method: 'POST', body: JSON.stringify({
  record_id: record.record_id, instructions: 'Take in the evening after food.', items: [{ medicine_id: med.medicine_id, dosage: '1 tablet', frequency: 'Once daily at night', duration: '30 days', quantity: 30 }],
}) }))
await json(api('/bills/', admin.token, { method: 'POST', body: JSON.stringify({ patient_id: file.patient_id, appointment_id: appt.appointment_id, amount: '1500.00' }) }))
console.log(`seeded: patient file ${file.patient_id}, appointment ${appt.appointment_id} with 2 files, record, prescription, bill`)

// ── Browser session helpers ──
await send('Runtime.enable')
await send('Page.enable')
await send('Page.bringToFront')
await send('Emulation.setFocusEmulationEnabled', { enabled: true })
async function signOut() {
  await send('Page.navigate', { url: 'about:blank' })
  await sleep(150)
  await send('Storage.clearDataForOrigin', { origin: new URL(APP).origin, storageTypes: 'indexeddb,local_storage,session_storage' })
}
async function signIn(role) {
  await signOut()
  await go('/auth/sign-in')
  await waitFor(`!!document.querySelector('input[type=email]')`)
  await js(`(() => { const set = (sel, v) => { const i = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })) }
    set('input[type=email]', ${JSON.stringify(accounts[role].email)}); set('input[autocomplete="current-password"]', ${JSON.stringify(PASSWORD)}); return true })()`)
  await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Sign in')?.click()`)
  const ok = await waitFor(`location.pathname === '/dashboard' && !!document.querySelector('nav[aria-label=Main]')`, 20000)
  check(ok, `${role} signs in`)
  return ok
}

// ── Overlay checks ──
async function checkDrawer(vp, role) {
  if (vp.width >= 1024) return
  await go('/dashboard')
  const opened = await js(`(() => { const b = document.querySelector('button[aria-label="Open navigation"]'); if (!b) return false; b.focus(); b.click(); return true })()`)
  await waitFor(`!!document.querySelector('[role=dialog][aria-label=Navigation]')`, 3000)
  await sleep(350)
  const drawer = '[role=dialog][aria-label=Navigation]'
  check(opened && await js(`!!document.querySelector('${drawer}')`), `[${vp.name}] ${role} drawer opens`)
  check(await js(`!!document.activeElement?.closest('${drawer}')`), `[${vp.name}] ${role} drawer moves focus inside`)
  check(await js(bodyLocked), `[${vp.name}] ${role} drawer locks body scroll`)
  check(await js(overflowNow) <= 0, `[${vp.name}] ${role} drawer: no horizontal overflow`)
  await auditPage(vp, role, 'drawer open')
  await shot(vp, role, 'overlay-drawer')
  check(await focusTrapped(drawer), `[${vp.name}] ${role} drawer traps focus`)
  await key('Escape')
  await sleep(400)
  check(!(await js(`!!document.querySelector('${drawer}')`)), `[${vp.name}] ${role} drawer closes on Escape`)
  check(await js(`document.activeElement?.getAttribute('aria-label') === 'Open navigation'`), `[${vp.name}] ${role} drawer returns focus to the menu button`)
  check(!(await js(bodyLocked)), `[${vp.name}] ${role} drawer unlocks body scroll`)
}

async function checkFormModal(vp, role) {
  await go('/patients')
  await js(`[...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Add patient' && b.getClientRects().length)?.click()`)
  const dlg = '[role=dialog][aria-modal=true]'
  const opened = await waitFor(`!!document.querySelector('${dlg} form')`, 4000)
  await sleep(300)
  check(opened, `[${vp.name}] ${role} "Add patient" form opens`)
  if (!opened) return
  const geo = await js(`(() => { const d = document.querySelector('${dlg}').getBoundingClientRect(); const f = document.querySelector('${dlg} button[type=submit]').getBoundingClientRect(); return { w: Math.round(d.width), h: Math.round(d.height), submitBottom: Math.round(f.bottom), vh: innerHeight } })()`)
  check(geo.submitBottom <= geo.vh, `[${vp.name}] ${role} form submit button is on screen (${geo.submitBottom} ≤ ${geo.vh})`)
  if (vp.width < 640) check(geo.w >= vp.width - 1 && geo.h >= geo.vh - 1, `[${vp.name}] ${role} form is a full-screen sheet on phones (${geo.w}×${geo.h})`)
  check(await js(bodyLocked), `[${vp.name}] ${role} form locks body scroll`)
  await auditPage(vp, role, 'form modal open')
  await shot(vp, role, 'overlay-form-modal')
  check(await focusTrapped(dlg), `[${vp.name}] ${role} form traps focus`)
  await key('Escape')
  await sleep(350)
  check(!(await js(`!!document.querySelector('${dlg}')`)), `[${vp.name}] ${role} form closes on Escape`)
}

async function checkNotifications(vp, role) {
  await go('/dashboard')
  await js(`document.querySelector('header button[aria-label^="Notifications"]')?.click()`)
  const panel = '[data-sheet=notifications]'
  const opened = await waitFor(`!!document.querySelector('${panel}')`, 3000)
  await waitFor(SETTLED, 5000)
  await sleep(300)
  check(opened, `[${vp.name}] ${role} notifications open`)
  if (!opened) return
  check(await js(inViewport(panel)), `[${vp.name}] ${role} notifications fit the screen`)
  if (vp.width < 640) check(await js(`document.querySelector('${panel}').getBoundingClientRect().width >= innerWidth - 1`), `[${vp.name}] ${role} notifications are a full-width sheet on phones`)
  await auditPage(vp, role, 'notifications open')
  await shot(vp, role, 'overlay-notifications')
  await key('Escape')
  await sleep(350)
  check(!(await js(`!!document.querySelector('${panel}')`)), `[${vp.name}] ${role} notifications close on Escape`)
}

async function checkAccountMenu(vp, role) {
  await go('/dashboard')
  await js(`document.querySelector('header button[aria-haspopup=menu]')?.click()`)
  const menu = '[role=menu]'
  const opened = await waitFor(`!!document.querySelector('${menu}')`, 3000)
  await sleep(300)
  check(opened && await js(inViewport(menu)), `[${vp.name}] ${role} account menu opens on screen`)
  await auditPage(vp, role, 'account menu open')
  await key('Escape')
  await sleep(350)
}

async function checkViewer(vp, role) {
  await go('/appointments')
  await js(`[...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Files' && b.getClientRects().length)?.click()`)
  const opener = 'button[aria-label^="Open chest-xray"]'
  const thumbs = await waitFor(`!!document.querySelector('${opener}')`, 5000)
  check(thumbs, `[${vp.name}] ${role} attachment thumbnails show`)
  if (!thumbs) return
  await waitFor(SETTLED, 5000)
  await auditPage(vp, role, 'appointments with files')
  await js(`document.querySelector('${opener}').click()`)
  const viewer = '[role=dialog][data-viewer]'
  const opened = await waitFor(`!!document.querySelector('${viewer} img[src^=blob]')`, 6000)
  await sleep(300)
  check(opened, `[${vp.name}] ${role} viewer opens the image`)
  if (!opened) return
  check(await js(overflowNow) <= 0, `[${vp.name}] ${role} viewer: no horizontal overflow`)
  check(await js(bodyLocked), `[${vp.name}] ${role} viewer locks body scroll`)
  await auditPage(vp, role, 'viewer open')
  await shot(vp, role, 'overlay-viewer-image')
  check(await focusTrapped(viewer), `[${vp.name}] ${role} viewer traps focus`)
  const counter = () => js(`document.querySelector('${viewer} h2')?.textContent ?? ''`)
  if (vp.touch) {
    // Swipe left: touch pointer events on the stage (CDP's Input.dispatchTouchEvent hangs in
    // headless Chrome, so the pointer sequence a finger produces is dispatched directly).
    await js(`(async () => {
      const img = document.querySelector('${viewer} img')
      const y = innerHeight / 2
      const fire = (type, x) => img.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }))
      fire('pointerdown', innerWidth - 40)
      for (let x = innerWidth - 60; x > 40; x -= 40) { fire('pointermove', x); await new Promise((r) => setTimeout(r, 12)) }
      fire('pointerup', 40)
      return true
    })()`)
    await sleep(450)
    check((await counter()).includes('discharge'), `[${vp.name}] ${role} swipe left shows the next file [${await counter()}]`)
    // PDFs on touch devices: an Open / Download card, not an iframe.
    check(await js(`!document.querySelector('${viewer} iframe') && [...document.querySelectorAll('${viewer} a, ${viewer} button')].some((b) => /Open|Download/.test(b.textContent))`),
      `[${vp.name}] ${role} PDF shows an Open/Download card on touch`)
    await auditPage(vp, role, 'viewer pdf')
    await shot(vp, role, 'overlay-viewer-pdf')
  } else {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
    await sleep(300)
    check((await counter()).includes('discharge'), `[${vp.name}] ${role} arrow key shows the next file`)
  }
  await key('Escape')
  await sleep(350)
  check(!(await js(`!!document.querySelector('${viewer}')`)), `[${vp.name}] ${role} viewer closes on Escape`)
}

async function checkPublicMenu(vp, role) {
  if (vp.width >= 1024) return
  await go('/')
  await js(`document.querySelector('button[aria-controls=mobile-nav]')?.click()`)
  const opened = await waitFor(`!!document.querySelector('#mobile-nav')`, 3000)
  await sleep(350)
  check(opened, `[${vp.name}] ${role} public menu opens`)
  check(await js(bodyLocked), `[${vp.name}] ${role} public menu locks body scroll`)
  check(await js(overflowNow) <= 0, `[${vp.name}] ${role} public menu: no horizontal overflow`)
  await auditPage(vp, role, 'public menu open')
  await shot(vp, role, 'overlay-public-menu')
  await key('Escape')
  await sleep(400)
  check(!(await js(`!!document.querySelector('#mobile-nav')`)), `[${vp.name}] ${role} public menu closes on Escape`)
}

// ── Run ──
const PUBLIC = ['/', '/public/doctors', '/public/departments', '/about', '/privacy', '/data-deletion', '/appointments/book',
  '/auth/sign-in', '/auth/sign-up', '/auth/forgot-password', '/no-such-page']
const ROLES = ['signed-out', 'patient', 'doctor', 'pharmacist', 'receptionist', 'accountant', 'admin'].filter((r) => !ONLY_ROLE || ONLY_ROLE.has(r))

for (const role of ROLES) {
  let routes = PUBLIC
  if (role === 'signed-out') {
    await signOut()
  } else {
    await setViewport(VIEWPORTS.at(-1))
    if (!(await signIn(role))) continue
    const nav = await js(`[...document.querySelectorAll('nav[aria-label=Main] a')].map((a) => a.pathname)`)
    routes = [...new Set([...nav, '/notifications', '/profile', '/'])]
    if (role === 'patient') routes.push('/payments/complete')
  }
  for (const vp of VIEWPORTS) {
    await setViewport(vp)
    // E2E_SKIP_ROUTES=1: overlays only, for a quick run.
    for (const route of process.env.E2E_SKIP_ROUTES ? [] : routes) {
      await go(route)
      if (role !== 'signed-out' && route !== '/' && (await js('location.pathname')).startsWith('/auth/')) {
        check(false, `[${vp.name}] ${role} ${route} redirected to sign-in`)
        continue
      }
      await auditPage(vp, role, route)
      await shot(vp, role, slug(route))
    }
    if (role === 'signed-out') await checkPublicMenu(vp, role)
    if (role === 'patient') { await checkDrawer(vp, role); await checkViewer(vp, role); await checkAccountMenu(vp, role) }
    if (role === 'admin') { await checkDrawer(vp, role); await checkFormModal(vp, role); await checkNotifications(vp, role) }
  }
}

if (SHOTS) {
  mkdirSync(SHOTS, { recursive: true })
  writeFileSync(join(SHOTS, 'responsive-report.json'), JSON.stringify({ totals, report }, null, 2))
}
console.log(`\npages audited: ${totals.pages} · pages with overflow: ${totals.overflow} · targets <44px: ${totals.small} · controls <16px: ${totals.smallFonts} · page errors: ${totals.errors}`)
console.log(`${passes} passed, ${failures} failed`)
ws.close()
await fetch(`${CDP}/json/close/${tab.id}`).catch(() => {})
process.exit(failures ? 1 : 0)
