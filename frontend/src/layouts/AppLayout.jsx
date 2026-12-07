import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { RiCloseLine, RiMenuLine } from 'react-icons/ri'
import AppSidebar from '../components/AppSidebar'
import AccountMenu from '../components/AccountMenu'
import Brand from '../components/Brand'
import NotificationBell from '../components/notifications/NotificationBell'
import { LoadingState } from '../components/ui/States'
import { NotificationsProvider } from '../context/NotificationsContext'
import { useModalFocus, useScrollLock } from '../hooks/useOverlay'

/**
 * Off-canvas navigation below `lg`: slides in from the left over a dimmed
 * page, traps focus, closes on Escape, backdrop tap or a swipe to the left,
 * and hands focus back to the menu button.
 */
function Drawer({ onClose }) {
  const panelRef = useRef(null)
  useScrollLock()
  useModalFocus(panelRef, { onEscape: onClose })

  return (
    <div className="fixed inset-0 z-40 lg:hidden">
      <motion.div className="absolute inset-0 bg-ink-900/35" onClick={onClose}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
      <motion.aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
        tabIndex={-1}
        className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-ink-100 bg-surface pt-safe shadow-float focus:outline-none"
        initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }}
        transition={{ type: 'tween', duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
        drag="x"
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0.6, right: 0 }}
        dragDirectionLock
        dragSnapToOrigin
        onDragEnd={(_, info) => { if (info.offset.x < -70 || info.velocity.x < -450) onClose() }}
        style={{ touchAction: 'pan-y' }}
      >
        <button type="button" onClick={onClose} aria-label="Close navigation" data-autofocus
          className="absolute right-1.5 top-[calc(env(safe-area-inset-top)+0.375rem)] z-10 inline-flex h-11 w-11 items-center justify-center rounded-md text-ink-500 hover:bg-ink-100 active:bg-ink-200">
          <RiCloseLine aria-hidden size={22} />
        </button>
        <div className="min-h-0 flex-1"><AppSidebar onNavigate={onClose} /></div>
      </motion.aside>
    </div>
  )
}

export default function AppLayout() {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const location = useLocation()

  useEffect(() => { setDrawerOpen(false) }, [location.pathname])

  return (
    <NotificationsProvider>
      <div className="min-h-dvh bg-paper">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:shadow-float">
          Skip to content
        </a>

        {/* Desktop sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-ink-100 bg-surface pl-[env(safe-area-inset-left)] lg:block lg:w-[calc(15rem+env(safe-area-inset-left))]">
          <AppSidebar />
        </aside>

        <AnimatePresence>
          {drawerOpen && <Drawer key="drawer" onClose={() => setDrawerOpen(false)} />}
        </AnimatePresence>

        <div className="lg:pl-[calc(15rem+env(safe-area-inset-left))]">
          <header className="sticky top-0 z-20 border-b border-ink-100 bg-paper/90 pt-safe backdrop-blur-sm">
            <div className="flex h-14 items-center gap-2 px-safe-4 sm:gap-3 sm:px-safe-6 touch:gap-1">
              <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Open navigation" aria-expanded={drawerOpen}
                className="-ml-1.5 inline-flex items-center justify-center rounded-md p-1.5 text-ink-600 hover:bg-ink-100 active:bg-ink-200 lg:hidden touch:-ml-2.5 touch:h-11 touch:w-11">
                <RiMenuLine aria-hidden size={22} />
              </button>
              <div className="min-w-0 lg:hidden"><Brand to="/dashboard" /></div>
              <div className="ml-auto flex items-center gap-1.5 touch:-mr-1.5 touch:gap-0.5"><NotificationBell /><AccountMenu /></div>
            </div>
          </header>
          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl px-safe-4 py-6 pb-safe-8 focus:outline-none sm:px-safe-6 sm:py-8">
            {/* Lazy pages load inside the shell, so the header and sidebar stay put. */}
            <Suspense fallback={<div className="min-h-[60dvh]"><LoadingState /></div>}>
              <Outlet />
            </Suspense>
          </main>
        </div>
      </div>
    </NotificationsProvider>
  )
}
