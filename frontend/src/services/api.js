/**
 * MediTrack API client.
 *
 * - Requests go to VITE_API_BASE_URL, or /api (proxied to FastAPI by Vite).
 * - The signed-in user's Firebase ID token is attached as a Bearer token.
 *   The SDK refreshes expired tokens; on a 401 the request is retried once
 *   with a forced refresh before the session is treated as ended.
 * - Every failure is thrown as an ApiError with a human-readable message, the
 *   HTTP status and, for validation errors, per-field messages.
 * - A 403 with X-Error-Code account_suspended / account_removed means an
 *   administrator blocked this account: ACCOUNT_BLOCKED_EVENT is fired once per
 *   response so AuthContext can show the blocked screen (never the
 *   session-expired flow, and never a retry).
 * - Paged lists: listPage() returns { rows, total } using the X-Total-Count header.
 */
import { auth } from './firebase'

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/$/, '')

/** Fired when the backend rejects the session even after a token refresh. */
export const SESSION_EXPIRED_EVENT = 'meditrack:session-expired'

/** Fired with detail { code, message } when the account has been blocked or removed. */
export const ACCOUNT_BLOCKED_EVENT = 'meditrack:account-blocked'
const BLOCKED_CODES = new Set(['account_suspended', 'account_removed'])

export class ApiError extends Error {
  constructor(message, { status = 0, fieldErrors = {}, code = null, cause } = {}) {
    super(message, { cause })
    this.name = 'ApiError'
    this.status = status
    this.fieldErrors = fieldErrors
    // Machine-readable reason from the X-Error-Code header (e.g. 'slot_taken').
    this.code = code
  }

  get isNetwork() { return this.status === 0 }
  get isForbidden() { return this.status === 403 }
  get isNotFound() { return this.status === 404 }
}

const STATUS_MESSAGES = {
  401: 'Your session has ended. Please sign in again.',
  403: 'You do not have permission to do that.',
  404: 'That item could not be found.',
  409: 'That conflicts with existing data.',
  422: 'Some details need attention.',
  429: 'Too many requests. Please wait a moment and try again.',
  503: 'The service is temporarily unavailable. Please try again shortly.',
}

const FIELD_LABELS = {
  first_name: 'First name', last_name: 'Last name', date_of_birth: 'Date of birth',
  appointment_date: 'Date', appointment_time: 'Time', doctor_id: 'Doctor',
  patient_id: 'Patient', department_id: 'Department', license_number: 'License number',
  unit_price: 'Unit price', stock_quantity: 'Stock', payment_status: 'Payment status',
  payment_method: 'Payment method', blood_group: 'Blood group',
  emergency_contact: 'Emergency contact', medicine_id: 'Medicine',
  prescription_id: 'Prescription', record_id: 'Medical record',
  nid: 'NID', birth_certificate_no: 'Birth certificate number',
}

function humanField(name) {
  return FIELD_LABELS[name] ?? name.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

function cleanValidationMessage(msg = '') {
  // Pydantic prefixes custom messages with "Value error, ".
  return msg.replace(/^Value error, /, '').replace(/^String should/, 'Should')
}

function toApiError(status, data, code = null) {
  const detail = data?.detail
  if (status === 422 && Array.isArray(detail)) {
    const fieldErrors = {}
    for (const e of detail) {
      const field = e.loc?.filter((p) => p !== 'body' && p !== 'query' && p !== 'path').join('.') || 'form'
      if (!fieldErrors[field]) fieldErrors[field] = cleanValidationMessage(e.msg)
    }
    const summary = Object.entries(fieldErrors)
      .map(([f, m]) => (f === 'form' ? m : `${humanField(f)}: ${m}`))
      .join(' ')
    return new ApiError(summary || STATUS_MESSAGES[422], { status, fieldErrors })
  }
  if (status >= 500 && status !== 503) {
    return new ApiError('Something went wrong on our side. Please try again.', { status })
  }
  const message = typeof detail === 'string' && detail ? detail : STATUS_MESSAGES[status] ?? `Request failed (${status}).`
  return new ApiError(message, { status, code })
}

/** Build the ApiError for a failed response, announcing a blocked account first. */
function failure(status, data, code) {
  const error = toApiError(status, data, code)
  if (status === 403 && BLOCKED_CODES.has(code)) {
    window.dispatchEvent(new CustomEvent(ACCOUNT_BLOCKED_EVENT, { detail: { code, message: error.message } }))
  }
  return error
}

async function currentToken(forceRefresh = false) {
  const user = auth?.currentUser
  if (!user) return null
  try {
    return await user.getIdToken(forceRefresh)
  } catch (err) {
    // Firebase refuses to refresh a token for an account an administrator disabled.
    if (err?.code === 'auth/user-disabled') {
      window.dispatchEvent(new CustomEvent(ACCOUNT_BLOCKED_EVENT, {
        detail: { code: 'account_suspended', message: 'Your account has been suspended. Please contact the hospital.' },
      }))
    }
    return null
  }
}

async function send(method, path, { body, params, token }) {
  const url = new URL(`${BASE}${path}`, window.location.origin)
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v)
  }
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`

  try {
    return await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (cause) {
    throw new ApiError(
      'Cannot reach the MediTrack server. Check your connection and try again.',
      { status: 0, cause },
    )
  }
}

/** Send with the token (one forced refresh on 401). Returns { data, headers }. */
async function requestFull(method, path, { body, params } = {}) {
  let token = await currentToken()
  let res = await send(method, path, { body, params, token })

  if (res.status === 401 && token) {
    token = await currentToken(true)
    if (token) res = await send(method, path, { body, params, token })
    if (res.status === 401) window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
  }

  if (res.status === 204) return { data: null, headers: res.headers }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw failure(res.status, data, res.headers.get('X-Error-Code'))
  return { data, headers: res.headers }
}

async function request(method, path, options) {
  return (await requestFull(method, path, options)).data
}

/**
 * Upload one file as multipart/form-data (field "file"). Uses XHR so the
 * caller can show progress: onProgress(fraction 0..1).
 */
function xhrUpload(method, path, file, token, onProgress) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, new URL(`${BASE}${path}`, window.location.origin))
    xhr.setRequestHeader('Accept', 'application/json')
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total) }
    xhr.onload = () => {
      let data = null
      try { data = JSON.parse(xhr.responseText) } catch { /* not JSON */ }
      resolve({ status: xhr.status, data, code: xhr.getResponseHeader('X-Error-Code') })
    }
    xhr.onerror = () => resolve({ status: 0, data: null, code: null })
    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

async function upload(method, path, file, onProgress) {
  let token = await currentToken()
  let res = await xhrUpload(method, path, file, token, onProgress)
  if (res.status === 401 && token) {
    token = await currentToken(true)
    if (token) res = await xhrUpload(method, path, file, token, onProgress)
    if (res.status === 401) window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
  }
  if (res.status === 0) {
    throw new ApiError('Cannot reach the MediTrack server. Check your connection and try again.', { status: 0 })
  }
  if (res.status < 200 || res.status >= 300) throw failure(res.status, res.data, res.code)
  return res.data
}

/**
 * Fetch a protected file with the Bearer token (a plain link cannot send it).
 * Returns { blob, filename }.
 */
async function download(path) {
  let token = await currentToken()
  let res = await send('GET', path, { token })
  if (res.status === 401 && token) {
    token = await currentToken(true)
    if (token) res = await send('GET', path, { token })
  }
  if (!res.ok) throw failure(res.status, await res.json().catch(() => null), res.headers.get('X-Error-Code'))
  const disposition = res.headers.get('Content-Disposition') ?? ''
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  const plain = /filename="([^"]+)"/i.exec(disposition)
  const filename = star ? decodeURIComponent(star[1]) : plain?.[1] ?? 'download'
  return { blob: await res.blob(), filename }
}

const get = (path, params) => request('GET', path, { params })
const post = (path, body) => request('POST', path, { body })
const patch = (path, body) => request('PATCH', path, { body })
const del = (path) => request('DELETE', path)

const PAGE = 100
const MAX_ROWS = 5000

/** Fetch every page of a list endpoint (bounded), so tables never silently truncate. */
async function listAll(path, params = {}) {
  const rows = []
  for (let skip = 0; skip < MAX_ROWS; skip += PAGE) {
    const page = await get(path, { ...params, skip, limit: PAGE })
    rows.push(...page)
    if (page.length < PAGE) break
  }
  return rows
}

export const DEFAULT_PAGE_SIZE = 25

/**
 * One page of a list endpoint: { rows, total }. `page` is 1-based; any other
 * keys are sent as filters (empty values are left out).
 */
export async function listPage(path, { page = 1, pageSize = DEFAULT_PAGE_SIZE, ...filters } = {}) {
  const { data, headers } = await requestFull('GET', path, {
    params: { ...filters, skip: (Math.max(1, page) - 1) * pageSize, limit: pageSize },
  })
  const rows = data ?? []
  const header = Number.parseInt(headers.get('X-Total-Count') ?? '', 10)
  return { rows, total: Number.isFinite(header) ? header : rows.length }
}

function resource(path) {
  return {
    list: (params) => get(path, params),
    /** Use for dropdowns and lookups; tables should use page(). */
    listAll: (params) => listAll(path, params),
    page: (params) => listPage(path, params),
    get: (id) => get(`${path}${id}`),
    create: (body) => post(path, body),
    update: (id, body) => patch(`${path}${id}`, body),
    remove: (id) => del(`${path}${id}`),
  }
}

export const healthApi = { check: () => get('/health') }

export const authApi = {
  register: (displayName) => post('/auth/register', displayName ? { display_name: displayName } : {}),
  me: () => get('/auth/me'),
  updateMe: (body) => patch('/auth/me', body),
  listUsers: (params) => listAll('/auth/users', params),
  listUsersPage: (params) => listPage('/auth/users', params),
  suspendUser: (uid, reason) => post(`/auth/users/${encodeURIComponent(uid)}/suspend`, { reason }),
  unsuspendUser: (uid) => post(`/auth/users/${encodeURIComponent(uid)}/unsuspend`),
  removeUser: (uid, reason) => post(`/auth/users/${encodeURIComponent(uid)}/remove`, { reason }),
  restoreUser: (uid) => post(`/auth/users/${encodeURIComponent(uid)}/restore`),
  userEvents: (uid) => get(`/auth/users/${encodeURIComponent(uid)}/events`),
  setRole: (uid, role) => patch(`/auth/users/${encodeURIComponent(uid)}/role`, { role }),
  linkDoctor: (uid, doctorId) =>
    patch(`/auth/users/${encodeURIComponent(uid)}/link-doctor`, { doctor_id: doctorId }),
  /** Profile picture: JPEG/PNG/WEBP up to 2 MB. Returns the updated profile. */
  setAvatar: (file, onProgress) => upload('PUT', '/auth/me/avatar', file, onProgress),
  removeAvatar: () => del('/auth/me/avatar'),
  myAvatar: () => download('/auth/me/avatar'),
  userAvatar: (uid) => download(`/auth/users/${encodeURIComponent(uid)}/avatar`),
}

export const patientsApi = {
  ...resource('/patients/'),
  /** The signed-in patient's own file; 404 until they complete their profile. */
  me: () => get('/patients/me'),
  createMe: (body) => post('/patients/me', body),
  updateMe: (body) => patch('/patients/me', body),
}
export const departmentsApi = resource('/departments/')
export const doctorsApi = {
  ...resource('/doctors/'),
  availability: (doctorId, on) => get(`/doctors/${doctorId}/availability`, { on }),
}
export const appointmentsApi = {
  ...resource('/appointments/'),
  book: (body) => post('/appointments/book', body),
  cancel: (id) => post(`/appointments/${id}/cancel`),
}
export const attachmentsApi = {
  list: (appointmentId) => get(`/appointments/${appointmentId}/attachments`),
  upload: (appointmentId, file, onProgress) =>
    upload('POST', `/appointments/${appointmentId}/attachments`, file, onProgress),
  download: (attachmentId) => download(`/attachments/${attachmentId}/download`),
  /** Same file and access rules, served with Content-Disposition: inline for the in-app viewer. */
  view: (attachmentId) => download(`/attachments/${attachmentId}/download?inline=1`),
  remove: (attachmentId) => del(`/attachments/${attachmentId}`),
}
export const notificationsApi = {
  list: (params) => get('/notifications', params),
  counts: () => get('/notifications/unread-counts'),
  read: (id) => post(`/notifications/${id}/read`),
  /** Marks every unread notification read, or only those of one sidebar section. */
  readAll: (section) => post('/notifications/read-all', section ? { section } : {}),
}
export const medicalRecordsApi = resource('/medical-records/')
export const medicinesApi = {
  ...resource('/medicines/'),
  /** Restock (change > 0) or adjustment (either sign); the server refuses to go below 0. */
  changeStock: (id, body) => post(`/medicines/${id}/stock`, body),
  movements: (id, params) => get(`/medicines/${id}/movements`, params),
}
export const prescriptionsApi = resource('/prescriptions/')
export const prescriptionItemsApi = {
  ...resource('/prescription-items/'),
  /** Adds up to 20 medicines to one prescription; all are saved or none. */
  bulkCreate: (body) => post('/prescription-items/bulk', body),
}
export const billsApi = {
  ...resource('/bills/'),
  summary: () => get('/bills/summary'),
  /** Amounts by status over every bill matching the same filters as page(). */
  totals: (params) => get('/bills/totals', params),
  /** Server creates (or reuses) a Stripe Checkout Session; returns { checkout_url }. */
  checkout: (id) => post(`/bills/${id}/checkout`),
}
export const paymentsApi = {
  /** Asks the server whether Stripe has confirmed a checkout. */
  sessionStatus: (sessionId) => get(`/payments/stripe/sessions/${encodeURIComponent(sessionId)}`),
}
