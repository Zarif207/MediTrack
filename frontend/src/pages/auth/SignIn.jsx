import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { RiEyeLine, RiEyeOffLine } from 'react-icons/ri'
import { useAuth } from '../../context/useAuth'
import AuthShell from '../../components/AuthShell'
import Button from '../../components/ui/Button'
import { Field, Input } from '../../components/ui/Field'
import { Alert } from '../../components/ui/States'
import SocialSignIn from '../../components/SocialSignIn'
import { authErrorMessage } from './firebaseErrors'

export function PasswordInput({ label = 'Password', autoComplete, hint, ...props }) {
  const [shown, setShown] = useState(false)
  return (
    <Field label={label} required hint={hint}>
      {(a11y) => (
        <div className="relative">
          <input type={shown ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            className="control h-9 pr-10 touch:h-11 touch:pr-12" {...a11y} {...props} />
          <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? 'Hide password' : 'Show password'}
            className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded-md p-1.5 text-ink-500 hover:text-ink-900
              touch:right-0 touch:h-11 touch:w-11">
            {shown ? <RiEyeOffLine aria-hidden size={17} /> : <RiEyeLine aria-hidden size={17} />}
          </button>
        </div>
      )}
    </Field>
  )
}

export default function SignIn() {
  const {
    signIn, signInWithProvider, configured, status, sessionExpired,
    pendingLink, clearPendingLink, authError, clearAuthError, redirectReturnTo,
  } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = location.state?.from ?? redirectReturnTo ?? '/dashboard'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // null, or which sign-in is running: 'email' | 'google'
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const shownError = error ?? (authError ? authErrorMessage(authError) : null)

  if (status === 'ready') return <Navigate to={from} replace />

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy('email')
    setError(null)
    clearAuthError()
    try {
      await signIn(email.trim(), password)
      navigate(from, { replace: true })
    } catch (err) {
      setError(authErrorMessage(err))
      setBusy(null)
    }
  }

  async function social(providerId) {
    if (busy) return
    setBusy(providerId)
    setError(null)
    clearAuthError()
    try {
      if (await signInWithProvider(providerId, { returnTo: from })) navigate(from, { replace: true })
      else setBusy(null)
    } catch (err) {
      // The account-exists case is explained by the pendingLink notice instead.
      if (err.code !== 'auth/account-exists-with-different-credential') setError(authErrorMessage(err))
      setBusy(null)
    }
  }

  return (
    <AuthShell
      title="Sign in"
      subtitle="Patients and staff use the same sign-in."
      footer={<>New to MediTrack? <Link className="link" to="/auth/sign-up" state={location.state}>Create an account</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {!configured && <Alert tone="warn" title="Sign-in is not configured">Add the VITE_FIREBASE_* values to frontend/.env.</Alert>}
        {sessionExpired && !shownError && <Alert tone="info">Your session ended. Please sign in again.</Alert>}
        {pendingLink && (
          <Alert tone="info" title="Link your account" onDismiss={clearPendingLink}>
            An account with {pendingLink.email ?? 'this email'} already exists. Sign in with your email and password
            to link {pendingLink.providerName}.
          </Alert>
        )}
        {shownError && <Alert>{shownError}</Alert>}
        <Input label="Email" type="email" required autoComplete="email" enterKeyHint="next" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!configured || !!busy} />
        <PasswordInput autoComplete="current-password" enterKeyHint="go" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!configured || !!busy} />
        <div className="flex justify-end">
          <Link to="/auth/forgot-password" className="text-[13px] text-ink-600 hover:text-ink-900 touch:-my-3 touch:inline-flex touch:min-h-11 touch:items-center touch:text-sm">Forgot password?</Link>
        </div>
        <Button type="submit" size="lg" className="w-full" loading={busy === 'email'}
          disabled={!configured || !email || !password || (!!busy && busy !== 'email')}>Sign in</Button>
      </form>
      <SocialSignIn busy={busy} disabled={!configured} onSelect={social} />
    </AuthShell>
  )
}
