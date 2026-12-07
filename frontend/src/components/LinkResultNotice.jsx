/**
 * Shows the outcome of linking a Google/Facebook sign-in to an existing
 * account. Linking finishes right after a sign-in, when the person is usually
 * already on their way to the dashboard, so it is shown as a toast.
 */
import { useEffect } from 'react'
import { useAuth } from '../context/useAuth'
import { useToast } from './ui/useToast'
import { authErrorMessage } from '../pages/auth/firebaseErrors'

export default function LinkResultNotice() {
  const { linkResult, clearLinkResult } = useAuth()
  const { notify } = useToast()
  useEffect(() => {
    if (!linkResult) return
    if (linkResult.ok) notify(linkResult.message)
    else notify(linkResult.error ? `${linkResult.message} ${authErrorMessage(linkResult.error)}` : linkResult.message, { tone: 'error' })
    clearLinkResult()
  }, [linkResult, clearLinkResult, notify])
  return null
}
