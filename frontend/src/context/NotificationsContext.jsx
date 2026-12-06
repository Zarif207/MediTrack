/**
 * NotificationsContext — the signed-in account's unread notification counts.
 *
 * Polls GET /notifications/unread-counts every 30 s while the tab is visible,
 * and again when the window regains focus or becomes visible. Mounted inside
 * the signed-in app layout, so polling stops when the user signs out.
 *
 * Visiting a page whose path is a notification section marks that section's
 * notifications read.
 *
 * Context value:
 *   counts            { total, sections: { '/bills': 2, ... } }
 *   refresh()         reload the counts now
 *   list(params)      GET /notifications (newest first)
 *   markRead(id)      mark one notification read
 *   markAllRead()     mark every notification read
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { notificationsApi } from '../services/api'
import { useAuth } from './useAuth'
import { NotificationsContext } from './useNotifications'

const POLL_MS = 30_000
const EMPTY = { total: 0, sections: {} }

/** The section a path belongs to: itself, or the closest section it sits under. */
function sectionOf(pathname, sections) {
  return Object.keys(sections).find((s) => pathname === s || pathname.startsWith(`${s}/`)) ?? null
}

export function NotificationsProvider({ children }) {
  const { status, profile } = useAuth()
  const signedIn = status === 'ready' && !!profile
  const [counts, setCounts] = useState(EMPTY)
  const { pathname } = useLocation()
  // Ignore responses that arrive after sign-out or after a newer request.
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    if (!signedIn) return
    const mine = ++seq.current
    try {
      const next = await notificationsApi.counts()
      if (mine === seq.current) setCounts(next)
    } catch {
      // Counts are a convenience: keep the last known values on a failed poll.
    }
  }, [signedIn])

  useEffect(() => {
    if (!signedIn) {
      seq.current += 1
      setCounts(EMPTY)
      return undefined
    }
    refresh()
    const tick = () => { if (!document.hidden) refresh() }
    const timer = setInterval(tick, POLL_MS)
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [signedIn, refresh])

  // Opening a section's page clears its badge.
  const current = sectionOf(pathname, counts.sections)
  const currentUnread = current ? counts.sections[current] : 0
  useEffect(() => {
    if (!signedIn || !current || !currentUnread) return
    notificationsApi.readAll(current).then(refresh, () => {})
  }, [signedIn, current, currentUnread, refresh])

  const markRead = useCallback(async (id) => {
    await notificationsApi.read(id)
    refresh()
  }, [refresh])

  const markAllRead = useCallback(async () => {
    await notificationsApi.readAll()
    refresh()
  }, [refresh])

  const value = useMemo(() => ({
    counts,
    refresh,
    list: notificationsApi.list,
    markRead,
    markAllRead,
  }), [counts, refresh, markRead, markAllRead])

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
}
