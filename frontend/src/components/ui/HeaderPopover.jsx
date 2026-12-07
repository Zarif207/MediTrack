/**
 * A header dropdown (notifications, account menu).
 *
 * From `sm` up: a popover under its button. On phones: a full-width bottom
 * sheet over a dimmed page, with the page scroll locked and focus moved in.
 * Either way it closes on Escape (focus back on the button), on a tap or click
 * outside, and when `onClose` is called.
 *
 * The sheet is portalled to <body>: the sticky header uses backdrop-filter,
 * which would otherwise make `position: fixed` relative to the header.
 */
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useDragControls } from 'framer-motion'
import { useMediaQuery, useModalFocus, useScrollLock } from '../../hooks/useOverlay'

function Sheet({ onClose, label, children, ...rest }) {
  const ref = useRef(null)
  const drag = useDragControls()
  useScrollLock()
  useModalFocus(ref, { onEscape: onClose })
  return (
    <div className="fixed inset-0 z-50">
      <motion.div className="absolute inset-0 bg-ink-900/35" onClick={onClose}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} />
      <motion.div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col overflow-hidden rounded-t-2xl bg-surface pb-safe shadow-float focus:outline-none"
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
        transition={{ type: 'tween', duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
        drag="y" dragControls={drag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }} dragSnapToOrigin dragDirectionLock
        onDragEnd={(_, info) => { if (info.offset.y > 90 || info.velocity.y > 500) onClose() }}
        {...rest}>
        {/* Drag the handle down to close; the content below scrolls normally. */}
        <div aria-hidden onPointerDown={(e) => drag.start(e)} className="flex h-5 shrink-0 cursor-grab touch-none items-center justify-center">
          <span className="h-1 w-10 rounded-full bg-ink-200" />
        </div>
        {children}
      </motion.div>
    </div>
  )
}

export default function HeaderPopover({ open, onClose, anchorRef, label, className = '', children, ...rest }) {
  const wide = useMediaQuery('(min-width: 40rem)')
  const panelRef = useRef(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })

  // Popover mode: close on an outside press or Escape, and return focus.
  useEffect(() => {
    if (!open || !wide) return undefined
    const onDown = (e) => {
      if (!panelRef.current?.contains(e.target) && !anchorRef.current?.contains(e.target)) close.current()
    }
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      close.current()
      anchorRef.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, wide, anchorRef])

  if (wide) {
    return open ? (
      <div ref={panelRef} className={`absolute right-0 top-full z-40 mt-1.5 rounded-lg border border-ink-100 bg-surface shadow-float ${className}`} {...rest}>
        {children}
      </div>
    ) : null
  }
  return createPortal(
    <AnimatePresence>{open && <Sheet key="sheet" onClose={onClose} label={label} {...rest}>{children}</Sheet>}</AnimatePresence>,
    document.body,
  )
}
