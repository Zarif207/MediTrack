/**
 * Full-screen viewer for an appointment's files. Files are fetched with the
 * Bearer token (inline=1) and shown from a blob URL that is revoked when the
 * file changes or the viewer closes.
 *
 * Images: pinch or double-tap (double-click) to zoom, drag to pan while
 * zoomed. PDFs: inline in an iframe on desktops; on touch screens (where iOS
 * and many Android browsers render PDF iframes badly or not at all) an
 * Open / Download card instead.
 *
 * Swipe left / right, the arrow keys or the side buttons move between the
 * files of the same appointment. Accessible like ui/Modal: labelled dialog,
 * focus trapped, Escape and backdrop close, focus returns to the opener.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine, RiDownloadLine, RiExternalLinkLine, RiFilePdf2Line,
} from 'react-icons/ri'
import Spinner from '../ui/Spinner'
import { formatBytes, saveBlob } from '../../utils/files'
import { isImage, useAttachmentBlob } from './useAttachmentBlob'
import { trapTab, useMediaQuery, useScrollLock } from '../../hooks/useOverlay'

const MAX_ZOOM = 4
const DOUBLE_TAP_ZOOM = 2.5
// Chrome, Edge, Firefox and Safari on desktops report this.
const canShowPdfInline = () => typeof navigator === 'undefined' || navigator.pdfViewerEnabled !== false

const headerButton = 'inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 rounded-md px-2.5 text-[13px] text-white/90 hover:bg-white/10 hover:text-white active:bg-white/20 disabled:opacity-40 touch:min-h-11 touch:min-w-11'
const sideButton = 'absolute top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:bg-white/25 sm:inline-flex touch:inline-flex'

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/**
 * Pointer gestures on the stage. Returns handlers plus the current transform.
 * One finger at zoom 1 swipes between files; one finger while zoomed pans;
 * two fingers pinch; two quick taps toggle zoom around the tap.
 */
function useGestures({ zoomable, onSwipe }) {
  const [view, setView] = useState({ scale: 1, x: 0, y: 0, dx: 0, animate: true })
  const pointers = useRef(new Map())
  const start = useRef(null)
  const lastTap = useRef({ t: 0, x: 0, y: 0 })
  const gestured = useRef(false) // a swipe, pan or pinch happened: the next click is not a tap
  const viewRef = useRef(view)
  useEffect(() => { viewRef.current = view })

  const reset = () => setView({ scale: 1, x: 0, y: 0, dx: 0, animate: true })

  function onPointerDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    // Buttons and links on the stage keep their own clicks.
    if (e.target.closest('button,a')) return
    gestured.current = false
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointers.current.values()]
    const v = viewRef.current
    if (pts.length === 2 && zoomable) {
      start.current = { mode: 'pinch', dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), scale: v.scale, x: v.x, y: v.y }
    } else if (pts.length === 1) {
      start.current = { mode: v.scale > 1 ? 'pan' : 'swipe', px: e.clientX, py: e.clientY, x: v.x, y: v.y, moved: false }
    }
  }

  function onPointerMove(e) {
    if (!pointers.current.has(e.pointerId) || !start.current) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const s = start.current
    const pts = [...pointers.current.values()]
    if (s.mode === 'pinch' && pts.length === 2) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      const scale = clamp(s.scale * (dist / s.dist), 1, MAX_ZOOM)
      gestured.current = true
      setView((v) => ({ ...v, scale, animate: false }))
    } else if (s.mode === 'pan') {
      const v = viewRef.current
      const limX = (window.innerWidth * (v.scale - 1)) / 2
      const limY = (window.innerHeight * (v.scale - 1)) / 2
      setView((cur) => ({ ...cur, x: clamp(s.x + e.clientX - s.px, -limX, limX), y: clamp(s.y + e.clientY - s.py, -limY, limY), animate: false }))
      s.moved = true
      gestured.current = true
    } else if (s.mode === 'swipe') {
      const dx = e.clientX - s.px
      if (Math.abs(dx) > 6) { s.moved = true; gestured.current = true }
      setView((v) => ({ ...v, dx, animate: false }))
    }
  }

  function onPointerUp(e) {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.delete(e.pointerId)
    const s = start.current
    if (pointers.current.size > 0) {
      // Pinch ended with one finger still down: continue as a pan.
      const [p] = pointers.current.values()
      const v = viewRef.current
      start.current = { mode: v.scale > 1 ? 'pan' : 'swipe', px: p.x, py: p.y, x: v.x, y: v.y, moved: true }
      return
    }
    start.current = null
    if (!s) return
    if (s.mode === 'pinch') {
      if (viewRef.current.scale < 1.05) reset()
      return
    }
    if (s.mode === 'swipe') {
      const dx = e.clientX - s.px
      const dy = e.clientY - s.py
      setView((v) => ({ ...v, dx: 0, animate: true }))
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.2) { onSwipe(dx < 0 ? 1 : -1); return }
    }
    if (s.moved || !zoomable) return
    // A tap: two within 300 ms and 30 px toggle the zoom around the tap.
    const now = Date.now()
    const t = lastTap.current
    if (now - t.t < 300 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 30) {
      lastTap.current = { t: 0, x: 0, y: 0 }
      if (viewRef.current.scale > 1) reset()
      else {
        const cx = window.innerWidth / 2
        const cy = window.innerHeight / 2
        setView({ scale: DOUBLE_TAP_ZOOM, x: (cx - e.clientX) * (DOUBLE_TAP_ZOOM - 1), y: (cy - e.clientY) * (DOUBLE_TAP_ZOOM - 1), dx: 0, animate: true })
      }
    } else {
      lastTap.current = { t: now, x: e.clientX, y: e.clientY }
    }
  }

  return {
    view,
    reset,
    /** True when the click that follows was the end of a gesture, not a tap. */
    wasGesture: () => gestured.current,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  }
}

function ViewerBody({ files, index, onIndexChange, onClose }) {
  const file = files[index]
  const titleId = useId()
  const panelRef = useRef(null)
  const { url, blob, error } = useAttachmentBlob(file.attachment_id, { inline: true })
  const many = files.length > 1
  const image = isImage(file)
  const touch = useMediaQuery('(pointer: coarse)')
  const pdfInline = !image && !touch && canShowPdfInline()
  const go = (step) => onIndexChange((index + step + files.length) % files.length)
  const { view, reset, handlers, wasGesture } = useGestures({ zoomable: image && !!url, onSwipe: (step) => { if (many) go(step) } })

  useScrollLock()
  // A new file starts unzoomed.
  useEffect(() => { reset() }, [file.attachment_id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const opener = document.activeElement
    panelRef.current?.querySelector('[data-autofocus]')?.focus({ preventScroll: true })
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }) }
  }, [])

  function onKeyDown(e) {
    // The viewer can open from inside another dialog: keep its keys to itself.
    e.stopPropagation()
    if (e.key === 'Escape') { onClose(); return }
    if (many && e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return }
    if (many && e.key === 'ArrowRight') { e.preventDefault(); go(1); return }
    trapTab(e, panelRef.current)
  }

  const save = () => blob && saveBlob({ blob, filename: file.original_name })
  const zoomed = view.scale > 1

  let content
  if (error) {
    content = <p className="px-6 text-center text-sm text-white/80">This file could not be loaded. {error.message}</p>
  } else if (!url) {
    content = <Spinner size="lg" className="text-white" />
  } else if (image) {
    content = (
      <img src={url} alt={file.original_name} draggable={false}
        className="max-h-full max-w-full select-none rounded object-contain"
        style={{
          transform: `translate3d(${view.x + view.dx}px, ${view.y}px, 0) scale(${view.scale})`,
          transition: view.animate ? 'transform 220ms cubic-bezier(.2,.8,.2,1)' : 'none',
          cursor: zoomed ? 'grab' : 'zoom-in',
        }} />
    )
  } else if (pdfInline) {
    content = <iframe src={url} title={file.original_name} className="h-full w-full max-w-5xl rounded bg-white" />
  } else {
    content = (
      <div className="flex max-w-sm flex-col items-center gap-4 rounded-2xl bg-white/5 px-6 py-8 text-center text-white/90 ring-1 ring-white/10"
        style={{ transform: `translateX(${view.dx}px)`, transition: view.animate ? 'transform 220ms ease' : 'none' }}>
        <RiFilePdf2Line aria-hidden size={52} className="text-red-400" />
        <div>
          <p className="break-all text-[15px] font-medium text-white">{file.original_name}</p>
          <p className="mt-1 text-sm text-white/60">PDF · {formatBytes(file.size_bytes)}</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:flex-row">
          <a href={url} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-white px-4 text-[15px] font-medium text-ink-900 active:bg-ink-100">
            <RiExternalLinkLine aria-hidden size={18} />Open
          </a>
          <button type="button" onClick={save}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-white/10 px-4 text-[15px] font-medium text-white ring-1 ring-white/20 active:bg-white/20">
            <RiDownloadLine aria-hidden size={18} />Download
          </button>
        </div>
      </div>
    )
  }

  return (
    <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown} data-viewer
      className="fixed inset-0 z-[60] flex flex-col overscroll-none">
      <div className="absolute inset-0 bg-ink-900/95" onClick={onClose} aria-hidden />
      <header className="relative flex items-center gap-1 px-safe-2 pt-safe-1.5 pb-1.5 text-white sm:gap-2 sm:px-safe-4">
        <div className="min-w-0 flex-1 px-2">
          <h2 id={titleId} className="truncate text-sm font-medium">{file.original_name}</h2>
          <p className="text-xs text-white/60">
            {formatBytes(file.size_bytes)}{many ? ` · ${index + 1} of ${files.length}` : ''}
            {image && url && touch && <span className="hidden min-[400px]:inline"> · pinch or double-tap to zoom</span>}
          </p>
        </div>
        {!image && url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className={headerButton} aria-label="Open in new tab">
            <RiExternalLinkLine aria-hidden size={18} /><span className="hidden sm:inline">Open in new tab</span>
          </a>
        )}
        <button type="button" onClick={save} disabled={!blob} className={headerButton} aria-label="Download">
          <RiDownloadLine aria-hidden size={18} /><span className="hidden sm:inline">Download</span>
        </button>
        <button type="button" data-autofocus onClick={onClose} aria-label="Close viewer" className={headerButton}>
          <RiCloseLine aria-hidden size={22} />
        </button>
      </header>
      <div
        className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden px-safe-3 pb-safe-3 sm:px-safe-16"
        onClick={(e) => { if (e.target === e.currentTarget && !zoomed && !wasGesture()) onClose() }}
        {...(pdfInline ? {} : handlers)}
      >
        {content}
        {many && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label="Previous file" className={`${sideButton} left-[max(0.5rem,env(safe-area-inset-left))]`}>
              <RiArrowLeftSLine aria-hidden size={26} />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Next file" className={`${sideButton} right-[max(0.5rem,env(safe-area-inset-right))]`}>
              <RiArrowRightSLine aria-hidden size={26} />
            </button>
          </>
        )}
      </div>
      {many && (
        <div aria-hidden className="relative flex justify-center gap-1.5 pb-safe-3">
          {files.map((f, i) => <span key={f.attachment_id} className={`h-1.5 w-1.5 rounded-full ${i === index ? 'bg-white' : 'bg-white/30'}`} />)}
        </div>
      )}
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
