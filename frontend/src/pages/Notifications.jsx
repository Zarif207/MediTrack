import { useCallback, useEffect, useState } from 'react'
import { RiCheckDoubleLine, RiNotification3Line } from 'react-icons/ri'
import { markLocal, useNotifications } from '../context/useNotifications'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import Button from '../components/ui/Button'
import { EmptyState, ErrorState, LoadingState } from '../components/ui/States'
import NotificationList from '../components/notifications/NotificationList'

const PAGE = 20

export default function Notifications() {
  const { counts, list, markAllRead } = useNotifications()
  const [items, setItems] = useState(null)
  const [error, setError] = useState(null)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (before) => {
    setBusy(true)
    try {
      const page = await list({ limit: PAGE, ...(before ? { before } : {}) })
      setItems((xs) => (before ? [...(xs ?? []), ...page] : page))
      setMore(page.length === PAGE)
      setError(null)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }, [list])

  useEffect(() => { load() }, [load])

  async function readAll() {
    setItems((xs) => xs && xs.map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })))
    await markAllRead().catch(() => {})
  }

  return (
    <>
      <PageHeader title="Notifications" description="Updates about appointments, records, prescriptions, bills and your account."
        actions={<Button variant="secondary" icon={RiCheckDoubleLine} onClick={readAll} disabled={!counts.total}>Mark all read</Button>} />
      <Panel>
        {error && !items ? <ErrorState error={error} onRetry={() => load()} />
          : items === null ? <LoadingState />
            : items.length === 0 ? <EmptyState icon={RiNotification3Line} title="You have no notifications" />
              : (
                <>
                  <NotificationList items={items} onChange={(id) => setItems((xs) => markLocal(xs, id))} />
                  {more && (
                    <div className="border-t border-ink-100 px-4 py-3 text-center">
                      <Button variant="secondary" size="sm" loading={busy}
                        onClick={() => load(items[items.length - 1].notification_id)}>Load older</Button>
                    </div>
                  )}
                </>
              )}
      </Panel>
    </>
  )
}
