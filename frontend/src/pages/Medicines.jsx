/**
 * Medicines inventory. Stock moves automatically with prescriptions; admins and
 * pharmacists add medicines, restock and correct stock here. Search and the
 * low-stock filter run on the server.
 */
import { useState } from 'react'
import { RiAddBoxLine, RiAddLine, RiDeleteBinLine, RiHistoryLine, RiMedicineBottleLine, RiPencilLine } from 'react-icons/ri'
import { medicinesApi } from '../services/api'
import { useAsync } from '../hooks/useAsync'
import { useDebounced } from '../hooks/useDebounced'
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
import StockBadge from '../components/medicines/StockBadge'
import StockChangeModal from '../components/medicines/StockChangeModal'
import StockHistoryModal from '../components/medicines/StockHistoryModal'
import { formatCurrency, plural } from '../utils/format'

const FORMS = ['Tablet', 'Capsule', 'Syrup', 'Injection', 'Cream', 'Ointment', 'Drops', 'Inhaler', 'Patch', 'Suppository', 'Other']
const EMPTY = { medicine_name: '', generic_name: '', dosage_form: '', strength: '', manufacturer: '', unit_price: '', stock_quantity: '' }

function validate(v, isNew) {
  const e = {}
  for (const k of ['medicine_name', 'generic_name', 'dosage_form', 'strength', 'manufacturer']) {
    if (!String(v[k]).trim()) e[k] = 'Required.'
  }
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(String(v.unit_price))) e.unit_price = 'Enter a price such as 12.50.'
  if (isNew && (!/^\d+$/.test(String(v.stock_quantity)) || Number(v.stock_quantity) > 1_000_000)) {
    e.stock_quantity = 'Enter a whole number from 0 to 1,000,000.'
  }
  return e
}

export default function Medicines() {
  const { can } = useAuth()
  const { notify } = useToast()
  const canWrite = can('medicines:write')
  const canDelete = can('medicines:delete')
  const [search, setSearch] = useState('')
  const [lowOnly, setLowOnly] = useState(false)
  const q = useDebounced(search.trim(), 300)
  const filtered = Boolean(q) || lowOnly
  // Every medicine, for the summary line (and the table when no filter is set).
  const all = useAsync(() => medicinesApi.listAll(), [])
  // The table when searching or filtering: the server applies q and low_stock.
  const found = useAsync(() => (filtered ? medicinesApi.listAll({ q: q || undefined, low_stock: lowOnly || undefined })
    : Promise.resolve(null)), [q, lowOnly, filtered])
  const { data: rows, loading, error, reload: reloadRows } = filtered ? found : all
  const reload = () => { all.reload(); if (filtered) found.reload() }
  const [restocking, setRestocking] = useState(null)
  const [history, setHistory] = useState(null)
  const [editing, setEditing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState(null)
  const form = useForm(EMPTY)

  const everything = all.data ?? []
  const summary = {
    total: everything.length,
    low: everything.filter((m) => m.is_low_stock && m.stock_quantity > 0).length,
    out: everything.filter((m) => m.stock_quantity === 0).length,
  }

  function openForm(m) {
    setFormError(null)
    form.reset(m === 'new' ? EMPTY : Object.fromEntries(Object.keys(EMPTY).map((k) => [k, String(m[k] ?? '')])))
    setEditing(m)
  }

  async function save() {
    const isNew = editing === 'new'
    const errs = validate(form.values, isNew)
    form.setErrors(errs)
    if (Object.keys(errs).length) return
    // Stock is set only when adding (opening stock); later it changes through Restock/Adjust and prescriptions.
    const { stock_quantity: stock, ...details } = form.values
    const body = isNew ? { ...details, stock_quantity: Number(stock) } : details
    setBusy(true)
    setFormError(null)
    try {
      if (editing === 'new') { await medicinesApi.create(body); notify('Medicine added.') }
      else { await medicinesApi.update(editing.medicine_id, body); notify('Medicine updated.') }
      setEditing(null)
      reload()
    } catch (err) {
      setFormError(form.applyServerErrors(err))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    setBusy(true)
    setFormError(null)
    try {
      await medicinesApi.remove(deleting.medicine_id)
      setDeleting(null)
      notify('Medicine deleted.')
      reload()
    } catch (err) {
      setFormError(err.status === 409 ? 'This medicine appears on a prescription and cannot be deleted.' : err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="Medicines" description="Formulary and stock. Prescriptions take stock automatically; removing or reducing a line returns it."
        actions={canWrite && <Button icon={RiAddLine} onClick={() => openForm('new')}>Add medicine</Button>} />
      {!all.loading && !all.error && (
        <p className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-600" aria-live="polite">
          <span><span className="font-semibold text-ink-900 tabular-nums">{summary.total}</span> {summary.total === 1 ? 'medicine' : 'medicines'}</span>
          <span><span className="font-semibold text-warn-700 tabular-nums">{summary.low}</span> low stock</span>
          <span><span className="font-semibold text-danger-700 tabular-nums">{summary.out}</span> out of stock</span>
        </p>
      )}
      <Panel>
        <Toolbar count={!loading && !error && rows ? plural(rows.length, 'medicine') : undefined}>
          <SearchInput value={search} onChange={setSearch} placeholder="Name, generic name or manufacturer" className="sm:w-80" />
          <label className="flex items-center gap-2 text-[13px] text-ink-700">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="accent-pine-700" />
            Low stock only
          </label>
        </Toolbar>
        <DataTable
          caption="Medicines" loading={loading} error={error} onRetry={reloadRows} rows={rows ?? []} rowKey={(m) => m.medicine_id}
          empty={<EmptyState icon={RiMedicineBottleLine} title="No medicines found" />}
          columns={[
            { key: 'medicine_name', header: 'Medicine', primary: true, render: (m) => (
              <span><span className="block font-medium text-ink-900">{m.medicine_name}</span>
                <span className="block text-xs text-ink-500">{m.generic_name}</span></span>
            ) },
            { key: 'form', header: 'Form', render: (m) => `${m.dosage_form} · ${m.strength}` },
            { key: 'manufacturer', header: 'Manufacturer', hideOnMobile: true },
            { key: 'unit_price', header: 'Unit price', align: 'right', render: (m) => formatCurrency(m.unit_price) },
            { key: 'stock', header: 'Stock', align: 'right', render: (m) => <StockBadge medicine={m} /> },
          ]}
          actions={(m) => (
            <>
              {canWrite && <IconButton icon={RiAddBoxLine} label={`Restock ${m.medicine_name}`} onClick={() => setRestocking(m)} />}
              <IconButton icon={RiHistoryLine} label={`Stock history of ${m.medicine_name}`} onClick={() => setHistory(m)} />
              {canWrite && <IconButton icon={RiPencilLine} label={`Edit ${m.medicine_name}`} onClick={() => openForm(m)} />}
              {canDelete && <IconButton icon={RiDeleteBinLine} tone="danger" label={`Delete ${m.medicine_name}`} onClick={() => { setFormError(null); setDeleting(m) }} />}
            </>
          )}
        />
      </Panel>

      <FormModal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add medicine' : `Edit ${editing?.medicine_name}`}
        onSubmit={save} busy={busy} error={formError} submitLabel={editing === 'new' ? 'Add medicine' : 'Save changes'}>
        <FieldGrid>
          <Input label="Brand name" required maxLength={150} {...form.bind('medicine_name')} />
          <Input label="Generic name" required maxLength={150} {...form.bind('generic_name')} />
          <Select label="Dosage form" required {...form.bind('dosage_form')}>
            <option value="">Select…</option>
            {FORMS.map((f) => <option key={f}>{f}</option>)}
            {form.values.dosage_form && !FORMS.includes(form.values.dosage_form) && <option>{form.values.dosage_form}</option>}
          </Select>
          <Input label="Strength" required maxLength={50} placeholder="e.g. 500 mg" {...form.bind('strength')} />
          <Input label="Manufacturer" required maxLength={150} {...form.bind('manufacturer')} />
          <Input label="Unit price" required inputMode="decimal" {...form.bind('unit_price')} />
          {editing === 'new' && (
            <Input label="Units in stock" required inputMode="numeric" hint="Opening stock. Later changes use Restock." {...form.bind('stock_quantity')} />
          )}
        </FieldGrid>
      </FormModal>

      {restocking && (
        <StockChangeModal medicine={restocking} onClose={() => setRestocking(null)}
          onSaved={(m) => { setRestocking(null); notify(`${m.medicine_name}: ${m.stock_quantity} in stock.`); reload() }} />
      )}
      <StockHistoryModal medicine={history} onClose={() => setHistory(null)} />

      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={confirmDelete}
        title={`Delete ${deleting?.medicine_name}?`} message="Medicines that appear on a prescription cannot be deleted."
        confirmLabel="Delete medicine" danger loading={busy} error={formError} />
    </>
  )
}
