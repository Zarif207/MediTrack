import { useState } from 'react'
import { useAuth } from '../context/useAuth'
import { useToast } from '../components/ui/useToast'
import { ROLE_LABELS } from '../config/navigation'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import Button from '../components/ui/Button'
import DetailList from '../components/ui/DetailList'
import { Input } from '../components/ui/Field'
import { Alert } from '../components/ui/States'
import ProfilePhoto from '../components/ProfilePhoto'
import PatientFileSection from '../components/patient/PatientFileSection'

export default function Profile() {
  const { user, profile, updateDisplayName } = useAuth()
  const isPatient = profile?.role === 'patient'
  const { notify } = useToast()
  const [name, setName] = useState(profile?.display_name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await updateDisplayName(name.trim() || null)
      notify('Profile updated.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={isPatient ? 'max-w-3xl' : 'max-w-2xl'}>
      <PageHeader title="My profile" description={isPatient ? 'Your account and patient file.' : 'How you appear in MediTrack.'} />
      <div className="space-y-6">
        <Panel title="Photo" bodyClassName="p-4 sm:p-5">
          <ProfilePhoto name={profile?.display_name || user?.displayName || user?.email || ''} />
        </Panel>
        <Panel title="Display name" bodyClassName="p-4 sm:p-5">
          <form onSubmit={save} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Input label="Name" value={name} maxLength={200} autoComplete="name" autoCapitalize="words" enterKeyHint="done" onChange={(e) => setName(e.target.value)} className="flex-1" />
            <Button type="submit" loading={busy} disabled={name === (profile?.display_name ?? '')}>Save</Button>
          </form>
          {error && <div className="mt-3"><Alert>{error}</Alert></div>}
        </Panel>
        <Panel title="Account" bodyClassName="px-4 py-1 sm:px-5">
          <DetailList items={[
            ['Email', user?.email || profile?.email || 'No email on this account'],
            ['Role', ROLE_LABELS[profile?.role] ?? profile?.role],
            profile?.role === 'doctor' && ['Doctor record', profile?.doctor_id ? `Linked (#${profile.doctor_id})` : 'Not linked — ask an administrator'],
          ]} />
        </Panel>
        {isPatient && <PatientFileSection />}
        <p className="text-xs text-ink-500">
          Your email and password are managed by the sign-in service. Use “Forgot password” on the sign-in page to change your password.
          If you sign in with Google, manage that account with Google.
        </p>
      </div>
    </div>
  )
}
