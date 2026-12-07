import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { AnimatePresence, motion } from 'framer-motion'
import { RiArrowRightSLine, RiCloseLine, RiMenuLine } from 'react-icons/ri'
import { useAuth } from '../context/useAuth'
import Brand from '../components/Brand'
import Button from '../components/ui/Button'
import AccountMenu from '../components/AccountMenu'
import { LoadingState } from '../components/ui/States'
import { useScrollLock } from '../hooks/useOverlay'
import { DATA_DELETION_PATH, PRIVACY_PATH } from '../config/legal'

const LINKS = [
  { to: '/public/departments', label: 'Departments' },
  { to: '/public/doctors', label: 'Doctors' },
  { to: '/#how-it-works', label: 'How booking works' },
  { to: '/about', label: 'About' },
]

function PublicNav() {
  const { status } = useAuth()
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const toggle = useRef(null)
  useEffect(() => { setOpen(false) }, [location.pathname, location.hash])
  useScrollLock(open)
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); toggle.current?.focus() } }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  const signedIn = status === 'ready' || status === 'error'

  const linkCls = ({ isActive }) =>
    `text-[13.5px] transition-colors touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center touch:justify-center ${isActive ? 'text-ink-900 font-medium' : 'text-ink-600 hover:text-ink-900'}`

  return (
    <header className="sticky top-0 z-30 border-b border-ink-100 bg-paper/90 pt-safe backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-8 px-safe-4 sm:px-safe-6 touch:gap-3 lg:touch:gap-8">
        <Brand />
        <nav aria-label="Primary" className="hidden items-center gap-6 lg:flex">
          {LINKS.map((l) => (l.to.includes('#')
            ? <Link key={l.to} to={l.to} className={linkCls({ isActive: false })}>{l.label}</Link>
            : <NavLink key={l.to} to={l.to} className={linkCls} end>{l.label}</NavLink>))}
        </nav>
        <div className="ml-auto hidden items-center gap-2 lg:flex">
          {status === 'loading' ? null : signedIn ? (
            <>
              <Button size="sm" variant="secondary" to="/dashboard">Open MediTrack</Button>
              <Button size="sm" to="/appointments/book">Book appointment</Button>
              <AccountMenu />
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" to="/auth/sign-in">Sign in</Button>
              <Button size="sm" variant="secondary" to="/auth/sign-up">Create account</Button>
              <Button size="sm" to="/appointments/book">Book appointment</Button>
            </>
          )}
        </div>
        <span className="ml-auto lg:hidden"><Button size="sm" to="/appointments/book">Book</Button></span>
        <button ref={toggle} type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="mobile-nav"
          aria-label={open ? 'Close menu' : 'Open menu'}
          className="-mr-1.5 inline-flex items-center justify-center rounded-md p-1.5 text-ink-700 hover:bg-ink-100 active:bg-ink-200 lg:hidden touch:-mr-2.5 touch:h-11 touch:w-11">
          {open ? <RiCloseLine aria-hidden size={21} /> : <RiMenuLine aria-hidden size={21} />}
        </button>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id="mobile-nav" key="mobile-nav"
            className="overflow-hidden border-t border-ink-100 bg-paper lg:hidden"
            initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ type: 'tween', duration: 0.22, ease: [0.32, 0.72, 0, 1] }}>
            <div className="max-h-[calc(100dvh-3.5rem-env(safe-area-inset-top))] overflow-y-auto overscroll-contain px-safe-4 pb-safe-5 pt-1 sm:px-safe-6">
              <nav aria-label="Primary" className="flex flex-col">
                {LINKS.map((l) => (
                  <Link key={l.to} to={l.to}
                    className="flex min-h-12 items-center justify-between border-b border-ink-100 text-[15px] text-ink-800 active:bg-ink-50">
                    {l.label}<RiArrowRightSLine aria-hidden size={18} className="text-ink-400" />
                  </Link>
                ))}
              </nav>
              <Button className="mt-5 w-full" size="lg" to="/appointments/book">Book an appointment</Button>
              <div className="mt-2.5 flex gap-2.5">
                {signedIn ? (
                  <Button className="flex-1" variant="secondary" to="/dashboard">Open MediTrack</Button>
                ) : (
                  <>
                    <Button className="flex-1" variant="secondary" to="/auth/sign-in">Sign in</Button>
                    <Button className="flex-1" variant="secondary" to="/auth/sign-up">Create account</Button>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  )
}

const footerLink = 'text-ink-700 hover:text-ink-900 touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center'

function PublicFooter() {
  return (
    <footer className="border-t border-ink-100 bg-surface">
      <div className="mx-auto grid max-w-6xl gap-8 px-safe-4 py-10 sm:grid-cols-2 sm:px-safe-6 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="max-w-sm sm:col-span-2 md:col-span-1">
          <Brand />
          <p className="mt-3 text-sm leading-relaxed text-ink-600">
            Hospital appointment and patient record management, built as a university database systems project.
            It is not a real clinic and must not be used for medical care or emergencies.
          </p>
        </div>
        <div>
          <p className="eyebrow">Explore</p>
          <ul className="mt-3 space-y-2 text-sm touch:space-y-0">
            {LINKS.map((l) => <li key={l.to}><Link to={l.to} className={footerLink}>{l.label}</Link></li>)}
          </ul>
        </div>
        <div>
          <p className="eyebrow">Account</p>
          <ul className="mt-3 space-y-2 text-sm touch:space-y-0">
            <li><Link to="/appointments/book" className={footerLink}>Book an appointment</Link></li>
            <li><Link to="/auth/sign-in" className={footerLink}>Sign in</Link></li>
            <li><Link to="/auth/sign-up" className={footerLink}>Create account</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-ink-100">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-1 px-safe-4 py-4 pb-safe-4 text-xs text-ink-500 sm:px-safe-6">
          <p>MediTrack · academic project</p>
          <Link to={PRIVACY_PATH} className="hover:text-ink-900 touch:inline-flex touch:min-h-11 touch:items-center">Privacy Policy</Link>
          <Link to={DATA_DELETION_PATH} className="hover:text-ink-900 touch:inline-flex touch:min-h-11 touch:items-center">Data deletion</Link>
        </div>
      </div>
    </footer>
  )
}

export default function PublicLayout() {
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash])
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:shadow-float">
        Skip to content
      </a>
      <PublicNav />
      <main id="main" className="flex-1">
        <Suspense fallback={<div className="min-h-[70dvh]"><LoadingState /></div>}><Outlet /></Suspense>
      </main>
      <PublicFooter />
    </div>
  )
}
