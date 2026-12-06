/**
 * Users & roles (admin). Approve new accounts as patients, assign staff roles,
 * and link doctor accounts to doctor records. Patients create and link their
 * own patient file when they complete their profile; nothing is matched
 * automatically by name or email.
 */
import { useMemo, useState } from 'react'
import { RiCheckLine, RiLink, RiShieldUserLine } from 'react-icons/ri'
import { authApi, doctorsApi } from '../services/api'
import { useAsync } from '../hooks/useAsync'
import { useAuth } from '../context/useAuth'
import { useToast } from '../components/ui/useToast'
import { ROLE_LABELS } from '../config/navigation'
import PageHeader from '../components/ui/PageHeader'
import Panel from '../components/ui/Panel'
import DataTable from '../components/ui/DataTable'
import SearchInput from '../components/ui/SearchInput'
import Toolbar, { FilterSelect } from '../components/ui/Toolbar'
import FormModal from '../components/ui/FormModal'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { Select } from '../components/ui/Field'
import { Badge } from '../components/ui/StatusBadge'
import Button from '../components/ui/Button'
import UserAvatar from '../components/UserAvatar'
import { Alert, EmptyState } from '../components/ui/States'
import { doctorName, formatDate, plural } from '../utils/format'

const ROLES = ['user', 'patient', 'receptionist', 'doctor', 'pharmacist', 'accountant', 'admin']

export default function AdminUsers() {
  const { profile: me, refreshProfile } = useAuth()
  const { notify } = useToast()
  const { data, loading, error, reload } = useAsync(
    () => Promise.all([authApi.listUsers(), doctorsApi.listAll()]), [])
  const [users, doctors] = data ?? [[], []]
  const doctorById = useMemo(() => Object.fromEntries(doctors.map((d) => [d.doctor_id, d])), [doctors])
  const doctorLinkedTo = useMemo(() => Object.fromEntries(users.filter((u) => u.doctor_id).map((u) => [u.doctor_id, u.firebase_uid])), [users])

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [roleChange, setRoleChange] = useState(null) // { user, role }
  const [approving, setApproving] = useState(null) // uid being approved
  const [approveError, setApproveError] = useState(null)
  const [doctorLinking, setDoctorLinking] = useState(null)
  const [linkValue, setLinkValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users
      .filter((u) => !roleFilter || u.role === roleFilter)
      .filter((u) => !q || [u.display_name, u.email, u.firebase_uid].some((v) => v?.toLowerCase().includes(q)))
  }, [users, roleFilter, search])

  async function applyRole() {
    setBusy(true)
    setActionError(null)
    try {
      await authApi.setRole(roleChange.user.firebase_uid, roleChange.role)
      notify(`Role updated to ${ROLE_LABELS[roleChange.role]}.`)
      if (roleChange.user.firebase_uid === me?.firebase_uid) await refreshProfile()
      setRoleChange(null)
      reload()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function approve(u) {
    setApproving(u.firebase_uid)
    setApproveError(null)
    try {
      await authApi.setRole(u.firebase_uid, 'patient')
      notify(`${label(u)} approved as a patient. They can now complete their profile and book.`)
      reload()
    } catch (err) {
      setApproveError(`${label(u)} could not be approved: ${err.message}`)
    } finally {
      setApproving(null)
    }
  }

  async function applyDoctorLink() {
    setBusy(true)
    setActionError(null)
    try {
      await authApi.linkDoctor(doctorLinking.firebase_uid, linkValue ? Number(linkValue) : null)
      notify(linkValue ? 'Account linked to doctor record.' : 'Doctor record unlinked.')
      setDoctorLinking(null)
      reload()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function linkCell(u) {
    const open = (setter, value) => () => { setActionError(null); setLinkValue(value ? String(value) : ''); setter(u) }
    if (u.role === 'doctor' || u.doctor_id) {
      return (
        <button type="button" onClick={open(setDoctorLinking, u.doctor_id)} className="inline-flex items-center gap-1.5 text-[13px] hover:underline">
          {u.doctor_id
            ? <><RiLink aria-hidden size={14} className="text-pine-600" />{doctorName(doctorById[u.doctor_id]) || `Doctor #${u.doctor_id}`}</>
            : <Badge tone="warn">No doctor record</Badge>}
        </button>
      )
    }
    if (u.role === 'patient') {
      // Read-only: the patient creates and links their own file.
      return u.patient_id
        ? <span className="inline-flex items-center gap-1.5 text-[13px]"><RiCheckLine aria-hidden size={14} className="text-pine-600" />Patient file #{u.patient_id}</span>
        : <Badge tone="neutral">Profile not completed</Badge>
    }
    return <span className="text-ink-400">—</span>
  }

  const label = (u) => u.display_name || u.email || `${u.firebase_uid.slice(0, 8)}…`

  return (
    <>
      <PageHeader title="Users & roles"
        description="New accounts start as “Awaiting access”. Approve patients with one click — they then complete their own profile. Give staff a role, and link doctor accounts to their doctor record." />
      {approveError && <div className="mb-4"><Alert onDismiss={() => setApproveError(null)}>{approveError}</Alert></div>}
      <Panel>
        <Toolbar count={!loading && !error ? plural(rows.length, 'account') : undefined}>
          <SearchInput value={search} onChange={setSearch} placeholder="Name, email or UID" className="sm:w-72" />
          <FilterSelect label="Role" value={roleFilter} onChange={setRoleFilter}>
            <option value="">All roles</option>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </FilterSelect>
        </Toolbar>
        <DataTable
          caption="User accounts" loading={loading} error={error} onRetry={reload} rows={rows} rowKey={(u) => u.firebase_uid}
          empty={<EmptyState icon={RiShieldUserLine} title="No accounts found" />}
          columns={[
            { key: 'user', header: 'Account', primary: true, render: (u) => (
              <span className="flex items-center gap-2.5">
                <UserAvatar user={u} name={label(u)} size="md" />
                <span className="min-w-0"><span className="block font-medium text-ink-900">{label(u)}{u.firebase_uid === me?.firebase_uid && <span className="font-normal text-ink-500"> (you)</span>}</span>
                  <span className="block text-xs text-ink-500">{u.email ?? 'No email'}</span></span>
              </span>
            ) },
            { key: 'role', header: 'Role', render: (u) => (
              <span className="flex flex-wrap items-center gap-2">
                <select aria-label={`Role for ${label(u)}`} value={u.role} disabled={u.firebase_uid === me?.firebase_uid}
                  onChange={(e) => { setActionError(null); setRoleChange({ user: u, role: e.target.value }) }}
                  className="control h-8 w-40 py-1 text-[13px]">
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </select>
                {u.role === 'user' && (
                  <Button size="sm" icon={RiCheckLine} loading={approving === u.firebase_uid}
                    disabled={approving !== null} onClick={() => approve(u)}>
                    Approve as patient
                  </Button>
                )}
              </span>
            ) },
            { key: 'link', header: 'Linked record', render: linkCell },
            { key: 'created', header: 'Joined', hideOnMobile: true, render: (u) => formatDate(u.created_at) },
          ]}
        />
      </Panel>

      <ConfirmDialog open={!!roleChange} onClose={() => setRoleChange(null)} onConfirm={applyRole}
        title="Change role?"
        message={roleChange ? `${label(roleChange.user)} will become ${ROLE_LABELS[roleChange.role]}. The change applies to their next request.` : ''}
        confirmLabel="Change role" loading={busy} error={actionError} />

      <FormModal open={!!doctorLinking} onClose={() => setDoctorLinking(null)} size="md" title="Link doctor record"
        description={doctorLinking ? label(doctorLinking) : ''} onSubmit={applyDoctorLink} busy={busy} error={actionError} submitLabel="Save link">
        <p className="text-sm text-ink-600">
          A doctor account can see and write only the appointments, medical records and prescriptions of the doctor it is
          linked to. Until it is linked, it sees none.
        </p>
        <Select label="Doctor record" value={linkValue} onChange={(e) => setLinkValue(e.target.value)}>
          <option value="">Not linked</option>
          {doctors.map((d) => {
            const taken = doctorLinkedTo[d.doctor_id] && doctorLinkedTo[d.doctor_id] !== doctorLinking?.firebase_uid
            return <option key={d.doctor_id} value={d.doctor_id} disabled={taken}>{doctorName(d)} · {d.specialization}{taken ? ' (linked to another account)' : ''}</option>
          })}
        </Select>
        {doctorLinking?.role !== 'doctor' && <p className="text-xs text-warn-700">This account does not have the doctor role, so a link has no effect until it does.</p>}
      </FormModal>
    </>
  )
}
