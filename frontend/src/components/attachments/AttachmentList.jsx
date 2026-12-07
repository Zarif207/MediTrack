/**
 * Files attached to one appointment, as a grid of thumbnail cards.
 * Images show a preview (fetched lazily with the Bearer token); PDFs show a
 * PDF card and are not fetched until opened. Clicking a card opens the viewer.
 */
import { useState } from 'react'
import { RiDeleteBinLine, RiDownloadLine, RiFilePdf2Line, RiImageLine } from 'react-icons/ri'
import { attachmentsApi } from '../../services/api'
import { useAsync } from '../../hooks/useAsync'
import { Alert, LoadingState } from '../ui/States'
import { formatBytes, saveBlob } from '../../utils/files'
import { formatDate } from '../../utils/format'
import AttachmentViewer from './AttachmentViewer'
import { isImage, isPdf, useAttachmentBlob, useInView } from './useAttachmentBlob'

function Thumbnail({ file }) {
  const image = isImage(file)
  const [ref, inView] = useInView()
  const { url, error } = useAttachmentBlob(file.attachment_id, { enabled: image && inView })

  if (isPdf(file)) {
    return (
      <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-red-50 text-red-600">
        <RiFilePdf2Line aria-hidden size={40} />
        <span className="text-[11px] font-semibold tracking-wide">PDF</span>
      </span>
    )
  }
  return (
    <span ref={ref} className="block h-full w-full">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" />
        : error ? (
          <span className="flex h-full w-full items-center justify-center bg-ink-50 text-ink-400">
            <RiImageLine aria-hidden size={32} />
          </span>
        ) : <span aria-hidden className="block h-full w-full animate-pulse bg-ink-100" />}
    </span>
  )
}

const cardButton = 'inline-flex items-center justify-center rounded-md bg-surface/95 p-1.5 text-ink-700 shadow-sm ring-1 ring-ink-200 hover:bg-surface hover:text-ink-900 active:bg-ink-100 disabled:opacity-50 touch:h-11 touch:w-11'

export function AttachmentRows({ files, onRemove }) {
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [viewing, setViewing] = useState(null) // index into files

  async function save(f) {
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
      <ul className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-[repeat(auto-fill,minmax(130px,1fr))]">
        {files.map((f, i) => (
          <li key={f.attachment_id} className="group relative min-w-0">
            <button type="button" onClick={() => setViewing(i)} aria-label={`Open ${f.original_name}`}
              className="block aspect-square w-full overflow-hidden rounded-lg border border-ink-200 bg-surface transition hover:ring-2 hover:ring-pine-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-500">
              <Thumbnail file={f} />
            </button>
            <div className="absolute right-1.5 top-1.5 flex gap-1">
              <button type="button" className={cardButton} aria-label={`Download ${f.original_name}`}
                title="Download" disabled={busy === f.attachment_id} onClick={() => save(f)}>
                <RiDownloadLine aria-hidden size={16} />
              </button>
              {onRemove && (
                <button type="button" className={`${cardButton} hover:text-danger-700`} aria-label={`Remove ${f.original_name}`}
                  title="Remove" disabled={busy === f.attachment_id} onClick={() => remove(f)}>
                  <RiDeleteBinLine aria-hidden size={16} />
                </button>
              )}
            </div>
            <p className="mt-1.5 line-clamp-2 break-all text-[13px] text-ink-900" title={f.original_name}>{f.original_name}</p>
            <p className="text-xs text-ink-500">{formatBytes(f.size_bytes)} · {formatDate(f.created_at)}</p>
          </li>
        ))}
      </ul>
      {error && <Alert>{error}</Alert>}
      <AttachmentViewer files={files} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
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
