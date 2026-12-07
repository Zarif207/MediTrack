/**
 * "Continue with Google" for the sign-in and sign-up pages. The page owns the
 * busy state so the email form and this button are disabled together while
 * any sign-in is running.
 */
import { Link } from 'react-router'
import Spinner from './ui/Spinner'
import { PRIVACY_PATH } from '../config/legal'

function GoogleIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="18" height="18">
      <path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.81Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.72-4.95H1.27v3.11A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28V6.61H1.27a12 12 0 0 0 0 10.78l4.01-3.11Z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4.01 3.11C6.22 6.88 8.87 4.77 12 4.77Z" />
    </svg>
  )
}

const BUTTONS = [
  { id: 'google', label: 'Continue with Google', Icon: GoogleIcon },
]

/** `busy` is null or what is running ('email' | 'google'). */
export default function SocialSignIn({ busy, disabled, onSelect }) {
  return (
    <div className="mt-6">
      <div className="flex items-center gap-3 text-xs text-ink-500" role="separator" aria-label="or">
        <span className="h-px flex-1 bg-ink-100" />
        <span aria-hidden>or</span>
        <span className="h-px flex-1 bg-ink-100" />
      </div>
      <div className="mt-5 space-y-2.5">
        {BUTTONS.map(({ id, label, Icon }) => (
          <button key={id} type="button" onClick={() => onSelect(id)} disabled={disabled || !!busy}
            aria-busy={busy === id || undefined}
            className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-md border border-ink-200 bg-surface px-5
              text-[15px] font-medium text-ink-800 transition-colors duration-100 hover:border-ink-300 hover:bg-ink-50 active:bg-ink-100
              disabled:pointer-events-none disabled:opacity-50">
            {busy === id ? <Spinner size="sm" /> : <Icon />}
            {label}
          </button>
        ))}
      </div>
      <p className="mt-3 text-center text-xs text-ink-500">
        By continuing you agree to our <Link className="link" to={PRIVACY_PATH}>Privacy Policy</Link>.
      </p>
    </div>
  )
}
