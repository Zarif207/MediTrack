import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { useAuth } from '../../context/useAuth'
import AuthShell from '../../components/AuthShell'
import Button from '../../components/ui/Button'
import { Input } from '../../components/ui/Field'
import { Alert } from '../../components/ui/States'
import SocialSignIn from '../../components/SocialSignIn'
import { PasswordInput } from './SignIn'
import { authErrorMessage } from './firebaseErrors'

export default function SignUp() {
  const { signUp, signInWithProvider, configured, status } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  // null, or which sign-up is running: 'email' | 'google'
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  if (status === 'ready' && !busy) return <Navigate to="/dashboard" replace />

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    if (!name.trim()) return setError('Enter your name.')
    if (password.length < 8) return setError('Use at least 8 characters for your password.')
    if (password !== confirm) return setError('The passwords do not match.')
    setBusy('email')
    setError(null)
    try {
      await signUp(email.trim(), password, name.trim())
      navigate('/dashboard', { replace: true })
    } catch (err) {
      setError(authErrorMessage(err))
      setBusy(null)
    }
  }

  async function social(providerId) {
    if (busy) return
    setBusy(providerId)
    setError(null)
    try {
      if (await signInWithProvider(providerId, { returnTo: '/dashboard' })) navigate('/dashboard', { replace: true })
      else setBusy(null)
    } catch (err) {
      setBusy(null)
      // An account with this email exists: the sign-in page explains how to link.
      if (err.code === 'auth/account-exists-with-different-credential') navigate('/auth/sign-in', { state: location.state })
      else setError(authErrorMessage(err))
    }
  }

  return (
    <AuthShell
      title="Create an account"
      subtitle="After you sign up, the clinic gives your account access — as a patient, or as staff."
      footer={<>Already have an account? <Link className="link" to="/auth/sign-in" state={location.state}>Sign in</Link></>}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {!configured && <Alert tone="warn" title="Sign-up is not configured">Add the VITE_FIREBASE_* values to frontend/.env.</Alert>}
        {error && <Alert>{error}</Alert>}
        <Input label="Full name" required autoComplete="name" autoCapitalize="words" enterKeyHint="next" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} disabled={!configured || !!busy} />
        <Input label="Email" type="email" required autoComplete="email" enterKeyHint="next" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!configured || !!busy} />
        <PasswordInput autoComplete="new-password" enterKeyHint="next" hint="At least 8 characters." value={password} onChange={(e) => setPassword(e.target.value)} disabled={!configured || !!busy} />
        <PasswordInput label="Confirm password" autoComplete="new-password" enterKeyHint="go" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={!configured || !!busy} />
        <Button type="submit" size="lg" className="w-full" loading={busy === 'email'} disabled={!configured || (!!busy && busy !== 'email')}>Create account</Button>
      </form>
      <SocialSignIn busy={busy} disabled={!configured} onSelect={social} />
    </AuthShell>
  )
}
