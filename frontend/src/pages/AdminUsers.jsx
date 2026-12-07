/**
 * Users & roles (admin). Every new account is a patient automatically; admins
 * give staff roles here, link doctor accounts to doctor records, and block,
 * unblock, remove or restore accounts. Patients create and link their own
 * patient file when they complete their profile; nothing is matched
 * automatically by name or email.
 *
 * The list is paged and searched on the server. The rules about your own
 * account and the last active administrator are shown here as disabled
 * actions, but the server enforces them on every request.
 */
import { useMemo, useState } from 'react'
import {
  RiArrowGoBackLine, RiCheckLine, RiDeleteBinLine, RiForbidLine, RiHistoryLine, RiLink, RiLockUnlockLine,
  RiShieldUserLine,
} from 'react-icons/ri'
import { authApi, doctorsApi } from '../services/api'
import { useAsync } from '../hooks/useAsync'
import { usePagedList } from '../hooks/usePagedList'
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
import { IconButton } from '../components/ui/Button'
import { Select, Textarea } from '../components/ui/Field'
import { Badge } from '../components/ui/StatusBadge'
import { Alert, EmptyState } from '../components/ui/States'
import UserAvatar from '../components/UserAvatar'
import AccountHistoryModal from '../components/admin/AccountHistoryModal'
import { doctorName, formatDate, plural } from '../utils/format'

// 'user' is a retired role kept only for old rows; it is not offered.
const ROLES = ['patient', 'receptionist', 'doctor', 'pharmacist', 'accountant', 'admin']

const STATUS = {
  active: ['good', 'Active'],
  suspended: ['warn', 'Blocked'],
  removed: ['bad', 'Removed'],
}

// What each action asks and does. Block and Remove need a reason.
const ACTIONS = {
  suspend: {
    title: 'Block this account?', confirm: 'Block account', needsReason: true, call: authApi.suspendUser,
    done: 'Account blocked.',
    message: (name) => `${name} will be signed out and refused on every page until you unblock the account. Their records are not changed.`,
  },
  unsuspend: {
    title: 'Unblock this account?', confirm: 'Unblock', call: authApi.unsuspendUser, done: 'Account unblocked.',
    message: (name) => `${name} will be able to sign in again with the same role.`,
  },
  remove: {
    title: 'Remove this account?', confirm: 'Remove account', needsReason: true, danger: true, call: authApi.removeUser,
    done: 'Account removed.',
    message: (name) => `${name} will no longer be able to sign in. Their patient file, appointments, medical records, prescriptions and bills are kept, and the account can be restored later. A linked doctor record is unlinked so it can be given to another account.`,
  },
  restore: {
    title: 'Restore this account?', confirm: 'Restore', call: authApi.restoreUser, done: 'Account restored.',
    message: (name) => `${name} will be able to sign in again. A doctor record unlinked by the removal is not linked again automatically.`,
  },
}

export default function AdminUsers() {
  const { profile: me, refreshProfile } = useAuth()
  const { notify } = useToast()

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const list = usePagedList(authApi.listUsersPage, { search, filters: { role: roleFilter, account_status: statusFilter } })

  // Doctor names for the "Linked record" column, and how many admins are active.
  const lookups = useAsync(() => Promise.all([
    doctorsApi.listAll(),
    authApi.listUsersPage({ role: 'admin', account_status: 'active', pageSize: 1 }).then((r) => r.total),
  ]), [])
  const [doctors, activeAdmins] = lookups.data ?? [[], null]
  const doctorById = useMemo(() => Object.fromEntries(doctors.map((d) => [d.doctor_id, d])), [doctors])

  const [roleChange, setRoleChange] = useState(null) // { user, role }
  const [doctorLinking, setDoctorLinking] = useState(null)
  const [linkValue, setLinkValue] = useState('')
  // Which doctor records other accounts hold: loaded when the link dialog opens.
  const [doctorLinkedTo, setDoctorLinkedTo] = useState({})
  const [statusChange, setStatusChange] = useState(null) // { user, action }
  const [reason, setReason] = useState('')
  const [history, setHistory] = useState(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)

  function refresh() {
    list.reload()
    lookups.reload()
  }

  async function applyRole() {
    setBusy(true)
    setActionError(null)
    try {
      await authApi.setRole(roleChange.user.firebase_uid, roleChange.role)
      notify(`Role updated to ${ROLE_LABELS[roleChange.role]}.`)
      if (roleChange.user.firebase_uid === me?.firebase_uid) await refreshProfile()
      setRoleChange(null)
      refresh()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function openDoctorLink(u) {
    setActionError(null)
    setLinkValue(u.doctor_id ? String(u.doctor_id) : '')
    setDoctorLinkedTo({})
    setDoctorLinking(u)
    try {
      const linked = await authApi.listUsers()
      setDoctorLinkedTo(Object.fromEntries(linked.filter((x) => x.doctor_id).map((x) => [x.doctor_id, x.firebase_uid])))
    } catch {
      // The server still refuses a record that is linked elsewhere (409).
    }
  }

  async function applyDoctorLink() {
    setBusy(true)
    setActionError(null)
    try {
      await authApi.linkDoctor(doctorLinking.firebase_uid, linkValue ? Number(linkValue) : null)
      notify(linkValue ? 'Account linked to doctor record.' : 'Doctor record unlinked.')
      setDoctorLinking(null)
      refresh()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function openStatusChange(user, action) {
    setActionError(null)
    setReason('')
    setStatusChange({ user, action })
  }

  const spec = statusChange ? ACTIONS[statusChange.action] : null
  const reasonText = reason.trim()
  const reasonInvalid = spec?.needsReason && (reasonText.length < 3 || reasonText.length > 500)

  async function applyStatusChange() {
    if (reasonInvalid) return setActionError('Give a reason of at least 3 characters.')
    setBusy(true)
    setActionError(null)
    try {
      const result = spec.needsReason
        ? await spec.call(statusChange.user.firebase_uid, reasonText)
        : await spec.call(statusChange.user.firebase_uid)
      notify(spec.done)
      if (result?.firebase_synced === false) {
        notify('Saved in MediTrack, but the sign-in service could not be updated. The account is still refused by MediTrack; try the action again later to sync it.', { tone: 'error' })
      }
      setStatusChange(null)
      refresh()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function linkCell(u) {
    if (u.role === 'doctor' || u.doctor_id) {
      const removed = u.account_status === 'removed'
      return (
        <button type="button" onClick={() => openDoctorLink(u)} disabled={removed}
          className="inline-flex items-center gap-1.5 text-left text-[13px] hover:underline disabled:pointer-events-none disabled:opacity-60 touch:min-h-11 touch:text-sm">
          {u.doctor_id
            ? <><RiLink aria-hidden size={14} className="text-pine-600" />{doctorName(doctorById[u.doctor_id]) || `Doctor #${u.doctor_id}`}</>
            : <Badge tone={removed ? 'neutral' : 'warn'}>No doctor record</Badge>}
        </button>
      )
    }
    if (u.role === 'patient') {
      // Read-only: the patient creates and links their own file.
      return u.patient_id
        ? <span className="inline-flex items-center gap-1.5 text-[13px]"><RiCheckLine aria-hidden size={14} className="text-pine-600" />Patient file #{u.patient_id}</span>
        : <Badge tone="neutral">Profile not completed</Badge>
    }
    return <span className="text-ink-500">—</span>
  }

  const label = (u) => u.display_name || u.email || `${u.firebase_uid.slice(0, 8)}…`
  const isMe = (u) => u.firebase_uid === me?.firebase_uid
  // The server refuses to block the last active admin; mirror it in the UI.
  const lastAdmin = (u) => u.role === 'admin' && u.account_status === 'active' && activeAdmins != null && activeAdmins <= 1

  function actions(u) {
    const name = label(u)
    const locked = isMe(u) || lastAdmin(u)
    const why = isMe(u) ? 'You cannot block or remove your own account' : 'At least one active administrator must remain'
    const status = u.account_status ?? 'active'
    return (
      <>
        {status === 'active' && (
          <IconButton icon={RiForbidLine} label={locked ? why : `Block ${name}`} disabled={locked}
            className="disabled:pointer-events-none disabled:opacity-40" onClick={() => openStatusChange(u, 'suspend')} />
        )}
        {status === 'suspended' && (
          <IconButton icon={RiLockUnlockLine} label={`Unblock ${name}`} onClick={() => openStatusChange(u, 'unsuspend')} />
        )}
        {status !== 'removed' && (
          <IconButton icon={RiDeleteBinLine} tone="danger" label={locked ? why : `Remove ${name}`} disabled={locked}
            className="disabled:pointer-events-none disabled:opacity-40" onClick={() => openStatusChange(u, 'remove')} />
        )}
        {status === 'removed' && (
          <IconButton icon={RiArrowGoBackLine} label={`Restore ${name}`} onClick={() => openStatusChange(u, 'restore')} />
        )}
        <IconButton icon={RiHistoryLine} label={`Account history of ${name}`} onClick={() => setHistory(u)} />
      </>
    )
  }

  return (
    <>
      <PageHeader title="Users & roles"
        description="Every new account is a patient and completes its own profile before booking. Change the role here to give someone a staff role, link doctor accounts to their doctor record, and block or remove accounts." />
      <Panel>
        <Toolbar count={!list.loading && !list.error ? plural(list.total, 'account') : undefined}>
          <SearchInput value={search} onChange={setSearch} placeholder="Name, email or UID" className="sm:w-72" />
          <FilterSelect label="Role" value={roleFilter} onChange={setRoleFilter}>
            <option value="">All roles</option>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </FilterSelect>
          <FilterSelect label="Account status" value={statusFilter} onChange={setStatusFilter}>
            <option value="">Any status</option>
            {Object.entries(STATUS).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}
          </FilterSelect>
        </Toolbar>
        <DataTable
          caption="User accounts" {...list.table} rowKey={(u) => u.firebase_uid}
          empty={<EmptyState icon={RiShieldUserLine} title="No accounts found" />}
          actions={actions}
          columns={[
            { key: 'user', header: 'Account', primary: true, render: (u) => (
              <span className="flex items-center gap-2.5">
                <UserAvatar user={u} name={label(u)} size="md" />
                <span className="min-w-0"><span className="block font-medium text-ink-900">{label(u)}{isMe(u) && <span className="font-normal text-ink-500"> (you)</span>}</span>
                  <span className="block text-xs text-ink-500">{u.email ?? 'No email'}</span></span>
              </span>
            ) },
            { key: 'status', header: 'Status', badge: true, render: (u) => {
              const [tone, text] = STATUS[u.account_status] ?? STATUS.active
              return (
                <span className="block">
                  <Badge tone={tone}>{text}</Badge>
                  {u.account_status !== 'active' && u.status_reason && (
                    <span className="mt-1 block max-w-[14rem] truncate text-xs text-ink-500" title={u.status_reason}>{u.status_reason}</span>
                  )}
                </span>
              )
            } },
            { key: 'role', header: 'Role', render: (u) => (
              <select aria-label={`Role for ${label(u)}`} value={u.role} disabled={isMe(u) || u.account_status === 'removed'}
                onChange={(e) => { setActionError(null); setRoleChange({ user: u, role: e.target.value }) }}
                className="control h-8 w-40 py-1 touch:h-11 touch:w-full touch:min-w-40">
                {!ROLES.includes(u.role) && <option value={u.role} disabled>{ROLE_LABELS[u.role] ?? u.role}</option>}
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
            ) },
            { key: 'link', header: 'Linked record', render: linkCell },
            { key: 'created', header: 'Joined', hideOnMobile: true, hideBelow: 'xl', render: (u) => formatDate(u.created_at) },
          ]}
        />
      </Panel>

      <ConfirmDialog open={!!roleChange} onClose={() => setRoleChange(null)} onConfirm={applyRole}
        title="Change role?"
        message={roleChange ? `${label(roleChange.user)} will become ${ROLE_LABELS[roleChange.role]}. The change applies to their next request.` : ''}
        confirmLabel="Change role" loading={busy} error={actionError} />

      <ConfirmDialog open={!!statusChange} onClose={() => setStatusChange(null)} onConfirm={applyStatusChange}
        title={spec?.title} message={statusChange ? spec.message(label(statusChange.user)) : ''}
        confirmLabel={spec?.confirm} danger={!!spec?.danger} loading={busy} error={actionError}
        confirmDisabled={!!reasonInvalid}>
        {spec?.needsReason && (
          <Textarea label="Reason" required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
            hint={statusChange?.action === 'suspend'
              ? 'The account holder sees this when they try to sign in. 3–500 characters.'
              : 'Kept in the account history. 3–500 characters.'} autoFocus />
        )}
        {statusChange?.action === 'remove' && (
          <Alert tone="warn">Records are kept for legal and audit reasons. This is not a permanent deletion.</Alert>
        )}
      </ConfirmDialog>

      <AccountHistoryModal user={history} label={history ? label(history) : ''} onClose={() => setHistory(null)} />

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
