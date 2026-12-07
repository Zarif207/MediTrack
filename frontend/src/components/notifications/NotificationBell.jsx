import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { RiNotification3Line } from 'react-icons/ri'
import { badgeLabel, markLocal, useNotifications } from '../../context/useNotifications'
import Spinner from '../ui/Spinner'
import HeaderPopover from '../ui/HeaderPopover'
import NotificationList from './NotificationList'

/** Header bell: total unread badge and a dropdown of the latest 10. */
export default function NotificationBell() {
  const { counts, list, markAllRead } = useNotifications()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState(null)
  const [error, setError] = useState(false)
  const ref = useRef(null)
  const total = counts.total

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
        className="relative inline-flex items-center justify-center rounded-md p-1.5 text-ink-600 hover:bg-ink-100 active:bg-ink-200 touch:h-11 touch:w-11">
        <RiNotification3Line aria-hidden size={20} />
        {total > 0 && (
          <span aria-hidden className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] touch:right-1 touch:top-1 rounded-full bg-pine-600 px-1 text-center text-[10px] font-semibold leading-[1.1rem] text-white tabular-nums">
            {badgeLabel(total)}
          </span>
        )}
      </button>
      <HeaderPopover open={open} onClose={() => setOpen(false)} anchorRef={ref} label="Notifications" data-sheet="notifications"
        className="w-[22rem] max-w-[calc(100vw-2rem)]">
          <div className="flex shrink-0 items-center justify-between border-b border-ink-100 px-3.5 py-2.5 touch:py-1">
            <p className="text-sm font-semibold text-ink-900">Notifications</p>
            <button type="button" onClick={readAll} disabled={!total}
              className="-mr-1 rounded-md px-1 text-[13px] text-pine-700 hover:underline disabled:cursor-default disabled:text-ink-500 disabled:no-underline touch:min-h-11 touch:px-2 touch:text-sm">
              Mark all read
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain sm:max-h-[26rem]">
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
            className="flex shrink-0 items-center justify-center border-t border-ink-100 px-3.5 py-2.5 text-center text-[13px] text-pine-700 hover:bg-ink-50 active:bg-ink-100 touch:min-h-12 touch:text-sm">
            See all notifications
          </Link>
      </HeaderPopover>
    </div>
  )
}
