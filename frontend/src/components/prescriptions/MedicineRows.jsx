import { RiAddLine, RiDeleteBinLine } from 'react-icons/ri'
import Button, { IconButton } from '../ui/Button'
import { FieldGrid, Input, Select } from '../ui/Field'
import { MAX_MEDICINE_LINES, emptyLine, findMedicine, stockLabel, stockProblem } from '../../utils/medicineLines'

/**
 * Repeatable medicine lines: medicine, dosage, frequency, duration, quantity.
 * A medicine chosen on another line, or already on the prescription
 * (`takenIds`), cannot be chosen again, and neither can one that is out of
 * stock. A quantity above the current stock is flagged on the line as it is
 * typed. Lines can be removed down to `min`.
 */
export default function MedicineRows({
  lines, onChange, errors = [], medicines, takenIds = [], min = 1, addLabel = 'Add another medicine',
}) {
  const onPrescription = new Set(takenIds.map(String))
  const update = (i, field, value) => onChange(lines.map((l, j) => (j === i ? { ...l, [field]: value } : l)))

  return (
    <div className="space-y-3">
      {lines.map((line, i) => {
        const e = errors[i] ?? {}
        const otherLines = new Set(lines.filter((_, j) => j !== i).map((l) => String(l.medicine_id)).filter(Boolean))
        const chosen = findMedicine(medicines, line.medicine_id)
        const short = stockProblem(chosen, line.quantity)
        const bind = (field) => ({
          name: `${field}-${line.key}`,
          value: line[field],
          onChange: (ev) => update(i, field, ev.target.value),
          error: e[field] ?? (field === 'quantity' && line.quantity !== '' ? short : null) ?? undefined,
        })
        return (
          <div key={line.key} role="group" aria-label={`Medicine ${i + 1}`}
            className="space-y-3 rounded-md border border-ink-100 p-3.5">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <p className="eyebrow">Medicine {i + 1}</p>
              {lines.length > min && (
                <IconButton icon={RiDeleteBinLine} tone="danger" label={`Remove medicine ${i + 1}`}
                  onClick={() => onChange(lines.filter((_, j) => j !== i))} />
              )}
            </div>
            <Select label="Medicine" required {...bind('medicine_id')}>
              <option value="">Select…</option>
              {medicines.map((m) => {
                const id = String(m.medicine_id)
                const note = onPrescription.has(id) ? ' (already on prescription)' : otherLines.has(id) ? ' (on another line)' : ''
                const empty = m.stock_quantity <= 0 && id !== String(line.medicine_id)
                return (
                  <option key={id} value={id} disabled={!!note || empty}>
                    {m.medicine_name} {m.strength} · {m.dosage_form} {stockLabel(m)}{note}
                  </option>
                )
              })}
            </Select>
            <FieldGrid>
              <Input label="Dosage" required maxLength={50} placeholder="e.g. 1 tablet" {...bind('dosage')} />
              <Input label="Frequency" required maxLength={100} placeholder="e.g. Twice daily after meals" {...bind('frequency')} />
              <Input label="Duration" required maxLength={50} placeholder="e.g. 7 days" {...bind('duration')} />
              <Input label="Quantity" required inputMode="numeric" pattern="[0-9]*" autoComplete="off" {...bind('quantity')} />
            </FieldGrid>
          </div>
        )
      })}
      {lines.length < MAX_MEDICINE_LINES ? (
        <Button variant="secondary" size="sm" icon={RiAddLine} onClick={() => onChange([...lines, emptyLine()])}>
          {addLabel}
        </Button>
      ) : (
        <p className="text-xs text-ink-500">You can add up to {MAX_MEDICINE_LINES} medicines at a time.</p>
      )}
    </div>
  )
}
