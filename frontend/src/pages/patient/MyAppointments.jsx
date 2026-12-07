import { useMemo, useState } from 'react'
import { RiAttachment2, RiCalendarCheckLine, RiCalendarScheduleLine } from 'react-icons/ri'
import { appointmentsApi, doctorsApi } from '../../services/api'
import { optional, useAsync } from '../../hooks/useAsync'
import { usePagedList } from '../../hooks/usePagedList'
import { ListPager } from '../../components/ui/DataTable'
import { useToast } from '../../components/ui/useToast'
import PageHeader from '../../components/ui/PageHeader'
import Panel from '../../components/ui/Panel'
import Button from '../../components/ui/Button'
import StatusBadge from '../../components/ui/StatusBadge'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/States'
import { doctorName, formatDate, formatTime } from '../../utils/format'
import AttachmentList from '../../components/attachments/AttachmentList'

export function AppointmentRow({ appt, doctor, action, children }) {
  const [y, m, d] = appt.appointment_date.split('-').map(Number)
  const day = new Date(y, m - 1, d)
  return (
    <li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:px-5">
      <div className="flex min-w-0 flex-1 gap-3 sm:gap-4">
      <div className="flex w-14 shrink-0 flex-col items-center rounded-md border border-ink-100 py-1.5 text-center">
        <span className="text-[10.5px] font-medium uppercase tracking-wide text-ink-500">
          {day.toLocaleDateString(undefined, { month: 'short' })}
        </span>
        <span className="text-lg font-semibold leading-tight tabular-nums">{d}</span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink-900">
          {doctor ? doctorName(doctor) : `Doctor #${appt.doctor_id}`}
          {doctor && <span className="font-normal text-ink-500"> · {doctor.specialization}</span>}
        </p>
        <p className="mt-0.5 text-[13px] text-ink-600">
          {formatDate(appt.appointment_date, { weekday: 'long' })} at {formatTime(appt.appointment_time)}
        </p>
        {appt.reason && <p className="mt-1 line-clamp-2 text-[13px] text-ink-500">{appt.reason}</p>}
      </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-[4.25rem] sm:justify-end sm:gap-3 sm:pl-0">
        <StatusBadge value={appt.status} />
        {action}
      </div>
      {children && <div className="sm:basis-full sm:pl-[4.5rem]">{children}</div>}
    </li>
  )
}

export default function MyAppointments() {
  const { notify } = useToast()
  // Two server-paged lists: upcoming (soonest first) and past or cancelled (latest first).
  // The server splits them by the clinic's clock, so a page never mixes the two.
  const upcomingList = usePagedList(appointmentsApi.page, { filters: { view: 'upcoming' }, pageSize: 10 })
  const pastList = usePagedList(appointmentsApi.page, { filters: { view: 'history', newest_first: true }, pageSize: 10, param: 'past' })
  const doctorsLoad = useAsync(() => optional(doctorsApi.listAll()), [])
  const doctors = useMemo(() => doctorsLoad.data ?? [], [doctorsLoad.data])
  const loading = upcomingList.loading || pastList.loading
  const error = upcomingList.error ?? pastList.error
  const reload = () => { upcomingList.reload(); pastList.reload() }
  const [cancelTarget, setCancelTarget] = useState(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState(null)
  const [openFiles, setOpenFiles] = useState(() => new Set())
  const toggleFiles = (id) => setOpenFiles((s) => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const filesButton = (a) => (
    <Button size="sm" variant="ghost" icon={RiAttachment2} aria-expanded={openFiles.has(a.appointment_id)}
      onClick={() => toggleFiles(a.appointment_id)}>Files</Button>
  )

  const doctorById = useMemo(() => Object.fromEntries(doctors.map((d) => [d.doctor_id, d])), [doctors])
  const upcoming = upcomingList.rows
  const past = pastList.rows

  async function confirmCancel() {
    setCancelling(true)
    setCancelError(null)
    try {
      await appointmentsApi.cancel(cancelTarget.appointment_id)
      // It moves from Upcoming to Past and cancelled.
      reload()
      setCancelTarget(null)
      notify('Appointment cancelled.')
    } catch (err) {
      setCancelError(err.message)
    } finally {
      setCancelling(false)
    }
  }

  return (
    <>
      <PageHeader
        title="My appointments"
        description="Bookings made from this account, plus any visits the clinic has scheduled for you."
        actions={<Button icon={RiCalendarScheduleLine} to="/patient/book-appointment">Book appointment</Button>}
      />
      {loading ? <Panel><LoadingState rows={3} /></Panel> : error ? (
        <Panel><ErrorState error={error} onRetry={reload} /></Panel>
      ) : (
        <div className="space-y-6">
          <Panel title="Upcoming">
            {upcoming.length ? (
              <>
              <ul className="divide-y divide-ink-100">
                {upcoming.map((a) => (
                  <AppointmentRow key={a.appointment_id} appt={a} doctor={doctorById[a.doctor_id]}
                    action={<>
                      {filesButton(a)}
                      <Button size="sm" variant="secondary" onClick={() => { setCancelError(null); setCancelTarget(a) }}>Cancel</Button>
                    </>}>
                    {openFiles.has(a.appointment_id) && <AttachmentList appointmentId={a.appointment_id} canRemove />}
                  </AppointmentRow>
                ))}
              </ul>
              <ListPager {...upcomingList.table} />
              </>
            ) : (
              <EmptyState icon={RiCalendarCheckLine} title="No upcoming appointments"
                description="When you book a visit it will appear here."
                action={<Button size="sm" to="/patient/book-appointment">Book appointment</Button>} />
            )}
          </Panel>
          {pastList.total > 0 && (
            <Panel title="Past and cancelled">
              <ul className="divide-y divide-ink-100">
                {past.map((a) => (
                  <AppointmentRow key={a.appointment_id} appt={a} doctor={doctorById[a.doctor_id]} action={filesButton(a)}>
                    {openFiles.has(a.appointment_id) && <AttachmentList appointmentId={a.appointment_id} />}
                  </AppointmentRow>
                ))}
              </ul>
              <ListPager {...pastList.table} />
            </Panel>
          )}
        </div>
      )}
      <ConfirmDialog
        open={!!cancelTarget}
        onClose={() => setCancelTarget(null)}
        onConfirm={confirmCancel}
        title="Cancel this appointment?"
        message={cancelTarget ? `Your visit on ${formatDate(cancelTarget.appointment_date, { weekday: 'long' })} at ${formatTime(cancelTarget.appointment_time)} will be cancelled and the time released.` : ''}
        confirmLabel="Cancel appointment"
        danger
        loading={cancelling}
        error={cancelError}
      />
    </>
  )
}
