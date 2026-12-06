import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { RiNotification3Line } from 'react-icons/ri'
import { markLocal, useNotifications } from '../../context/useNotifications'
import Panel from '../ui/Panel'
import { EmptyState, ErrorState, LoadingState } from '../ui/States'
import NotificationList from './NotificationList'

/** Dashboard panel: the latest five notifications, refreshed when the unread total changes. */
export default function NotificationsPanel({ className = '' }) {
  const { counts, list } = useNotifications()
  const [items, setItems] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    list({ limit: 5 }).then((r) => { if (live) { setItems(r); setError(null) } },
      (e) => { if (live) setError(e) })
    return () => { live = false }
  }, [list, counts.total, attempt])

  return (
    <Panel className={className} title="Notifications"
      actions={<Link to="/notifications" className="link text-[13px]">All notifications</Link>}>
      {error ? <ErrorState error={error} onRetry={() => setAttempt((n) => n + 1)} />
        : items === null ? <LoadingState />
          : items.length === 0 ? <EmptyState compact icon={RiNotification3Line} title="No notifications yet" />
            : <NotificationList items={items} onChange={(id) => setItems((xs) => markLocal(xs, id))} />}
    </Panel>
  )
}
