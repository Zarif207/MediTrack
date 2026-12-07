import { Link } from 'react-router'
import Brand from './Brand'

export default function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="grid min-h-dvh bg-paper lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
      <div className="hidden flex-col justify-between border-r border-ink-100 bg-pine-900 p-10 text-pine-50 lg:flex">
        <Brand tone="light" />
        <div className="max-w-md">
          <p className="font-serif text-[28px] leading-snug text-white">
            Book a visit, then keep your appointments, records and bills in one place.
          </p>
          <p className="mt-4 text-sm leading-relaxed text-pine-200">
            Patients see only their own information. Staff see what their role needs.
          </p>
        </div>
        <Link to="/" className="self-start text-sm text-pine-200 hover:text-white touch:inline-flex touch:min-h-11 touch:items-center">← Back to the MediTrack site</Link>
      </div>
      <div className="flex flex-col px-safe-4 pt-safe-5 pb-safe-5 sm:px-safe-10 sm:pt-safe-8">
        <div className="lg:hidden"><Brand /></div>
        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col py-8 sm:max-w-md sm:justify-center sm:py-12 lg:max-w-sm">
          <div className="sm:rounded-xl sm:border sm:border-ink-100 sm:bg-surface sm:p-8 sm:shadow-[0_1px_2px_rgb(24_27_24/0.04)] lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none">
          <h1 className="text-[length:var(--text-title)] font-semibold leading-tight tracking-[-0.01em] lg:text-[22px]">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-ink-600">{subtitle}</p>}
          <div className="mt-7">{children}</div>
          {footer && <div className="mt-6 text-sm text-ink-600">{footer}</div>}
          </div>
        </main>
        <Link to="/" className="mx-auto inline-flex min-h-11 items-center text-sm text-ink-500 hover:text-ink-900 lg:hidden">← Back to the site</Link>
      </div>
    </div>
  )
}
