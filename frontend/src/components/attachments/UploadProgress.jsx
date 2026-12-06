/**
 * Uploads chosen files to a just-booked appointment, one request per file.
 * A failed upload does not affect the booking; it can be retried.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { RiAttachment2, RiCheckLine, RiErrorWarningLine } from 'react-icons/ri'
import { attachmentsApi } from '../../services/api'
import Button from '../ui/Button'

export default function UploadProgress({ appointmentId, files }) {
  const [items, setItems] = useState(() => files.map((f) => ({ ...f, status: 'waiting', progress: 0, error: null })))
  const started = useRef(false)

  const patch = (key, change) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)))

  const send = useCallback(async (item) => {
    patch(item.key, { status: 'uploading', progress: 0, error: null })
    try {
      await attachmentsApi.upload(appointmentId, item.file, (p) => patch(item.key, { progress: p }))
      patch(item.key, { status: 'done', progress: 1 })
    } catch (err) {
      patch(item.key, { status: 'error', error: err.message })
    }
  }, [appointmentId])

  useEffect(() => {
    if (started.current) return
    started.current = true
    ;(async () => { for (const item of files) await send(item) })()
  }, [files, send])

  return (
    <ul className="divide-y divide-ink-100 rounded-md border border-ink-100" aria-label="File uploads">
      {items.map((i) => (
        <li key={i.key} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
          {i.status === 'done' ? <RiCheckLine aria-hidden size={16} className="text-pine-600" />
            : i.status === 'error' ? <RiErrorWarningLine aria-hidden size={16} className="text-danger-600" />
              : <RiAttachment2 aria-hidden size={16} className="text-ink-400" />}
          <span className="min-w-0 flex-1 truncate">{i.file.name}</span>
          {i.status === 'uploading' && (
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-ink-100" role="progressbar"
              aria-label={`Uploading ${i.file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(i.progress * 100)}>
              <span className="block h-full bg-pine-600 transition-[width]" style={{ width: `${Math.round(i.progress * 100)}%` }} />
            </span>
          )}
          {i.status === 'waiting' && <span className="text-xs text-ink-500">Waiting</span>}
          {i.status === 'done' && <span className="text-xs text-pine-700">Uploaded</span>}
          {i.status === 'error' && (
            <>
              <span className="basis-full text-xs text-danger-700 sm:order-last">{i.error}</span>
              <Button size="sm" variant="secondary" onClick={() => send(i)}>Retry</Button>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
