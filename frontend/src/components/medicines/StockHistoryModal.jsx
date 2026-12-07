/** A medicine's stock movements, newest first. */
import { medicinesApi } from '../../services/api'
import { useAsync } from '../../hooks/useAsync'
import Modal from '../ui/Modal'
import { Badge } from '../ui/StatusBadge'
import { EmptyState, ErrorState, LoadingState } from '../ui/States'
import { formatDateTime } from '../../utils/format'

const REASONS = {
  initial: ['neutral', 'Opening stock'],
  restock: ['good', 'Restock'],
  adjustment: ['warn', 'Adjustment'],
  prescribed: ['info', 'Prescribed'],
  prescription_edit: ['info', 'Prescription edited'],
  returned: ['good', 'Returned'],
}

function History({ medicine }) {
  const { data, loading, error, reload } = useAsync(() => medicinesApi.movements(medicine.medicine_id, { limit: 100 }), [medicine.medicine_id])
  if (loading) return <LoadingState label="Loading history" />
  if (error) return <ErrorState error={error} onRetry={reload} />
  if (!data.length) return <EmptyState compact title="No stock changes recorded yet" description="History starts with the next change." />
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Stock history of {medicine.medicine_name}</caption>
        <thead>
          <tr className="border-b border-ink-100 text-xs text-ink-500">
            <th scope="col" className="px-5 py-2 font-medium">Date</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Change</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Balance</th>
            <th scope="col" className="px-3 py-2 font-medium">Reason</th>
            <th scope="col" className="px-5 py-2 font-medium">By / note</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {data.map((m) => {
            const [tone, label] = REASONS[m.reason] ?? ['neutral', m.reason]
            return (
              <tr key={m.movement_id} className="align-top">
                <td className="whitespace-nowrap px-5 py-2.5 text-ink-700">{formatDateTime(m.created_at)}</td>
                <td className={`px-3 py-2.5 text-right font-medium tabular-nums ${m.delta > 0 ? 'text-pine-700' : 'text-danger-700'}`}>
                  {m.delta > 0 ? `+${m.delta}` : m.delta}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{m.balance_after}</td>
                <td className="px-3 py-2.5"><Badge tone={tone}>{label}</Badge></td>
                <td className="px-5 py-2.5">
                  <span className="block text-ink-800">{m.actor_name ?? (m.actor_uid ? `${m.actor_uid.slice(0, 8)}…` : 'System')}</span>
                  {m.note && <span className="block text-xs text-ink-500">{m.note}</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export default function StockHistoryModal({ medicine, onClose }) {
  return (
    <Modal open={!!medicine} onClose={onClose} size="lg"
      title={medicine ? `Stock history: ${medicine.medicine_name}` : ''}
      description={medicine ? `${medicine.strength} · ${medicine.stock_quantity} in stock` : ''}>
      {medicine && <History medicine={medicine} />}
    </Modal>
  )
}
