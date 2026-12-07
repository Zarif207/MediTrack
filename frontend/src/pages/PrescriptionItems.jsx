import { useMemo, useState } from 'react'
import { RiAddLine, RiDeleteBinLine, RiListCheck3, RiPencilLine } from 'react-icons/ri'
import { medicinesApi, prescriptionItemsApi, prescriptionsApi } from '../services/api'
import { optional, useAsync } from '../hooks/useAsync'
import { usePagedList } from '../hooks/usePagedList'
import { useForm } from '../hooks/useForm'
import { useAuth } from '../context/useAuth'
import { useToast } from '../components/ui/useToast'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import Button, { IconButton } from '../components/ui/Button'
import DataTable from '../components/ui/DataTable'
import SearchInput from '../components/ui/SearchInput'
import Toolbar from '../components/ui/Toolbar'
import FormModal from '../components/ui/FormModal'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { FieldGrid, Input, Select } from '../components/ui/Field'
import { EmptyState } from '../components/ui/States'
import MedicineRows from '../components/prescriptions/MedicineRows'
import { formatDate, plural } from '../utils/format'
import {
  emptyLine, findMedicine, hasLineErrors, keepLineErrors, lineServerErrors, linesPayload, stockProblem, validateLines,
} from '../utils/medicineLines'

// Editing one existing item; new items are added through the multi-medicine form.
const EMPTY = { dosage: '', frequency: '', duration: '', quantity: '' }

function validate(v, medicine, held) {
  const e = {}
  for (const k of ['dosage', 'frequency', 'duration']) if (!v[k].trim()) e[k] = 'Required.'
  if (!/^\d+$/.test(String(v.quantity)) || Number(v.quantity) < 1 || Number(v.quantity) > 10000) e.quantity = 'Enter a whole number from 1 to 10,000.'
  // Raising the quantity takes more stock; the line's current quantity counts as available.
  const short = Number(v.quantity) > held && stockProblem(medicine, v.quantity, held)
  if (short && !e.quantity) e.quantity = short
  return e
}

export default function PrescriptionItems() {
  const { can } = useAuth()
  const { notify } = useToast()
  const canWrite = can('prescription_items:write')
  const canDelete = can('prescription_items:delete')
  const [search, setSearch] = useState('')
  const list = usePagedList(prescriptionItemsApi.page, { search })

  const [editing, setEditing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState(null)
  const form = useForm(EMPTY)

  // "Add medicines": one prescription, several lines.
  const [adding, setAdding] = useState(false)
  const [bulkRx, setBulkRx] = useState('')
  const [rxError, setRxError] = useState(null)
  const [lines, setLines] = useState([])
  const [lineErrors, setLineErrors] = useState({}) // by line key

  // Medicines with current stock: loaded whenever a form opens.
  const formOpen = adding || !!editing
  const medicinesLoad = useAsync(
    () => (formOpen && can('medicines:read') ? optional(medicinesApi.listAll()) : Promise.resolve([])), [formOpen])
  const medicines = useMemo(() => medicinesLoad.data ?? [], [medicinesLoad.data])
  // Prescriptions for "Add medicines", and the medicines already on the chosen one.
  const rxLoad = useAsync(() => (adding ? optional(prescriptionsApi.listAll()) : Promise.resolve([])), [adding])
  const sortedPrescriptions = useMemo(
    () => [...(rxLoad.data ?? [])].sort((a, b) => b.prescription_date.localeCompare(a.prescription_date)),
    [rxLoad.data],
  )
  const onRxLoad = useAsync(
    () => (adding && bulkRx ? optional(prescriptionItemsApi.listAll({ prescription_id: bulkRx })) : Promise.resolve([])),
    [adding, bulkRx])
  const takenOnRx = useMemo(() => (onRxLoad.data ?? []).map((i) => i.medicine_id), [onRxLoad.data])

  function reload() {
    list.reload()
    if (formOpen) medicinesLoad.reload()
    if (adding) onRxLoad.reload()
  }

  function openForm(i) {
    setFormError(null)
    form.reset(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, String(i[k] ?? '')])))
    setEditing(i)
  }

  function openAdd() {
    setFormError(null)
    setRxError(null)
    setBulkRx('')
    setLines([emptyLine()])
    setLineErrors({})
    setAdding(true)
  }

  function changeLines(next) {
    setLineErrors((errs) => keepLineErrors(errs, lines, next))
    setLines(next)
  }

  async function saveBulk() {
    const errs = validateLines(lines, medicines)
    const taken = new Set(takenOnRx.map(String))
    lines.forEach((l, i) => { if (taken.has(String(l.medicine_id))) errs[i].medicine_id = 'Already on this prescription.' })
    const rxErr = bulkRx ? null : 'Choose a prescription.'
    setRxError(rxErr)
    setLineErrors(Object.fromEntries(lines.map((l, i) => [l.key, errs[i]])))
    if (rxErr || hasLineErrors(errs)) return
    setBusy(true)
    setFormError(null)
    try {
      const created = await prescriptionItemsApi.bulkCreate({ prescription_id: Number(bulkRx), items: linesPayload(lines) })
      notify(`${plural(created.length, 'medicine')} added to prescription #${bulkRx}.`)
      setAdding(false)
      reload()
    } catch (err) {
      // 422: per-line messages; 404/409: the server names the medicines involved
      // (e.g. "Not enough stock: …" if stock changed meanwhile). Refresh stock numbers.
      if (err.status === 409) reload()
      const { lineErrors: perLine, other } = lineServerErrors(err, lines.length)
      setLineErrors(Object.fromEntries(lines.map((l, i) => [l.key, perLine[i]])))
      if (other.prescription_id) setRxError(other.prescription_id)
      const rest = Object.entries(other).filter(([k]) => k !== 'prescription_id').map(([, m]) => m)
      setFormError(rest.length ? rest.join(' ')
        : hasLineErrors(perLine) || other.prescription_id ? 'Check the highlighted fields.' : err.message)
    } finally {
      setBusy(false)
    }
  }

  const editingMedicine = editing ? findMedicine(medicines, editing.medicine_id) : null
  const editingShort = editing && Number(form.values.quantity) > editing.quantity
    ? stockProblem(editingMedicine, form.values.quantity, editing.quantity) : null

  async function save() {
    const errs = validate(form.values, editingMedicine, editing.quantity)
    form.setErrors(errs)
    if (Object.keys(errs).length) return
    const v = form.values
    const common = { dosage: v.dosage.trim(), frequency: v.frequency.trim(), duration: v.duration.trim(), quantity: Number(v.quantity) }
    setBusy(true)
    setFormError(null)
    try {
      await prescriptionItemsApi.update(editing.prescription_item_id, common)
      notify('Prescription item updated.')
      setEditing(null)
      reload()
    } catch (err) {
      if (err.status === 409) reload()
      setFormError(form.applyServerErrors(err))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    setBusy(true)
    setFormError(null)
    try {
      await prescriptionItemsApi.remove(deleting.prescription_item_id)
      setDeleting(null)
      notify('Item removed.')
      reload()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="Prescription items" description="Each medicine on a prescription, with dosage and quantity."
        actions={canWrite && <Button icon={RiAddLine} onClick={openAdd}>Add medicines</Button>} />
      <Panel>
        <Toolbar count={!list.loading && !list.error ? plural(list.total, 'item') : undefined}>
          <SearchInput value={search} onChange={setSearch} placeholder="Medicine, patient or Rx #" className="sm:w-80" />
        </Toolbar>
        <DataTable
          caption="Prescription items" {...list.table} rowKey={(i) => i.prescription_item_id}
          empty={<EmptyState icon={RiListCheck3} title="No prescription items found" />}
          columns={[
            { key: 'medicine', header: 'Medicine', primary: true, render: (i) => (
              <span><span className="block font-medium text-ink-900">{i.medicine_name ?? `#${i.medicine_id}`}</span>
                <span className="block text-xs text-ink-500">{[i.medicine_strength, i.medicine_form].filter(Boolean).join(' · ')}</span></span>
            ) },
            { key: 'rx', header: 'Prescription', render: (i) => (
              <span><span className="block">{i.patient_name ?? '—'}</span>
                <span className="block text-xs text-ink-500">Rx #{i.prescription_id}{i.prescription_date ? ` · ${formatDate(i.prescription_date)}` : ''}</span></span>
            ) },
            { key: 'dosage', header: 'Dosage' },
            { key: 'frequency', header: 'Frequency' },
            { key: 'duration', header: 'Duration', hideBelow: 'xl' },
            { key: 'quantity', header: 'Qty', align: 'right' },
          ]}
          actions={(canWrite || canDelete) ? (i) => (
            <>
              {canWrite && <IconButton icon={RiPencilLine} label={`Edit ${i.medicine_name ?? 'item'}`} onClick={() => openForm(i)} />}
              {canDelete && <IconButton icon={RiDeleteBinLine} tone="danger" label={`Remove ${i.medicine_name ?? 'item'}`} onClick={() => { setFormError(null); setDeleting(i) }} />}
            </>
          ) : undefined}
        />
      </Panel>

      <FormModal open={adding} onClose={() => setAdding(false)} title="Add medicines to a prescription"
        description="All medicines are saved together, or none are."
        onSubmit={saveBulk} busy={busy} error={formError}
        submitLabel={lines.length > 1 ? `Add ${lines.length} medicines` : 'Add medicine'}>
        <Select label="Prescription" required name="prescription_id" value={bulkRx} error={rxError}
          onChange={(e) => { setBulkRx(e.target.value); setRxError(null) }}>
          <option value="">{rxLoad.loading ? 'Loading prescriptions…' : 'Select…'}</option>
          {sortedPrescriptions.map((p) => (
            <option key={p.prescription_id} value={p.prescription_id}>#{p.prescription_id} · {p.patient_name ?? 'Unknown'} · {formatDate(p.prescription_date)}</option>
          ))}
        </Select>
        <MedicineRows lines={lines} onChange={changeLines} errors={lines.map((l) => lineErrors[l.key])}
          medicines={medicines} takenIds={takenOnRx} />
      </FormModal>

      <FormModal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.medicine_name ?? 'item'}`}
        onSubmit={save} busy={busy} error={formError} submitLabel="Save changes">
        <FieldGrid>
          <Input label="Dosage" required maxLength={50} placeholder="e.g. 1 tablet" {...form.bind('dosage')} />
          <Input label="Frequency" required maxLength={100} placeholder="e.g. Twice daily after meals" {...form.bind('frequency')} />
          <Input label="Duration" required maxLength={50} placeholder="e.g. 7 days" {...form.bind('duration')} />
          <Input label="Quantity" required inputMode="numeric" pattern="[0-9]*" autoComplete="off"
            hint={editingMedicine ? `${editingMedicine.stock_quantity} more in stock` : undefined}
            {...form.bind('quantity')} error={form.errors.quantity ?? editingShort ?? undefined} />
        </FieldGrid>
      </FormModal>

      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={confirmDelete}
        title={`Remove ${deleting?.medicine_name ?? 'this item'}?`} message="The medicine will be removed from the prescription and its quantity returned to stock."
        confirmLabel="Remove" danger loading={busy} error={formError} />
    </>
  )
}
