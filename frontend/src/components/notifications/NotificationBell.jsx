import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { RiNotification3Line } from 'react-icons/ri'
import { badgeLabel, markLocal, useNotifications } from '../../context/useNotifications'
import Spinner from '../ui/Spinner'
import NotificationList from './NotificationList'

/** Header bell: total unread badge and a dropdown of the latest 10. */
export default function NotificationBell() {
  const { counts, list, markAllRead } = useNotifications()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState(null)
  const [error, setError] = useState(false)
  const ref = useRef(null)
  const total = counts.total

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // Reload the list whenever the dropdown opens or the unread total changes while open.
  useEffect(() => {
    if (!open) return undefined
    let live = true
    setError(false)
    list({ limit: 10 }).then((r) => { if (live) setItems(r) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [open, total, list])

  async function readAll() {
    setItems((xs) => xs && xs.map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })))
    await markAllRead().catch(() => {})
  }

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="true" aria-expanded={open}
        aria-label={total ? `Notifications, ${total} unread` : 'Notifications'}
        className="relative rounded-md p-1.5 text-ink-600 hover:bg-ink-100">
        <RiNotification3Line aria-hidden size={20} />
        {total > 0 && (
          <span aria-hidden className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-pine-600 px-1 text-center text-[10px] font-semibold leading-[1.1rem] text-white tabular-nums">
            {badgeLabel(total)}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1.5 w-[22rem] max-w-[calc(100vw-2rem)] rounded-lg border border-ink-100 bg-surface shadow-float">
          <div className="flex items-center justify-between border-b border-ink-100 px-3.5 py-2.5">
            <p className="text-sm font-semibold text-ink-900">Notifications</p>
            <button type="button" onClick={readAll} disabled={!total}
              className="text-[13px] text-pine-700 hover:underline disabled:cursor-default disabled:text-ink-300 disabled:no-underline">
              Mark all read
            </button>
          </div>
          <div className="max-h-[26rem] overflow-y-auto">
            {error ? (
              <p className="px-3.5 py-6 text-center text-sm text-ink-500">Notifications could not be loaded.</p>
            ) : items === null ? (
              <div className="flex justify-center py-6"><Spinner /></div>
            ) : items.length === 0 ? (
              <p className="px-3.5 py-6 text-center text-sm text-ink-500">You have no notifications.</p>
            ) : (
              <NotificationList compact items={items} onOpen={() => setOpen(false)}
                onChange={(id) => setItems((xs) => markLocal(xs, id))} />
            )}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)}
            className="block border-t border-ink-100 px-3.5 py-2.5 text-center text-[13px] text-pine-700 hover:bg-ink-50">
            See all notifications
          </Link>
        </div>
      )}
    </div>
  )
}
