/**
 * Minimal toast notifications for confirming completed actions.
 * Errors are shown inline next to the thing that failed, not as toasts —
 * except when there is no form left to show them in (`{ tone: 'error' }`).
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { RiCheckLine, RiCloseLine, RiErrorWarningLine } from 'react-icons/ri'
import { ToastContext } from './useToast'

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const nextId = useRef(1)

  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const notify = useCallback((message, { tone = 'success' } = {}) => {
    const id = nextId.current++
    setToasts((t) => [...t.slice(-2), { id, message, tone }])
    setTimeout(() => dismiss(id), tone === 'error' ? 8000 : 4000)
  }, [dismiss])

  const value = useMemo(() => ({ notify }), [notify])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-[70] flex flex-col items-center gap-2 px-safe-4 pb-safe-4 sm:items-end sm:pr-6">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-md bg-ink-900 py-2.5 pl-3.5 pr-1.5 text-sm text-white shadow-float sm:w-auto">
            {t.tone === 'error'
              ? <RiErrorWarningLine aria-hidden size={17} className="shrink-0 text-warn-50" />
              : <RiCheckLine aria-hidden size={17} className="shrink-0 text-pine-300" />}
            <span className="min-w-0 flex-1">{t.message}</span>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss notification" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-ink-300 hover:text-white touch:h-11 touch:w-11">
              <RiCloseLine aria-hidden size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
