/**
 * AuthContext — Firebase sign-in state plus the server-side MediTrack profile.
 *
 * The profile (role, permissions, linked patient record) always comes from the
 * backend. If it cannot be loaded, `profile` stays null and `profileError` is
 * set; the UI never guesses a role.
 *
 * Context value:
 *   user          FirebaseUser | null
 *   profile       { firebase_uid, role, permissions[], display_name, email, patient_id } | null
 *   status        'loading' | 'signed-out' | 'ready' | 'error'
 *   profileError  ApiError | null
 *   can(perm)     true if the profile holds the permission
 *   avatarUrl     object URL of the signed-in user's profile picture, or null
 *   signIn, signUp, signOut, sendPasswordReset, refreshProfile, updateDisplayName,
 *   setAvatar(file), removeAvatar()
 *   signInWithProvider('google' | 'facebook', { returnTo })
 *                 resolves true when signed in, false when the person closed the popup
 *   pendingLink   { email, providerName } | null — a Google/Facebook sign-in hit an
 *                 existing account; the next successful sign-in links it
 *   clearPendingLink()
 *   linkResult    { ok, message } | null — outcome of that linking, shown once
 *   clearLinkResult()
 *   authError     an error from finishing a redirect sign-in, or null; clearAuthError()
 *   redirectReturnTo  where to go after a redirect sign-in completes, or null
 *   blocked       { code, message } | null — an administrator blocked or removed
 *                 this account; the provider then shows AccountBlocked instead of
 *                 the app until the person signs out
 *
 * Social sign-in creates the account through the same /auth/register call as
 * email sign-up (onAuthStateChanged → loadProfile); the server takes the name
 * and email from the verified token, so new Google/Facebook users are patients.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createUserWithEmailAndPassword,
  FacebookAuthProvider,
  getRedirectResult,
  GoogleAuthProvider,
  linkWithCredential,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth'
import { useNavigate } from 'react-router'
import { auth, isFirebaseConfigured } from '../services/firebase'
import { ACCOUNT_BLOCKED_EVENT, authApi, SESSION_EXPIRED_EVENT } from '../services/api'
import AccountBlocked from '../components/AccountBlocked'
import { AuthContext } from './useAuth'

const PROVIDERS = {
  google: {
    name: 'Google',
    cls: GoogleAuthProvider,
    make: () => {
      const p = new GoogleAuthProvider()
      p.setCustomParameters({ prompt: 'select_account' })
      return p
    },
  },
  facebook: {
    name: 'Facebook',
    cls: FacebookAuthProvider,
    make: () => {
      const p = new FacebookAuthProvider()
      p.addScope('email')
      return p
    },
  },
}

/** The person dismissed the popup, or a newer popup replaced it: not an error. */
const CANCELLED = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'])
/** The popup cannot open here; a full-page redirect still works. */
const NEEDS_REDIRECT = new Set(['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'])
const RETURN_TO_KEY = 'meditrack.auth.returnTo'

// getRedirectResult must be read once per page load (StrictMode runs effects twice).
let redirectChecked = false

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [status, setStatus] = useState(isFirebaseConfigured ? 'loading' : 'signed-out')
  const [profileError, setProfileError] = useState(null)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [blocked, setBlocked] = useState(null)
  const navigate = useNavigate()
  const [leaving, setLeaving] = useState(false)
  // Display name chosen at sign-up, sent with the first /auth/register call.
  const pendingName = useRef(null)
  // The picture is fetched with the token (no plain URL exists) and cached as
  // an object URL, refetched only when avatar_updated_at changes.
  const [avatar, setAvatarState] = useState({ key: null, url: null })
  // A Google/Facebook credential waiting to be linked to an existing account.
  // Memory only: it is never stored and is gone after a reload.
  const pendingCred = useRef(null)
  const [pendingLink, setPendingLink] = useState(null)
  const [linkResult, setLinkResult] = useState(null)
  const [authError, setAuthError] = useState(null)
  const [redirectReturnTo] = useState(() => {
    try {
      const to = sessionStorage.getItem(RETURN_TO_KEY)
      sessionStorage.removeItem(RETURN_TO_KEY)
      return to
    } catch {
      return null
    }
  })
  const avatarKey = profile?.has_avatar ? `${profile.firebase_uid}:${profile.avatar_updated_at}` : null

  const loadProfile = useCallback(async () => {
    setProfileError(null)
    try {
      const p = await authApi.register(pendingName.current)
      pendingName.current = null
      setProfile(p)
      setStatus('ready')
      return p
    } catch (err) {
      setProfile(null)
      setProfileError(err)
      setStatus('error')
      return null
    }
  }, [])

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return undefined
    return onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser)
      if (firebaseUser) {
        setStatus('loading')
        setSessionExpired(false)
        await loadProfile()
      } else {
        setProfile(null)
        setProfileError(null)
        setStatus('signed-out')
      }
    })
  }, [loadProfile])

  // Any API response saying the account is blocked or removed. Not the
  // session-expired flow: signing in again would only be refused again.
  useEffect(() => {
    const onBlocked = (e) => setBlocked((b) => b ?? e.detail)
    window.addEventListener(ACCOUNT_BLOCKED_EVENT, onBlocked)
    return () => window.removeEventListener(ACCOUNT_BLOCKED_EVENT, onBlocked)
  }, [])

  useEffect(() => {
    const onExpired = () => {
      setSessionExpired(true)
      if (auth) firebaseSignOut(auth)
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired)
  }, [])

  useEffect(() => {
    if (!avatarKey) return undefined
    let cancelled = false
    let url = null
    authApi.myAvatar()
      .then(({ blob }) => {
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setAvatarState({ key: avatarKey, url })
      })
      .catch(() => { if (!cancelled) setAvatarState({ key: avatarKey, url: null }) })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [avatarKey])
  const avatarUrl = avatarKey && avatar.key === avatarKey ? avatar.url : null

  const setAvatar = useCallback(async (file, onProgress) => {
    const p = await authApi.setAvatar(file, onProgress)
    setProfile(p)
    return p
  }, [])

  const removeAvatar = useCallback(async () => {
    const p = await authApi.removeAvatar()
    setProfile(p)
    return p
  }, [])

  const clearPendingLink = useCallback(() => {
    pendingCred.current = null
    setPendingLink(null)
  }, [])

  /** Remembers the credential from auth/account-exists-with-different-credential. */
  const holdForLinking = useCallback((err, providerId) => {
    const credential = PROVIDERS[providerId]?.cls.credentialFromError(err)
    if (!credential) return
    pendingCred.current = { credential, providerName: PROVIDERS[providerId].name, email: err.customData?.email ?? null }
    setPendingLink({ email: pendingCred.current.email, providerName: PROVIDERS[providerId].name })
  }, [])

  /** After any successful sign-in, attach a waiting Google/Facebook credential. */
  const finishPendingLink = useCallback(async (firebaseUser) => {
    const pending = pendingCred.current
    if (!pending || !firebaseUser) return
    pendingCred.current = null
    setPendingLink(null)
    const signedInEmail = firebaseUser.email?.toLowerCase()
    if (pending.email && signedInEmail && pending.email.toLowerCase() !== signedInEmail) {
      setLinkResult({ ok: false, message: `${pending.providerName} was not linked: you signed in to a different account (${firebaseUser.email}).` })
      return
    }
    try {
      await linkWithCredential(firebaseUser, pending.credential)
      setLinkResult({ ok: true, message: `${pending.providerName} is now linked. You can use it to sign in next time.` })
    } catch (err) {
      setLinkResult({ ok: false, error: err, message: `${pending.providerName} could not be linked.` })
    }
  }, [])

  useEffect(() => {
    if (!auth || redirectChecked) return
    redirectChecked = true
    getRedirectResult(auth)
      .then((result) => finishPendingLink(result?.user))
      .catch((err) => {
        if (CANCELLED.has(err.code)) return
        if (err.code === 'auth/account-exists-with-different-credential') {
          const providerId = Object.keys(PROVIDERS).find((id) => PROVIDERS[id].cls.credentialFromError(err))
          if (providerId) holdForLinking(err, providerId)
          return
        }
        setAuthError(err)
      })
  }, [finishPendingLink, holdForLinking])

  const signIn = useCallback(async (email, password) => {
    if (!auth) throw new Error('Sign-in is not configured for this installation.')
    const cred = await signInWithEmailAndPassword(auth, email, password)
    await finishPendingLink(cred.user)
  }, [finishPendingLink])

  const signInWithProvider = useCallback(async (providerId, { returnTo } = {}) => {
    if (!auth) throw new Error('Sign-in is not configured for this installation.')
    if (!PROVIDERS[providerId]) throw new Error(`Unknown sign-in provider: ${providerId}`)
    setAuthError(null)
    try {
      const cred = await signInWithPopup(auth, PROVIDERS[providerId].make())
      await finishPendingLink(cred.user)
      return true
    } catch (err) {
      if (CANCELLED.has(err.code)) return false
      if (NEEDS_REDIRECT.has(err.code)) {
        try { if (returnTo) sessionStorage.setItem(RETURN_TO_KEY, returnTo) } catch { /* private mode */ }
        await signInWithRedirect(auth, PROVIDERS[providerId].make())
        return false // the page is navigating away
      }
      if (err.code === 'auth/account-exists-with-different-credential') holdForLinking(err, providerId)
      throw err
    }
  }, [finishPendingLink, holdForLinking])

  const signUp = useCallback(async (email, password, displayName) => {
    if (!auth) throw new Error('Sign-up is not configured for this installation.')
    pendingName.current = displayName || null
    const cred = await createUserWithEmailAndPassword(auth, email, password)
    if (displayName) await updateProfile(cred.user, { displayName })
  }, [])

  const signOut = useCallback(async () => {
    if (auth) await firebaseSignOut(auth)
  }, [])

  const leaveBlocked = useCallback(async () => {
    setLeaving(true)
    try {
      if (auth) await firebaseSignOut(auth)
    } finally {
      setLeaving(false)
      setBlocked(null)
      navigate('/auth/sign-in', { replace: true })
    }
  }, [navigate])

  const sendPasswordReset = useCallback(async (email) => {
    if (!auth) throw new Error('Password reset is not configured for this installation.')
    await sendPasswordResetEmail(auth, email)
  }, [])

  const updateDisplayName = useCallback(async (displayName) => {
    const p = await authApi.updateMe({ display_name: displayName })
    setProfile(p)
    return p
  }, [])

  const value = useMemo(() => {
    const permissions = new Set(profile?.permissions ?? [])
    return {
      user,
      profile,
      role: profile?.role ?? null,
      status,
      loading: status === 'loading',
      profileError,
      sessionExpired,
      configured: isFirebaseConfigured,
      can: (perm) => permissions.has(perm),
      signIn,
      signInWithProvider,
      pendingLink,
      clearPendingLink,
      linkResult,
      clearLinkResult: () => setLinkResult(null),
      authError,
      clearAuthError: () => setAuthError(null),
      redirectReturnTo,
      blocked,
      signUp,
      signOut,
      sendPasswordReset,
      refreshProfile: loadProfile,
      updateDisplayName,
      avatarUrl,
      setAvatar,
      removeAvatar,
    }
  }, [user, profile, status, profileError, sessionExpired, signIn, signInWithProvider, pendingLink,
    clearPendingLink, linkResult, authError, redirectReturnTo, blocked, signUp, signOut,
    sendPasswordReset, loadProfile, updateDisplayName, avatarUrl, setAvatar, removeAvatar])

  return (
    <AuthContext.Provider value={value}>
      {blocked
        ? <AccountBlocked code={blocked.code} message={blocked.message} onSignOut={leaveBlocked} signingOut={leaving} />
        : children}
    </AuthContext.Provider>
  )
}
