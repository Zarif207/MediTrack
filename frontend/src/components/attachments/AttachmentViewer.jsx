/**
 * Full-screen viewer for an appointment's files. Images are shown full size;
 * PDFs inline in an iframe, with "Open in new tab" / Download as a fallback.
 * Files are fetched with the Bearer token (inline=1) and shown from a blob URL
 * that is revoked when the file changes or the viewer closes.
 *
 * Accessible like ui/Modal: labelled dialog, focus trapped, Escape and
 * backdrop close, focus returns to the opener. Left/right arrows move between
 * the files of the same appointment.
 */
import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine, RiDownloadLine, RiExternalLinkLine, RiFilePdf2Line,
} from 'react-icons/ri'
import Spinner from '../ui/Spinner'
import { formatBytes, saveBlob } from '../../utils/files'
import { isImage, useAttachmentBlob } from './useAttachmentBlob'

const FOCUSABLE = 'a[href],button:not([disabled]),iframe,[tabindex]:not([tabindex="-1"])'
// Chrome, Edge, Firefox and Safari report this; older/mobile browsers may not show PDFs inline.
const canShowPdfInline = () => typeof navigator === 'undefined' || navigator.pdfViewerEnabled !== false

const headerButton = 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] text-white/90 hover:bg-white/10 hover:text-white disabled:opacity-40'

function ViewerBody({ files, index, onIndexChange, onClose }) {
  const file = files[index]
  const titleId = useId()
  const panelRef = useRef(null)
  const { url, blob, error } = useAttachmentBlob(file.attachment_id, { inline: true })
  const many = files.length > 1
  const go = (step) => onIndexChange((index + step + files.length) % files.length)

  useEffect(() => {
    const opener = document.activeElement
    panelRef.current?.querySelector('[data-autofocus]')?.focus()
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [])

  function onKeyDown(e) {
    // The viewer can open from inside another dialog: keep its keys to itself.
    e.stopPropagation()
    if (e.key === 'Escape') { onClose(); return }
    if (many && e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return }
    if (many && e.key === 'ArrowRight') { e.preventDefault(); go(1); return }
    if (e.key !== 'Tab') return
    const nodes = [...panelRef.current.querySelectorAll(FOCUSABLE)]
    if (!nodes.length) return
    const first = nodes[0]
    const last = nodes[nodes.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  const save = () => blob && saveBlob({ blob, filename: file.original_name })

  let content
  if (error) {
    content = <p className="text-sm text-white/80">This file could not be loaded. {error.message}</p>
  } else if (!url) {
    content = <Spinner size="lg" className="text-white" />
  } else if (isImage(file)) {
    content = <img src={url} alt={file.original_name} className="max-h-[85vh] max-w-full rounded object-contain" />
  } else if (canShowPdfInline()) {
    content = <iframe src={url} title={file.original_name} className="h-[85vh] w-full max-w-5xl rounded bg-white" />
  } else {
    content = (
      <div className="flex flex-col items-center gap-4 rounded-lg bg-white/5 px-8 py-10 text-center text-white/90">
        <RiFilePdf2Line aria-hidden size={48} className="text-red-400" />
        <p className="max-w-xs text-sm">This browser can&apos;t show PDFs here. Open it in a new tab or download it.</p>
        <div className="flex gap-2">
          <a href={url} target="_blank" rel="noopener noreferrer" className={headerButton}>
            <RiExternalLinkLine aria-hidden size={16} />Open in new tab
          </a>
          <button type="button" onClick={save} className={headerButton}><RiDownloadLine aria-hidden size={16} />Download</button>
        </div>
      </div>
    )
  }

  return (
    <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}
      className="fixed inset-0 z-[60] flex flex-col">
      <div className="absolute inset-0 bg-ink-900/90" onClick={onClose} aria-hidden />
      <header className="relative flex items-center gap-3 px-4 py-2.5 text-white">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="truncate text-sm font-medium">{file.original_name}</h2>
          <p className="text-xs text-white/60">
            {formatBytes(file.size_bytes)}{many ? ` · ${index + 1} of ${files.length}` : ''}
          </p>
        </div>
        {!isImage(file) && url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className={headerButton}>
            <RiExternalLinkLine aria-hidden size={16} /><span className="hidden sm:inline">Open in new tab</span>
          </a>
        )}
        <button type="button" onClick={save} disabled={!blob} className={headerButton}>
          <RiDownloadLine aria-hidden size={16} /><span className="hidden sm:inline">Download</span>
        </button>
        <button type="button" data-autofocus onClick={onClose} aria-label="Close viewer" className={headerButton}>
          <RiCloseLine aria-hidden size={20} />
        </button>
      </header>
      <div className="relative flex flex-1 items-center justify-center px-4 pb-4 sm:px-16" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
        {content}
        {many && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label="Previous file"
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
              <RiArrowLeftSLine aria-hidden size={24} />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Next file"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
              <RiArrowRightSLine aria-hidden size={24} />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/** `index` is the open file, or null when closed. */
export default function AttachmentViewer({ files, index, onIndexChange, onClose }) {
  if (index == null || !files[index]) return null
  return createPortal(
    <ViewerBody files={files} index={index} onIndexChange={onIndexChange} onClose={onClose} />,
    document.body,
  )
}
