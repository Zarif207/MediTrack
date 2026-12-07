/** Helpers for forms that add several medicines to a prescription at once. */

/** The API accepts at most this many medicines per request. */
export const MAX_MEDICINE_LINES = 20

let lastKey = 0

export function emptyLine() {
  lastKey += 1
  return { key: lastKey, medicine_id: '', dosage: '', frequency: '', duration: '', quantity: '' }
}

/**
 * Why `quantity` of `medicine` cannot be prescribed right now, or null.
 * `held` is what this line already holds (when editing an existing item),
 * which is returned to stock before the new quantity is taken.
 * The server checks again under a lock; this only saves a round trip.
 */
export function stockProblem(medicine, quantity, held = 0) {
  if (!medicine) return null
  const available = medicine.stock_quantity + held
  if (available <= 0) return 'Out of stock.'
  if (/^\d+$/.test(String(quantity)) && Number(quantity) > available) return `Only ${available} in stock.`
  return null
}

export const findMedicine = (medicines, id) => medicines.find((m) => String(m.medicine_id) === String(id))

/** "(42 in stock)" / "(out of stock)" for medicine pickers. */
export const stockLabel = (m) => (m.stock_quantity > 0 ? `(${m.stock_quantity} in stock)` : '(out of stock)')

/**
 * Same rules as a single prescription item, plus stock when `medicines` is
 * given. Returns one error object per line.
 */
export function validateLines(lines, medicines = []) {
  return lines.map((line) => {
    const e = {}
    if (!line.medicine_id) e.medicine_id = 'Choose a medicine.'
    for (const k of ['dosage', 'frequency', 'duration']) if (!line[k].trim()) e[k] = 'Required.'
    if (!/^\d+$/.test(String(line.quantity)) || Number(line.quantity) < 1 || Number(line.quantity) > 10000) {
      e.quantity = 'Enter a whole number from 1 to 10,000.'
    }
    const short = line.medicine_id && stockProblem(findMedicine(medicines, line.medicine_id), line.quantity)
    if (short && !e.quantity) e.quantity = short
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
