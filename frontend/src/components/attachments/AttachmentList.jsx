/**
 * Files attached to one appointment, with download (and optionally remove).
 * Downloads go through the API with the Bearer token.
 */
import { useState } from 'react'
import { RiAttachment2, RiDeleteBinLine, RiDownloadLine } from 'react-icons/ri'
import { attachmentsApi } from '../../services/api'
import { useAsync } from '../../hooks/useAsync'
import { IconButton } from '../ui/Button'
import { Alert, LoadingState } from '../ui/States'
import { formatBytes, saveBlob } from '../../utils/files'
import { formatDate } from '../../utils/format'

export function AttachmentRows({ files, onRemove }) {
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)

  async function open(f) {
    setError(null)
    setBusy(f.attachment_id)
    try {
      saveBlob(await attachmentsApi.download(f.attachment_id))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  async function remove(f) {
    setError(null)
    setBusy(f.attachment_id)
    try {
      await attachmentsApi.remove(f.attachment_id)
      onRemove(f)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-2">
      <ul className="divide-y divide-ink-100 rounded-md border border-ink-100">
        {files.map((f) => (
          <li key={f.attachment_id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <RiAttachment2 aria-hidden size={16} className="shrink-0 text-ink-400" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ink-900">{f.original_name}</span>
              <span className="block text-xs text-ink-500">{formatBytes(f.size_bytes)} · {formatDate(f.created_at)}</span>
            </span>
            <IconButton icon={RiDownloadLine} label={`Download ${f.original_name}`} disabled={busy === f.attachment_id}
              onClick={() => open(f)} />
            {onRemove && (
              <IconButton icon={RiDeleteBinLine} tone="danger" label={`Remove ${f.original_name}`}
                disabled={busy === f.attachment_id} onClick={() => remove(f)} />
            )}
          </li>
        ))}
      </ul>
      {error && <Alert>{error}</Alert>}
    </div>
  )
}

/** Loads and lists an appointment's files. `canRemove` adds a remove button. */
export default function AttachmentList({ appointmentId, canRemove = false, emptyText = 'No files attached.' }) {
  const { data, loading, error, setData } = useAsync(() => attachmentsApi.list(appointmentId), [appointmentId])
  if (loading) return <LoadingState label="Loading files" />
  if (error) return <Alert>{error.message}</Alert>
  if (!data?.length) return <p className="text-sm text-ink-500">{emptyText}</p>
  return (
    <AttachmentRows files={data}
      onRemove={canRemove ? (f) => setData((rows) => rows.filter((r) => r.attachment_id !== f.attachment_id)) : undefined} />
  )
}
