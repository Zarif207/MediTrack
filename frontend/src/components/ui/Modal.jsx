/**
 * Accessible dialog: labelled, modal, traps Tab focus, closes on Escape and
 * backdrop click (unless `busy`), and returns focus to the opener on close.
 *
 * Phones (< sm): `lg` dialogs (forms) are full-screen sheets with a fixed
 * header and footer; `sm` / `md` dialogs are bottom sheets. Footer buttons are
 * full width, the primary action on top, clear of the home indicator. From
 * `sm` up it is a centred dialog.
 */
import { useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { RiCloseLine } from 'react-icons/ri'
import { useKeyboardInset, useMediaQuery, useModalFocus, useScrollLock } from '../../hooks/useOverlay'

const SIZES = { sm: 'sm:max-w-md', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl' }

function DialogBody({ onClose, title, description, size, busy, children, footer }) {
  const titleId = useId()
  const descId = useId()
  const panelRef = useRef(null)
  const wide = useMediaQuery('(min-width: 40rem)')
  const full = size === 'lg' // full-screen sheet on phones
  const close = () => { if (!busy) onClose() }

  useScrollLock()
  useModalFocus(panelRef, { onEscape: close })
  useKeyboardInset(panelRef)

  const motionProps = wide
    ? { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: 8 }, transition: { duration: 0.14, ease: 'easeOut' } }
    : { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' }, transition: { type: 'tween', duration: 0.26, ease: [0.32, 0.72, 0, 1] } }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <motion.div
        className="absolute inset-0 bg-ink-900/35"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onClick={close}
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={`relative flex w-full flex-col overscroll-contain bg-surface shadow-float focus:outline-none
          sm:max-h-[min(92dvh,56rem)] sm:rounded-lg ${SIZES[size]}
          ${full ? 'h-dvh max-h-dvh pt-safe sm:h-auto sm:pt-0' : 'max-h-[92dvh] rounded-t-2xl'}`}
        {...motionProps}
      >
        {!full && <div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-ink-200 sm:hidden" />}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-ink-100 px-5 py-3.5 sm:py-4">
          <div className="min-w-0 pt-0.5 touch:pt-2.5 sm:touch:pt-0.5">
            <h2 id={titleId} className="text-base font-semibold sm:text-base">{title}</h2>
            {description && <p id={descId} className="mt-0.5 text-sm text-ink-500">{description}</p>}
          </div>
          <button
            type="button"
            onClick={close}
            disabled={busy}
            aria-label="Close dialog"
            className="-mr-1.5 inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-900 active:bg-ink-200 disabled:opacity-40
              touch:-mr-3 touch:h-11 touch:w-11"
          >
            <RiCloseLine aria-hidden size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 [padding-bottom:calc(1.25rem+var(--keyboard-inset,0px))]">
          {children}
        </div>
        {footer && (
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-ink-100 bg-surface px-5 pt-3 pb-safe-3 [&>*]:w-full
            sm:flex-row sm:flex-wrap sm:justify-end sm:pb-3.5 sm:pt-3.5 sm:[&>*]:w-auto">
            {footer}
          </div>
        )}
      </motion.div>
    </div>
  )
}

export default function Modal({ open, size = 'md', ...props }) {
  return createPortal(
    <AnimatePresence>{open && <DialogBody key="dialog" size={size} {...props} />}</AnimatePresence>,
    document.body,
  )
}
