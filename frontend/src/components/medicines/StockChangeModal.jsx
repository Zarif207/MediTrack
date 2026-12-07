/**
 * Restock (add units) or Adjust (a signed correction with a required note).
 * The server checks everything again and refuses to go below zero.
 */
import { useState } from 'react'
import { medicinesApi } from '../../services/api'
import { useForm } from '../../hooks/useForm'
import FormModal from '../ui/FormModal'
import { Input, Textarea } from '../ui/Field'

const LIMIT = 1_000_000

function validate(v, mode, stockNow) {
  const e = {}
  const text = String(v.change).trim()
  if (mode === 'restock') {
    if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > LIMIT) e.change = 'Enter a whole number of units from 1 to 1,000,000.'
  } else {
    if (!/^-?\d+$/.test(text) || Number(text) === 0 || Math.abs(Number(text)) > LIMIT) {
      e.change = 'Enter a whole number, e.g. -3 to remove 3 units or 5 to add 5.'
    } else if (stockNow + Number(text) < 0) {
      e.change = `Only ${stockNow} in stock: you can remove at most ${stockNow}.`
    }
    if (!v.note.trim()) e.note = 'Say why the stock is being corrected.'
  }
  if (v.note.length > 255) e.note = 'At most 255 characters.'
  return e
}

export default function StockChangeModal({ medicine, onClose, onSaved }) {
  const [mode, setMode] = useState('restock')
  const form = useForm({ change: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  if (!medicine) return null

  async function save() {
    const errs = validate(form.values, mode, medicine.stock_quantity)
    form.setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    setError(null)
    try {
      const updated = await medicinesApi.changeStock(medicine.medicine_id, {
        change: Number(form.values.change.trim()),
        reason: mode === 'restock' ? 'restock' : 'adjustment',
        note: form.values.note.trim() || null,
      })
      onSaved(updated)
    } catch (err) {
      setError(form.applyServerErrors(err))
    } finally {
      setBusy(false)
    }
  }

  const tab = (value, label) => (
    <button type="button" role="radio" aria-checked={mode === value}
      onClick={() => { setMode(value); form.setErrors({}); setError(null) }}
      className={`rounded-md px-3 py-1.5 text-[13px] font-medium ${mode === value ? 'bg-surface text-ink-900 shadow-sm' : 'text-ink-600 hover:text-ink-900'}`}>
      {label}
    </button>
  )

  return (
    <FormModal open onClose={onClose} size="md" busy={busy} error={error} onSubmit={save}
      title={`${mode === 'restock' ? 'Restock' : 'Adjust'} ${medicine.medicine_name}`}
      description={`${medicine.strength} · ${medicine.stock_quantity} in stock now`}
      submitLabel={mode === 'restock' ? 'Add units' : 'Save correction'}>
      <div role="radiogroup" aria-label="Kind of change" className="inline-flex gap-1 rounded-lg bg-ink-100 p-1">
        {tab('restock', 'Restock')}
        {tab('adjust', 'Adjust')}
      </div>
      {mode === 'restock' ? (
        <Input label="Units to add" required inputMode="numeric" autoComplete="off" {...form.bind('change')} />
      ) : (
        <Input label="Change in units" required inputMode="numeric" autoComplete="off"
          hint="Negative to remove (e.g. -3 for expired or damaged units), positive to add." {...form.bind('change')} />
      )}
      <Textarea label={mode === 'restock' ? 'Note' : 'Reason'} required={mode === 'adjust'} maxLength={255}
        hint={mode === 'restock' ? 'Optional, e.g. supplier or delivery number' : 'Required, e.g. "3 expired"'}
        {...form.bind('note')} />
    </FormModal>
  )
}
