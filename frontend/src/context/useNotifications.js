/**
 * useNotifications — hook to consume the NotificationsContext.
 * Kept in a separate file so Vite fast-refresh works correctly.
 */
import { createContext, useContext } from 'react'

export const NotificationsContext = createContext(null)

const EMPTY = { total: 0, sections: {} }

export function useNotifications() {
  const ctx = useContext(NotificationsContext)
  if (!ctx) throw new Error('useNotifications must be used inside <NotificationsProvider>')
  return ctx
}

/** Unread count for a nav entry's `to`; 0 when outside the provider's data. */
export function sectionCount(counts, to) {
  return (counts ?? EMPTY).sections[to] ?? 0
}

/** "99+" above 99, otherwise the number. */
export function badgeLabel(n) {
  return n > 99 ? '99+' : String(n)
}

/** Marks one item read in a local copy of the list. */
export function markLocal(items, id) {
  const now = new Date().toISOString()
  return items.map((n) => (n.notification_id === id && !n.read_at ? { ...n, read_at: now } : n))
}
