/**
 * The patient's own patient file, shown on /profile (id="patient-file").
 *
 * Before the file exists: the one-time profile form (POST /patients/me). It
 * creates the file, links it to this account, and unlocks booking. Afterwards:
 * the file, with contact details editable (PATCH /patients/me). Name and date
 * of birth are changed by staff; blood group, NID and birth certificate can be
 * filled in only while empty.
 *
 * CreateProfileForm is also used by Book appointment when the patient has no file.
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { RiCalendarScheduleLine, RiPencilLine, RiUserHeartLine } from 'react-icons/ri'
import { patientsApi } from '../../services/api'
import { useAsync } from '../../hooks/useAsync'
import { blankToNull, useForm } from '../../hooks/useForm'
import { useAuth } from '../../context/useAuth'
import { useToast } from '../ui/useToast'
import Panel from '../ui/Panel'
import Button from '../ui/Button'
import DetailList from '../ui/DetailList'
import { FieldGrid, Input, Select, Textarea } from '../ui/Field'
import { Alert, ErrorState, LoadingState } from '../ui/States'
import { calcAge, formatDate, todayISO } from '../../utils/format'
import { BIRTH_CERT_PATTERN, NID_PATTERN, ageGroup, maskIdNumber } from '../../utils/identity'
import { BLOOD_GROUPS, GENDERS, PHONE, validatePatient } from '../../utils/patientForm'

const EMPTY = {
  first_name: '', last_name: '', date_of_birth: '', gender: '', phone: '',
  address: '', blood_group: '', emergency_contact: '', nid: '', birth_certificate_no: '',
}

function initialFromName(displayName) {
  const [first = '', ...rest] = (displayName ?? '').trim().split(/\s+/)
  return { ...EMPTY, first_name: first, last_name: rest.join(' ') }
}

/** Number fields with their hint, shown for the age group of `dob`. */
function IdentityInput({ group, form }) {
  if (group === 'adult') {
    return <Input label="NID" required inputMode="numeric" autoComplete="off" maxLength={17}
      hint="National ID: 10, 13 or 17 digits" {...form.bind('nid')} />
  }
  if (group === 'child') {
    return <Input label="Birth certificate number" required inputMode="numeric" autoComplete="off" maxLength={17}
      hint="17 digits (patients under 18)" {...form.bind('birth_certificate_no')} />
  }
  return null
}

/**
 * The one-time profile form. Also shown on Book appointment when the patient
 * has no file yet. `onCreated(patient)` runs after the account is refreshed.
 */
export function CreateProfileForm({ onCreated, submitLabel = 'Save profile' }) {
  const { profile, refreshProfile } = useAuth()
  const form = useForm(initialFromName(profile?.display_name))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const lastGroup = useRef(null)
  const group = ageGroup(form.values.date_of_birth)

  function changeDob(e) {
    const next = e.target.value
    form.set('date_of_birth', next)
    const g = ageGroup(next)
    if (!g) return
    // Crossing 18 hides one number field: clear it so a stale value is not sent.
    if (lastGroup.current && g !== lastGroup.current) form.set(g === 'adult' ? 'birth_certificate_no' : 'nid', '')
    lastGroup.current = g
  }

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    const errs = validatePatient(form.values, { requireBloodGroup: true, checkIdentity: true })
    form.setErrors(errs)
    if (Object.keys(errs).length) return
    const body = blankToNull(form.values)
    for (const k of ['nid', 'birth_certificate_no']) body[k] = body[k]?.trim() || null
    setBusy(true)
    setError(null)
    try {
      const patient = await patientsApi.createMe(body)
      await refreshProfile()
      onCreated?.(patient)
    } catch (err) {
      setError(form.applyServerErrors(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FieldGrid>
        <Input label="First name" required maxLength={50} autoComplete="given-name" {...form.bind('first_name')} />
        <Input label="Last name" required maxLength={50} autoComplete="family-name" {...form.bind('last_name')} />
        <Input label="Date of birth" type="date" required max={todayISO()} autoComplete="bday"
          {...form.bind('date_of_birth')} onChange={changeDob} />
        <IdentityInput group={group} form={form} />
        <Select label="Gender" required {...form.bind('gender')}>
          <option value="">Select…</option>
          {GENDERS.map((g) => <option key={g}>{g}</option>)}
        </Select>
        <Input label="Phone" type="tel" required maxLength={20} autoComplete="tel" {...form.bind('phone')} />
        <Select label="Blood group" required {...form.bind('blood_group')}>
          <option value="">Select…</option>
          {BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}
        </Select>
        <Input label="Emergency contact" type="tel" maxLength={20} autoComplete="off" hint="Optional phone number" {...form.bind('emergency_contact')} />
      </FieldGrid>
      <Textarea label="Address" maxLength={500} hint="Optional" autoComplete="street-address" {...form.bind('address')} />
      <p className="text-xs text-ink-500">
        Check your name and date of birth carefully: after saving, only the clinic can change them.
      </p>
      {error && <Alert>{error}</Alert>}
      <Button type="submit" loading={busy}>{submitLabel}</Button>
    </form>
  )
}

export function EditOwnProfile({ patient, onSaved }) {
  const { notify } = useToast()
  const missingBlood = !patient.blood_group
  const group = ageGroup(patient.date_of_birth)
  const missingNid = group === 'adult' && !patient.nid
  const missingBc = group === 'child' && !patient.birth_certificate_no
  const initial = {
    phone: patient.phone ?? '', address: patient.address ?? '', emergency_contact: patient.emergency_contact ?? '',
    blood_group: '', nid: '', birth_certificate_no: '',
  }
  const form = useForm(initial)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  function validate(v) {
    const e = {}
    if (!PHONE.test(v.phone.trim())) e.phone = 'Enter a phone number (digits, spaces, + - ( ) only).'
    if (v.emergency_contact && !PHONE.test(v.emergency_contact.trim())) e.emergency_contact = 'Enter a phone number.'
    if (missingNid && v.nid.trim() && !NID_PATTERN.test(v.nid.trim())) e.nid = 'NID must be 10, 13 or 17 digits (numbers only).'
    if (missingBc && v.birth_certificate_no.trim() && !BIRTH_CERT_PATTERN.test(v.birth_certificate_no.trim())) {
      e.birth_certificate_no = 'Birth certificate number must be exactly 17 digits (numbers only).'
    }
    return e
  }

  async function save(e) {
    e.preventDefault()
    const errs = validate(form.values)
    form.setErrors(errs)
    if (Object.keys(errs).length) return
    const body = blankToNull({ phone: form.values.phone, address: form.values.address, emergency_contact: form.values.emergency_contact })
    if (missingBlood && form.values.blood_group) body.blood_group = form.values.blood_group
    if (missingNid && form.values.nid.trim()) body.nid = form.values.nid.trim()
    if (missingBc && form.values.birth_certificate_no.trim()) body.birth_certificate_no = form.values.birth_certificate_no.trim()
    setBusy(true)
    setError(null)
    try {
      await patientsApi.updateMe(body)
      notify('Profile updated.')
      setEditing(false)
      onSaved()
    } catch (err) {
      setError(form.applyServerErrors(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Panel title="Your details" description="To correct your name or date of birth, ask reception.">
        <div className="px-4 py-2 sm:px-5">
          <DetailList items={[
            ['Name', `${patient.first_name} ${patient.last_name}`],
            ['Date of birth', `${formatDate(patient.date_of_birth)} (age ${calcAge(patient.date_of_birth)})`],
            ['Gender', patient.gender],
            group === 'adult' && ['NID', patient.nid ? maskIdNumber(patient.nid) : null],
            ['Birth certificate number', patient.birth_certificate_no ? maskIdNumber(patient.birth_certificate_no) : null],
            ['Blood group', patient.blood_group],
            ['Patient number', <span className="font-mono text-[13px]">#{patient.patient_id}</span>],
          ]} />
        </div>
      </Panel>

      <Panel title="Contact details"
        actions={!editing && <Button size="sm" variant="secondary" icon={RiPencilLine}
          onClick={() => { form.reset(initial); setError(null); setEditing(true) }}>Edit</Button>}>
        {editing ? (
          <form onSubmit={save} noValidate className="space-y-4 p-4 sm:p-5">
            <Input label="Phone" type="tel" required maxLength={20} autoComplete="tel" {...form.bind('phone')} />
            <Input label="Emergency contact" type="tel" maxLength={20} autoComplete="off" hint="Optional phone number" {...form.bind('emergency_contact')} />
            <Textarea label="Address" maxLength={500} autoComplete="street-address" {...form.bind('address')} />
            {missingBlood && (
              <Select label="Blood group" hint="Once saved, only the clinic can change it." {...form.bind('blood_group')}>
                <option value="">Not recorded</option>
                {BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}
              </Select>
            )}
            {missingNid && <Input label="NID" inputMode="numeric" autoComplete="off" maxLength={17}
              hint="10, 13 or 17 digits. Once saved, only the clinic can change it." {...form.bind('nid')} />}
            {missingBc && <Input label="Birth certificate number" inputMode="numeric" autoComplete="off" maxLength={17}
              hint="17 digits. Once saved, only the clinic can change it." {...form.bind('birth_certificate_no')} />}
            {error && <Alert>{error}</Alert>}
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>Save changes</Button>
              <Button variant="secondary" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="px-4 py-2 sm:px-5">
            <DetailList items={[
              ['Phone', patient.phone],
              ['Emergency contact', patient.emergency_contact],
              ['Address', patient.address],
            ]} />
          </div>
        )}
      </Panel>
    </div>
  )
}

export const PATIENT_FILE_ID = 'patient-file'

/** The patient-file part of /profile. Scrolls into view when the URL ends in #patient-file. */
export default function PatientFileSection() {
  const { profile } = useAuth()
  const { notify } = useToast()
  const { hash } = useLocation()
  const ref = useRef(null)
  const hasFile = profile?.patient_id != null
  const file = useAsync(() => (hasFile ? patientsApi.me() : Promise.resolve(null)), [hasFile])
  const ready = !file.loading

  useEffect(() => {
    if (hash !== `#${PATIENT_FILE_ID}` || !ready) return undefined
    const frame = requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [hash, ready])

  let content
  if (!hasFile) {
    content = (
      <Panel title="Complete your patient file"
        description="We need a few details once to open your patient file. After that you can book appointments."
        bodyClassName="p-4 sm:p-6">
        <CreateProfileForm submitLabel="Save my patient file"
          onCreated={() => notify('Patient file saved. You can now book appointments.')} />
      </Panel>
    )
  } else if (file.loading) {
    content = <Panel><LoadingState /></Panel>
  } else if (file.error) {
    content = <Panel><ErrorState error={file.error} onRetry={file.reload} title="Your patient file could not be loaded" /></Panel>
  } else if (file.data) {
    content = <EditOwnProfile patient={file.data} onSaved={file.reload} />
  } else {
    content = <Panel><p className="flex items-center gap-2 p-5 text-sm text-ink-600"><RiUserHeartLine aria-hidden />No patient file found.</p></Panel>
  }

  return (
    <section id={PATIENT_FILE_ID} ref={ref} aria-labelledby="patient-file-heading" className="scroll-mt-20 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="patient-file-heading" className="text-base font-semibold">Patient file</h2>
          <p className="text-sm text-ink-500">Your record at the clinic.</p>
        </div>
        {hasFile && <Button size="sm" variant="secondary" icon={RiCalendarScheduleLine} to="/patient/book-appointment">Book appointment</Button>}
      </div>
      {content}
    </section>
  )
}
