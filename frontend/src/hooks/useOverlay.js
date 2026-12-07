/**
 * Shared behaviour for anything that sits above the page: drawers, dialogs,
 * sheets and the file viewer.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'

export const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([tabindex="-1"]),select:not([disabled]),textarea:not([disabled]),iframe,[tabindex]:not([tabindex="-1"])'

// Several overlays can be open at once (a viewer over a dialog), so the lock is
// counted and the page is released only when the last one closes.
let locks = 0
let saved = null
function lock() {
  if (locks++ > 0) return
  const { body, documentElement: html } = document
  saved = { body: body.style.overflow, html: html.style.overflow, pad: body.style.paddingRight }
  // Keep the layout still on desktops where the scrollbar takes space.
  const bar = window.innerWidth - html.clientWidth
  if (bar > 0) body.style.paddingRight = `${bar}px`
  body.style.overflow = 'hidden'
  html.style.overflow = 'hidden'
}
function unlock() {
  if (--locks > 0 || !saved) return
  document.body.style.overflow = saved.body
  document.documentElement.style.overflow = saved.html
  document.body.style.paddingRight = saved.pad
  saved = null
}

/** Stop the page behind an overlay from scrolling while `active`. */
export function useScrollLock(active = true) {
  useEffect(() => {
    if (!active) return undefined
    lock()
    return unlock
  }, [active])
}

/** Keep Tab / Shift+Tab inside `container`. Call from a keydown handler. */
export function trapTab(e, container) {
  if (e.key !== 'Tab' || !container) return
  const nodes = [...container.querySelectorAll(FOCUSABLE)].filter((n) => n.getClientRects().length)
  if (!nodes.length) { e.preventDefault(); return }
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  const inside = container.contains(document.activeElement)
  if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus() }
}

/**
 * Modal focus handling for `ref`: move focus in on open ([data-autofocus] or
 * the first focusable element), trap Tab, close on Escape, and give focus back
 * to whatever had it when the overlay closes.
 */
export function useModalFocus(ref, { onEscape, active = true } = {}) {
  const escape = useRef(onEscape)
  useEffect(() => { escape.current = onEscape })

  useEffect(() => {
    if (!active) return undefined
    const opener = document.activeElement
    const panel = ref.current
    // After the enter animation has started, so the element is focusable.
    const t = requestAnimationFrame(() => {
      const target = panel?.querySelector('[data-autofocus]') ?? panel?.querySelector(FOCUSABLE) ?? panel
      target?.focus({ preventScroll: true })
    })
    function onKey(e) {
      if (!ref.current) return
      if (e.key === 'Escape' && escape.current) {
        e.stopPropagation()
        escape.current()
        return
      }
      trapTab(e, ref.current)
    }
    panel?.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(t)
      panel?.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [ref, active])
}

/** True while `query` matches. */
export function useMediaQuery(query) {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/**
 * While a text field inside `ref` is focused on a touch screen, keep it above
 * the on-screen keyboard. iOS shrinks only the visual viewport, so the space
 * the keyboard covers is exposed as --keyboard-inset for padding, and the
 * field is scrolled into view once the keyboard has settled.
 */
export function useKeyboardInset(ref, active = true) {
  useEffect(() => {
    const vv = window.visualViewport
    const el = ref.current
    if (!active || !vv || !el || !window.matchMedia('(pointer: coarse)').matches) return undefined
    let timer
    const reveal = () => {
      const f = document.activeElement
      if (f && el.contains(f) && f.matches('input,select,textarea')) f.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
    const onResize = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      el.style.setProperty('--keyboard-inset', `${Math.round(inset)}px`)
      clearTimeout(timer)
      timer = setTimeout(reveal, 120)
    }
    const onFocus = () => { clearTimeout(timer); timer = setTimeout(reveal, 320) }
    vv.addEventListener('resize', onResize)
    el.addEventListener('focusin', onFocus)
    return () => {
      clearTimeout(timer)
      vv.removeEventListener('resize', onResize)
      el.removeEventListener('focusin', onFocus)
      el.style.removeProperty('--keyboard-inset')
    }
  }, [ref, active])
}
