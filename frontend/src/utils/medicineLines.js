/** Helpers for forms that add several medicines to a prescription at once. */

/** The API accepts at most this many medicines per request. */
export const MAX_MEDICINE_LINES = 20

let lastKey = 0

export function emptyLine() {
  lastKey += 1
  return { key: lastKey, medicine_id: '', dosage: '', frequency: '', duration: '', quantity: '' }
}

/** Same rules as a single prescription item. Returns one error object per line. */
export function validateLines(lines) {
  return lines.map((line) => {
    const e = {}
    if (!line.medicine_id) e.medicine_id = 'Choose a medicine.'
    for (const k of ['dosage', 'frequency', 'duration']) if (!line[k].trim()) e[k] = 'Required.'
    if (!/^\d+$/.test(String(line.quantity)) || Number(line.quantity) < 1 || Number(line.quantity) > 10000) {
      e.quantity = 'Enter a whole number from 1 to 10,000.'
    }
    return e
  })
}

export const hasLineErrors = (errors) => errors.some((e) => Object.keys(e).length > 0)

/** Line errors (keyed by line key) minus removed lines and fields that just changed. */
export function keepLineErrors(errors, before, next) {
  return Object.fromEntries(next.map((line) => {
    const prev = before.find((l) => l.key === line.key)
    const e = { ...(errors[line.key] ?? {}) }
    if (prev) for (const f of Object.keys(e)) if (prev[f] !== line[f]) delete e[f]
    return [line.key, e]
  }))
}

export function linesPayload(lines) {
  return lines.map((line) => ({
    medicine_id: Number(line.medicine_id),
    dosage: line.dosage.trim(),
    frequency: line.frequency.trim(),
    duration: line.duration.trim(),
    quantity: Number(line.quantity),
  }))
}

/**
 * Split an ApiError's field errors into per-line errors ("items.<n>.<field>")
 * and the rest (e.g. "items" for list-level problems, or other form fields).
 */
export function lineServerErrors(err, count) {
  const lineErrors = Array.from({ length: count }, () => ({}))
  const other = {}
  for (const [key, msg] of Object.entries(err?.fieldErrors ?? {})) {
    const m = /^items\.(\d+)\.(\w+)$/.exec(key)
    if (m && Number(m[1]) < count) lineErrors[Number(m[1])][m[2]] = msg
    else other[key] = msg
  }
  return { lineErrors, other }
}
