/**
 * Patient file form rules shared by staff (Patients.jsx) and patients
 * completing their own profile (components/patient/PatientFileSection.jsx). They mirror
 * app/schemas/patient.py on the server.
 */
import { identityErrors } from './identity'
import { todayISO } from './format'

export const GENDERS = ['Female', 'Male', 'Other', 'Prefer not to say']
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
export const PHONE = /^\+?[0-9()\-.\s]{6,20}$/

/**
 * Field errors for a patient form. Blood group is required for new files and
 * cannot be cleared once recorded; files created before it was required may
 * still be saved without one. The NID / birth certificate rule applies on
 * create, and on edit only when the date of birth or a number changes.
 */
export function validatePatient(v, { requireBloodGroup, checkIdentity }) {
  const e = checkIdentity ? identityErrors(v) : {}
  if (!v.first_name.trim()) e.first_name = 'Enter a first name.'
  if (!v.last_name.trim()) e.last_name = 'Enter a last name.'
  if (!v.date_of_birth) e.date_of_birth = 'Enter a date of birth.'
  else if (v.date_of_birth > todayISO()) e.date_of_birth = 'Date of birth cannot be in the future.'
  if (!v.gender) e.gender = 'Choose an option.'
  if (requireBloodGroup && !v.blood_group) e.blood_group = 'Choose a blood group.'
  if (!PHONE.test(v.phone.trim())) e.phone = 'Enter a phone number (digits, spaces, + - ( ) only).'
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) e.email = 'Enter a valid email address.'
  if (v.emergency_contact && !PHONE.test(v.emergency_contact.trim())) e.emergency_contact = 'Enter a phone number.'
  return e
}
