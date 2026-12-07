/**
 * Patient self-booking — /patient/book-appointment
 *
 * Patients complete their own profile once (which creates their patient file)
 * before booking; until then this page shows that form. The server stores the
 * booking against the signed-in account and its file. Slots come from
 * GET /doctors/{id}/availability, which returns times only.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { RiCheckLine, RiStethoscopeLine } from 'react-icons/ri'
import { appointmentsApi, departmentsApi, doctorsApi, patientsApi } from '../../services/api'
import { useAuth } from '../../context/useAuth'
import { CreateProfileForm } from '../../components/patient/PatientFileSection'
import FilePicker from '../../components/attachments/FilePicker'
import UploadProgress from '../../components/attachments/UploadProgress'
import { ATTACHMENTS_PER_APPOINTMENT } from '../../utils/files'
import { useAsync } from '../../hooks/useAsync'
import PageHeader from '../../components/ui/PageHeader'
import Panel from '../../components/ui/Panel'
import Button from '../../components/ui/Button'
import { Input, Select, Textarea } from '../../components/ui/Field'
import { Alert, EmptyState, ErrorState, LoadingState } from '../../components/ui/States'
import DetailList from '../../components/ui/DetailList'
import { doctorName, formatDate, formatTime, sentenceCase, todayISO } from '../../utils/format'
import { BIRTH_CERT_PATTERN, NID_PATTERN, ageGroup, maskIdNumber } from '../../utils/identity'

const MAX_DAYS_AHEAD = 180
const REASON_MAX = 1000
// Open times are re-checked quietly while the page is open.
const AVAILABILITY_REFRESH_MS = 30_000

function StepLabel({ n, children }) {
  return (
    <h2 className="flex items-center gap-2.5 text-sm font-semibold">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-[11px] font-semibold text-white">{n}</span>
      {children}
    </h2>
  )
}

function SlotGrid({ doctorId, date, value, onChange, refreshKey }) {
  const { data, loading, error, reload, setData } = useAsync(
    () => (doctorId && date ? doctorsApi.availability(doctorId, date) : Promise.resolve(null)),
    [doctorId, date, refreshKey],
  )

  // Background refresh without the loading state, so the grid doesn't flicker.
  useEffect(() => {
    if (!doctorId || !date) return undefined
    const timer = setInterval(() => {
      doctorsApi.availability(doctorId, date).then(setData).catch(() => {})
    }, AVAILABILITY_REFRESH_MS)
    return () => clearInterval(timer)
  }, [doctorId, date, setData])

  // A selected time that someone else has just taken is deselected.
  useEffect(() => {
    if (value && data && !data.available.includes(value)) onChange('')
  }, [data, value, onChange])

  if (!doctorId || !date) return <p className="text-sm text-ink-500">Choose a doctor and date to see open times.</p>
  if (loading) return <LoadingState label="Checking open times" />
  if (error) return <ErrorState error={error} onRetry={reload} title="Open times could not be loaded" />

  const available = new Set(data.available)
  const all = [...data.available, ...data.unavailable].sort()
  if (!data.available.length) {
    return <p className="rounded-md bg-ink-50 px-3 py-3 text-sm text-ink-600">No open times on this date. Try another day.</p>
  }
  return (
    <div role="radiogroup" aria-label="Available times" className="grid grid-cols-3 gap-2 min-[480px]:grid-cols-4 lg:grid-cols-6 touch:gap-2.5">
      {all.map((slot) => {
        const free = available.has(slot)
        const selected = value === slot
        return (
          <button
            key={slot}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={!free}
            onClick={() => onChange(slot)}
            className={`h-9 rounded-md border text-[13px] tabular-nums transition-colors touch:h-11 touch:text-[15px] ${
              selected
                ? 'border-pine-700 bg-pine-700 font-medium text-white'
                : free
                  ? 'border-ink-200 bg-surface text-ink-800 hover:border-pine-400 hover:bg-pine-50 active:bg-pine-100'
                  : 'cursor-not-allowed border-transparent bg-ink-50 text-ink-300 line-through'
            }`}
          >
            {formatTime(slot)}
          </button>
        )
      })}
    </div>
  )
}

export default function BookAppointment() {
  const { profile } = useAuth()
  if (profile?.patient_id == null) {
    return (
      <>
        <PageHeader title="Book an appointment"
          description="First, complete your profile. We ask for these details once, to open your patient file." />
        <Panel className="max-w-3xl" title="Complete your profile" bodyClassName="p-4 sm:p-6">
          {/* Once saved, the refreshed account has a file and the booking form appears. */}
          <CreateProfileForm submitLabel="Save and continue" />
        </Panel>
      </>
    )
  }
  return <BookingForm />
}

/**
 * The document the patient's age requires, and whether their file already has
 * it. Mirrors the server: NID from 18, birth certificate number under 18.
 */
function requiredDocument(file) {
  if (!file) return null
  const adult = ageGroup(file.date_of_birth) === 'adult'
  const field = adult ? 'nid' : 'birth_certificate_no'
  return {
    field,
    label: adult ? 'NID' : 'Birth certificate number',
    hint: adult ? 'National ID: 10, 13 or 17 digits' : '17 digits',
    pattern: adult ? NID_PATTERN : BIRTH_CERT_PATTERN,
    invalid: adult ? 'NID must be 10, 13 or 17 digits (numbers only).'
      : 'Birth certificate number must be exactly 17 digits (numbers only).',
    saved: file[field],
  }
}

function BookingForm() {
  const lookups = useAsync(
    () => Promise.all([doctorsApi.listAll(), departmentsApi.listAll(), patientsApi.me()]), [])
  const [doctors, departments, myFile] = lookups.data ?? [[], [], null]
  const doc = requiredDocument(myFile)
  const [docNumber, setDocNumber] = useState('')
  const [docError, setDocError] = useState(null)

  const [dept, setDept] = useState('')
  const [doctorId, setDoctorId] = useState('')
  const [date, setDate] = useState('')
  const [slot, setSlot] = useState('')
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [booked, setBooked] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [slotTaken, setSlotTaken] = useState(null)
  const [files, setFiles] = useState([])
  const [uploads, setUploads] = useState([]) // files being sent to the booked appointment
  const slotsRef = useRef(null)

  const deptName = useMemo(() => Object.fromEntries(departments.map((d) => [d.department_id, d.department_name])), [departments])
  const shownDoctors = dept ? doctors.filter((d) => String(d.department_id) === dept) : doctors
  const doctor = doctors.find((d) => String(d.doctor_id) === doctorId)

  useEffect(() => { setSlot(''); setSlotTaken(null) }, [doctorId, date])

  async function submit(e) {
    e.preventDefault()
    if (!doctorId || !date || !slot || submitting) return
    const needsDoc = doc && !doc.saved
    if (needsDoc) {
      const value = docNumber.trim()
      const problem = !value ? `Enter your ${doc.label === 'NID' ? 'NID' : 'birth certificate number'} to book.`
        : !doc.pattern.test(value) ? doc.invalid : null
      setDocError(problem)
      if (problem) return
    }
    setSubmitting(true)
    setError(null)
    setSlotTaken(null)
    try {
      const appt = await appointmentsApi.book({
        doctor_id: Number(doctorId),
        appointment_date: date,
        appointment_time: slot.slice(0, 5),
        reason: reason.trim() || null,
        ...(needsDoc ? { [doc.field]: docNumber.trim() } : {}),
      })
      setUploads(files)
      setBooked(appt)
      if (needsDoc) lookups.reload()
    } catch (err) {
      if (err.status === 409 && err.code === 'slot_taken') {
        // Keep everything else the patient entered; only the time must change.
        setSlotTaken(err.message)
        setSlot('')
        setRefreshKey((k) => k + 1)
        slotsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      } else if (needsDoc && err.status === 422 && err.fieldErrors?.[doc.field]) {
        setDocError(err.fieldErrors[doc.field])
      } else if (needsDoc && err.status === 409 && /NID|birth certificate/.test(err.message)) {
        setDocError(err.message)
      } else {
        setError(err)
      }
    } finally {
      setSubmitting(false)
    }
  }

  function reset() {
    setBooked(null); setDoctorId(''); setDate(''); setSlot(''); setReason(''); setError(null); setSlotTaken(null)
    setDocNumber(''); setDocError(null); setFiles([]); setUploads([])
  }

  if (booked) {
    return (
      <div className="mx-auto max-w-lg py-6">
        <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-full bg-pine-50 text-pine-700">
          <RiCheckLine aria-hidden size={22} />
        </div>
        <h1 className="text-xl font-semibold">Your appointment is booked</h1>
        <p className="mt-1 text-sm text-ink-600">It is saved to your account and listed under My appointments.</p>
        <Panel className="mt-6" bodyClassName="px-5 py-2">
          <DetailList items={[
            ['Doctor', doctor ? `${doctorName(doctor)} · ${doctor.specialization}` : `#${booked.doctor_id}`],
            ['Date', formatDate(booked.appointment_date, { weekday: 'long' })],
            ['Time', formatTime(booked.appointment_time)],
            ['Reason', booked.reason],
            ['Reference', <span className="font-mono text-[13px]">#{booked.appointment_id}</span>],
          ]} />
        </Panel>
        {uploads.length > 0 && (
          <div className="mt-6 space-y-2">
            <h2 className="text-sm font-semibold">Your files</h2>
            <UploadProgress appointmentId={booked.appointment_id} files={uploads} />
            <p className="text-xs text-ink-500">Your booking is confirmed even if a file fails to upload.</p>
          </div>
        )}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button to="/appointments">View my appointments</Button>
          <Button variant="secondary" onClick={reset}>Book another</Button>
        </div>
      </div>
    )
  }

  return (
    <>
      <PageHeader
        title="Book an appointment"
        description="Pick a doctor, a day and an open time. You can cancel from My appointments before the visit."
      />

      {lookups.loading ? <LoadingState /> : lookups.error ? (
        <ErrorState error={lookups.error} onRetry={lookups.reload} title="Doctors could not be loaded" />
      ) : !doctors.length ? (
        <Panel><EmptyState icon={RiStethoscopeLine} title="No doctors are available for booking yet" /></Panel>
      ) : (
        <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-6">
            <Panel bodyClassName="space-y-4 p-4 sm:p-5">
              <StepLabel n={1}>Choose a doctor</StepLabel>
              <Select label="Department" value={dept} onChange={(e) => { setDept(e.target.value); setDoctorId('') }}>
                <option value="">All departments</option>
                {departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.department_name}</option>)}
              </Select>
              <fieldset>
                <legend className="sr-only">Doctor</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {shownDoctors.map((d) => {
                    const checked = doctorId === String(d.doctor_id)
                    return (
                      <label key={d.doctor_id}
                        className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 transition-colors touch:min-h-14 touch:py-3 ${
                          checked ? 'border-pine-600 bg-pine-50' : 'border-ink-200 hover:border-ink-300'}`}>
                        <input type="radio" name="doctor" value={d.doctor_id} checked={checked}
                          onChange={(e) => setDoctorId(e.target.value)} className="mt-1 h-4 w-4 shrink-0 accent-pine-700 touch:mt-0.5 touch:h-5 touch:w-5" />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-ink-900">{doctorName(d)}</span>
                          <span className="block text-xs text-ink-500">
                            {sentenceCase(d.specialization)}
                            {deptName[d.department_id] && deptName[d.department_id].toLowerCase() !== d.specialization.toLowerCase()
                              ? ` · ${deptName[d.department_id]}` : ''}
                          </span>
                        </span>
                      </label>
                    )
                  })}
                </div>
                {!shownDoctors.length && <p className="text-sm text-ink-500">No doctors in this department.</p>}
              </fieldset>
            </Panel>

            <Panel bodyClassName="space-y-4 p-4 sm:p-5">
              <StepLabel n={2}>Pick a date and time</StepLabel>
              <Input label="Date" type="date" required value={date} min={todayISO()} max={todayISO(MAX_DAYS_AHEAD)}
                onChange={(e) => setDate(e.target.value)} className="sm:max-w-xs" />
              <div ref={slotsRef} className="scroll-mt-24 space-y-3">
                {slotTaken && (
                  <Alert tone="warn" title="That time is no longer available" onDismiss={() => setSlotTaken(null)}>
                    {slotTaken}
                  </Alert>
                )}
                <SlotGrid doctorId={doctorId} date={date} value={slot}
                  onChange={(t) => { setSlot(t); if (t) setSlotTaken(null) }} refreshKey={refreshKey} />
              </div>
            </Panel>

            <Panel bodyClassName="space-y-4 p-4 sm:p-5">
              <StepLabel n={3}>Reason for the visit</StepLabel>
              <Textarea label="What would you like to discuss?" value={reason} maxLength={REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
                hint={`Optional. Shared with the clinic only. ${reason.length}/${REASON_MAX}`} />
            </Panel>

            <Panel bodyClassName="space-y-4 p-4 sm:p-5">
              <StepLabel n={4}>Previous medical files (optional)</StepLabel>
              <p className="text-sm text-ink-600">
                Reports, prescriptions or scans the doctor should see. Only you, your doctor and the clinic&rsquo;s
                administrators can open them.
              </p>
              <FilePicker files={files} onChange={setFiles} max={ATTACHMENTS_PER_APPOINTMENT} />
            </Panel>

            {doc && (
              <Panel bodyClassName="space-y-4 p-4 sm:p-5">
                <StepLabel n={5}>Identity document</StepLabel>
                {doc.saved ? (
                  <p className="text-sm text-ink-700">
                    {doc.label} <span className="font-mono tabular-nums">{maskIdNumber(doc.saved)}</span>
                    <span className="text-ink-500">, saved in your profile.</span>
                  </p>
                ) : (
                  <Input label={doc.label} required inputMode="numeric" autoComplete="off" maxLength={17}
                    value={docNumber} error={docError} className="sm:max-w-xs"
                    onChange={(e) => { setDocNumber(e.target.value); setDocError(null) }}
                    hint={`${doc.hint}. Saved to your profile with this booking; after that only the clinic can change it.`} />
                )}
              </Panel>
            )}
          </div>

          {/* Phones and tablets: the summary and Confirm stay on screen in a bar at the bottom. */}
          <div className="sticky bottom-0 z-10 -mx-4 border-t border-ink-100 bg-surface/95 px-4 pt-3 pb-safe-3 shadow-[0_-8px_24px_-12px_rgb(24_27_24/0.18)] backdrop-blur-sm sm:-mx-6 sm:px-6 lg:hidden">
            {error && <div className="mb-3"><Alert>{error.message}</Alert></div>}
            <div className="flex items-center gap-3">
              <p className="min-w-0 flex-1 text-sm leading-snug" aria-live="polite">
                {doctor && date && slot ? (
                  <>
                    <span className="block truncate font-medium text-ink-900">{doctorName(doctor)}</span>
                    <span className="block truncate text-ink-600">{formatDate(date, { weekday: 'short' })} · {formatTime(slot)}</span>
                  </>
                ) : (
                  <span className="text-ink-600">{!doctorId ? 'Choose a doctor' : !date ? 'Pick a date' : 'Pick an open time'} to continue</span>
                )}
              </p>
              <Button type="submit" size="lg" className="shrink-0" loading={submitting} disabled={!doctorId || !date || !slot}>
                Confirm<span className="hidden min-[400px]:inline">&nbsp;booking</span>
              </Button>
            </div>
          </div>

          <aside className="hidden lg:sticky lg:top-20 lg:block lg:self-start">
            <Panel title="Summary" bodyClassName="space-y-4 p-4">
              <DetailList items={[
                ['Doctor', doctor ? doctorName(doctor) : null],
                ['Date', date ? formatDate(date, { weekday: 'short' }) : null],
                ['Time', slot ? formatTime(slot) : null],
              ]} />
              {error && <Alert>{error.message}</Alert>}
              <Button type="submit" className="w-full" size="lg" loading={submitting} disabled={!doctorId || !date || !slot}>
                Confirm booking
              </Button>
            </Panel>
          </aside>
        </form>
      )}
    </>
  )
}
