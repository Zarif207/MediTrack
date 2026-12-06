/**
 * Patient identity documents. Mirrors app/schemas/patient.py on the server:
 * from age 18 an NID (10, 13 or 17 digits) is required; under 18 a birth
 * certificate number (17 digits) is required and there is no NID. Age is
 * counted on today's date in Bangladesh, whatever the browser's time zone.
 */
export const NID_PATTERN = /^(\d{10}|\d{13}|\d{17})$/
export const BIRTH_CERT_PATTERN = /^\d{17}$/
export const IDENTITY_FIELDS = ['date_of_birth', 'nid', 'birth_certificate_no']

// en-CA formats dates as YYYY-MM-DD.
const DHAKA_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' })

export const dhakaTodayISO = () => DHAKA_DATE.format(new Date())

/** 'adult' (18+, the birthday counts), 'child', or null while the date is incomplete. */
export function ageGroup(dob, today = dhakaTodayISO()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob ?? '')) return null
  const [y, m, d] = dob.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  const age = ty - y - (tm < m || (tm === m && td < d) ? 1 : 0)
  return age >= 18 ? 'adult' : 'child'
}

/** Field errors for the identity rule; empty when it is satisfied. */
export function identityErrors({ date_of_birth: dob, nid = '', birth_certificate_no: bc = '' }) {
  const e = {}
  const group = ageGroup(dob)
  if (group === 'adult') {
    if (!nid.trim()) e.nid = 'Enter the NID (required from age 18).'
    else if (!NID_PATTERN.test(nid.trim())) e.nid = 'NID must be 10, 13 or 17 digits (numbers only).'
  } else if (group === 'child') {
    if (!bc.trim()) e.birth_certificate_no = 'Enter the birth certificate number (required under 18).'
    else if (!BIRTH_CERT_PATTERN.test(bc.trim())) e.birth_certificate_no = 'Birth certificate number must be exactly 17 digits (numbers only).'
  }
  return e
}

/** Shows only the first and last few digits, e.g. "1234•••••890". */
export function maskIdNumber(value) {
  if (!value) return ''
  const s = String(value)
  if (s.length <= 7) return '•'.repeat(s.length)
  return `${s.slice(0, 4)}${'•'.repeat(s.length - 7)}${s.slice(-3)}`
}
