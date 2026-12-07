import { useNavigate } from 'react-router'
import { useNotifications } from '../../context/useNotifications'
import { formatDateTime } from '../../utils/format'

/** Only in-app paths are followed; anything else stays on the current page. */
const safeLink = (link) => (typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : null)

/**
 * Notification rows. Clicking one marks it read and opens its link.
 * `onChange(id)` lets the owner update its copy of the list; `onOpen` runs
 * before navigating (e.g. to close a dropdown).
 */
export default function NotificationList({ items, onChange, onOpen, compact = false }) {
  const { markRead } = useNotifications()
  const navigate = useNavigate()

  async function open(n) {
    onOpen?.()
    if (!n.read_at) {
      onChange?.(n.notification_id)
      markRead(n.notification_id).catch(() => {})
    }
    const to = safeLink(n.link)
    if (to) navigate(to)
  }

  return (
    <ul className="divide-y divide-ink-100">
      {items.map((n) => (
        <li key={n.notification_id}>
          <button type="button" onClick={() => open(n)}
            className={`flex w-full gap-3 text-left hover:bg-ink-50 ${compact ? 'px-3.5 py-2.5' : 'px-4 py-3 sm:px-5'}`}>
            <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? 'bg-transparent' : 'bg-pine-500'}`} />
            <span className="min-w-0 flex-1">
              <span className={`block text-sm ${n.read_at ? 'text-ink-700' : 'font-medium text-ink-900'}`}>
                {n.title}{!n.read_at && <span className="sr-only"> (unread)</span>}
              </span>
              <span className={`block text-[13px] text-ink-600 ${compact ? 'line-clamp-2' : ''}`}>{n.body}</span>
              <span className="mt-0.5 block text-xs text-ink-500">{formatDateTime(n.created_at)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

