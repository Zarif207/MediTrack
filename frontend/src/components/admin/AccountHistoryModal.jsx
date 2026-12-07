/** An account's block / unblock / remove / restore history, newest first. */
import { authApi } from '../../services/api'
import { useAsync } from '../../hooks/useAsync'
import Modal from '../ui/Modal'
import { Badge } from '../ui/StatusBadge'
import { EmptyState, ErrorState, LoadingState } from '../ui/States'
import { formatDateTime } from '../../utils/format'

const ACTIONS = {
  suspend: ['warn', 'Blocked'],
  unsuspend: ['good', 'Unblocked'],
  remove: ['bad', 'Removed'],
  restore: ['good', 'Restored'],
}

function History({ user }) {
  const { data, loading, error, reload } = useAsync(() => authApi.userEvents(user.firebase_uid), [user.firebase_uid])
  if (loading) return <LoadingState label="Loading history" />
  if (error) return <ErrorState error={error} onRetry={reload} />
  if (!data.length) return <EmptyState compact title="No changes recorded" description="This account has never been blocked or removed." />
  return (
    <ol className="-mx-5 divide-y divide-ink-100 border-y border-ink-100">
      {data.map((e) => {
        const [tone, label] = ACTIONS[e.action] ?? ['neutral', e.action]
        return (
          <li key={e.event_id} className="px-5 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Badge tone={tone}>{label}</Badge>
              <span className="text-[13px] text-ink-700">{formatDateTime(e.created_at)}</span>
              <span className="text-[13px] text-ink-500">by {e.actor_name ?? (e.actor_uid ? `${e.actor_uid.slice(0, 8)}…` : 'System')}</span>
            </div>
            {e.reason && <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-ink-800">{e.reason}</p>}
          </li>
        )
      })}
    </ol>
  )
}

export default function AccountHistoryModal({ user, label, onClose }) {
  return (
    <Modal open={!!user} onClose={onClose} size="md" title="Account history" description={user ? label : ''}>
      {user && <History user={user} />}
    </Modal>
  )
}
