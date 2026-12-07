import { useMemo, useState } from 'react'
import { RiAddLine, RiCapsuleLine, RiDeleteBinLine, RiPencilLine } from 'react-icons/ri'
import { medicalRecordsApi, medicinesApi, prescriptionItemsApi, prescriptionsApi } from '../services/api'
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
import Modal from '../components/ui/Modal'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { Select, Textarea } from '../components/ui/Field'
import { EmptyState } from '../components/ui/States'
import MedicineRows from '../components/prescriptions/MedicineRows'
import { formatDate, plural, truncate } from '../utils/format'
import { hasLineErrors, keepLineErrors, lineServerErrors, linesPayload, validateLines } from '../utils/medicineLines'

const EMPTY = { record_id: '', instructions: '' }

export default function Prescriptions() {
  const { can } = useAuth()
  const { notify } = useToast()
  const canWrite = can('prescriptions:write')
  const canDelete = can('prescriptions:delete')
  const [search, setSearch] = useState('')
  const list = usePagedList(prescriptionsApi.page, { search, filters: { newest_first: true } })

  const [editing, setEditing] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState(null)
  const form = useForm(EMPTY)
  // Optional medicines for a new prescription, saved with it in one request.
  const [lines, setLines] = useState([])
  const [lineErrors, setLineErrors] = useState({}) // by line key

  // Records and medicines (with current stock) for "New prescription": loaded each time it opens.
  const adding = editing === 'new'
  const pickers = useAsync(() => (adding ? Promise.all([
    can('medical_records:read') ? optional(medicalRecordsApi.listAll()) : [],
    can('medicines:read') ? optional(medicinesApi.listAll()) : [],
  ]) : Promise.resolve([[], []])), [adding])
  const [records, medicines] = pickers.data ?? [[], []]
  const sortedRecords = useMemo(() => [...records].sort((a, b) => b.record_date.localeCompare(a.record_date)), [records])

  // The medicines of the prescription being viewed.
  const viewingId = viewing?.prescription_id
  const viewingLoad = useAsync(() => (viewingId ? optional(prescriptionItemsApi.listAll({ prescription_id: viewingId })) : Promise.resolve([])), [viewingId])

  function reload() {
    list.reload()
    if (adding) pickers.reload()
  }

  function openForm(p) {
    setFormError(null)
    form.reset(p === 'new' ? EMPTY : { record_id: String(p.record_id), instructions: p.instructions ?? '' })
    setLines([])
    setLineErrors({})
    setEditing(p)
  }

  function changeLines(next) {
    setLineErrors((errs) => keepLineErrors(errs, lines, next))
    setLines(next)
  }

  async function save() {
    const v = form.values
    const isNew = editing === 'new'
    const errs = isNew ? validateLines(lines, medicines) : []
    setLineErrors(Object.fromEntries(lines.map((l, i) => [l.key, errs[i] ?? {}])))
    if (isNew && !v.record_id) form.setErrors({ record_id: 'Choose a medical record.' })
    if ((isNew && !v.record_id) || hasLineErrors(errs)) return
    setBusy(true)
    setFormError(null)
    try {
      const instructions = v.instructions.trim() || null
      if (isNew) {
        await prescriptionsApi.create({ record_id: Number(v.record_id), instructions, items: linesPayload(lines) })
        notify(lines.length
          ? `Prescription created with ${plural(lines.length, 'medicine')}.`
          : 'Prescription created. Add medicines under Prescription items.')
      } else {
        await prescriptionsApi.update(editing.prescription_id, { instructions })
        notify('Prescription updated.')
      }
      setEditing(null)
      reload()
    } catch (err) {
      // 422 on a medicine line is shown on that line; 404/409 name the medicines involved
      // (e.g. "Not enough stock: …" if stock changed meanwhile). Refresh stock numbers either way.
      if (err.status === 409) reload()
      const { lineErrors: perLine, other } = lineServerErrors(err, lines.length)
      setLineErrors(Object.fromEntries(lines.map((l, i) => [l.key, perLine[i]])))
      if (hasLineErrors(perLine)) {
        form.applyServerErrors({ fieldErrors: other })
        setFormError(other.items ?? 'Check the highlighted medicines.')
      } else {
        setFormError(form.applyServerErrors(err))
      }
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    setBusy(true)
    setFormError(null)
    try {
      await prescriptionsApi.remove(deleting.prescription_id)
      setDeleting(null)
      notify('Prescription deleted.')
      reload()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const viewingItems = viewingLoad.data ?? []

  return (
    <>
      <PageHeader title="Prescriptions" description="Prescriptions issued against medical records."
        actions={canWrite && <Button icon={RiAddLine} onClick={() => openForm('new')}>New prescription</Button>} />
      <Panel>
        <Toolbar count={!list.loading && !list.error ? plural(list.total, 'prescription') : undefined}>
          <SearchInput value={search} onChange={setSearch} placeholder="Patient, instructions or #ID" className="sm:w-80" />
        </Toolbar>
        <DataTable
          caption="Prescriptions" {...list.table} rowKey={(p) => p.prescription_id}
          onRowClick={setViewing}
          empty={<EmptyState icon={RiCapsuleLine} title="No prescriptions found" />}
          columns={[
            { key: 'patient', header: 'Patient', primary: true, render: (p) => (
              <span><span className="block font-medium text-ink-900">{p.patient_name ?? '—'}</span>
                <span className="block text-xs text-ink-500">Rx #{p.prescription_id} · record #{p.record_id}</span></span>
            ) },
            { key: 'date', header: 'Issued', render: (p) => formatDate(p.prescription_date) },
            { key: 'items', header: 'Medicines', render: (p) => p.item_count ?? '—' },
            { key: 'instructions', header: 'Instructions', hideOnMobile: true, hideBelow: 'xl', className: 'max-w-sm text-ink-600', render: (p) => truncate(p.instructions, 80) },
          ]}
          actions={(canWrite || canDelete) ? (p) => (
            <>
              {canWrite && <IconButton icon={RiPencilLine} label={`Edit prescription #${p.prescription_id}`} onClick={() => openForm(p)} />}
              {canDelete && <IconButton icon={RiDeleteBinLine} tone="danger" label={`Delete prescription #${p.prescription_id}`} onClick={() => { setFormError(null); setDeleting(p) }} />}
            </>
          ) : undefined}
        />
      </Panel>

      <FormModal open={!!editing} onClose={() => setEditing(null)} size={editing === 'new' ? 'lg' : 'md'}
        title={editing === 'new' ? 'New prescription' : `Edit prescription #${editing?.prescription_id}`}
        onSubmit={save} busy={busy} error={formError} submitLabel={editing === 'new' ? 'Create' : 'Save changes'}>
        {editing === 'new' && (
          <Select label="Medical record" required {...form.bind('record_id')}>
            <option value="">{pickers.loading ? 'Loading records…' : 'Select a record…'}</option>
            {sortedRecords.map((r) => (
              <option key={r.record_id} value={r.record_id}>
                {formatDate(r.record_date)} · {r.patient_name ?? 'Unknown'} · {truncate(r.diagnosis, 40)}
              </option>
            ))}
          </Select>
        )}
        <Textarea label="Instructions" maxLength={2000} rows={4} {...form.bind('instructions')} />
        {editing === 'new' && (
          <section aria-label="Medicines" className="space-y-3">
            <div>
              <p className="text-[13px] font-medium text-ink-800">Medicines <span className="font-normal text-ink-500">(optional)</span></p>
              <p className="text-xs text-ink-500">Saved together with the prescription. You can also add them later under Prescription items.</p>
            </div>
            <MedicineRows lines={lines} onChange={changeLines} errors={lines.map((l) => lineErrors[l.key])}
              medicines={medicines} min={0} addLabel={lines.length ? 'Add another medicine' : 'Add a medicine'} />
          </section>
        )}
      </FormModal>

      <Modal open={!!viewing} onClose={() => setViewing(null)} title={`Prescription #${viewing?.prescription_id}`}
        description={viewing ? `${viewing.patient_name ?? ''} · issued ${formatDate(viewing.prescription_date)}` : ''}>
        {viewing && (
          <div className="space-y-4">
            {viewing.instructions && <p className="whitespace-pre-wrap text-sm text-ink-800">{viewing.instructions}</p>}
            {viewingLoad.loading ? <p className="text-sm text-ink-500">Loading medicines…</p> : viewingItems.length ? (
              <ul className="divide-y divide-ink-100 rounded-md border border-ink-100">
                {viewingItems.map((i) => (
                  <li key={i.prescription_item_id} className="flex justify-between gap-4 px-3.5 py-2.5 text-sm">
                    <span><span className="font-medium">{i.medicine_name} {i.medicine_strength}</span>
                      <span className="block text-[13px] text-ink-600">{i.dosage} · {i.frequency} · {i.duration}</span></span>
                    <span className="shrink-0 text-ink-500">Qty {i.quantity}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-ink-500">No medicines on this prescription yet.</p>}
          </div>
        )}
      </Modal>

      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={confirmDelete}
        title={`Delete prescription #${deleting?.prescription_id}?`} message="Its medicines are removed with it and their quantities go back into stock."
        confirmLabel="Delete prescription" danger loading={busy} error={formError} />
    </>
  )
}
