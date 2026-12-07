import { Link } from 'react-router'
import LegalPage from './LegalPage'
import { DATA_DELETION_PATH, SUPPORT_EMAIL } from '../../config/legal'

const Mail = () => <a className="link" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>

const SECTIONS = [
  {
    heading: 'What we collect',
    body: (
      <ul className="list-disc space-y-1.5 pl-5">
        <li>Your name and email address, and your profile photo if you sign in with Google or Facebook.</li>
        <li>The patient details you enter, such as date of birth, phone number, address and NID or birth certificate number.</li>
        <li>What the clinic records while caring for you: appointments, medical records, prescriptions and bills.</li>
      </ul>
    ),
  },
  {
    heading: 'How sign-in works',
    body: (
      <>
        <p>Sign-in is handled by Firebase Authentication, a Google service. If you use Google or Facebook, they confirm who you are and share your name, email address and profile photo with us. We never see your Google or Facebook password.</p>
        <p>We do not post anything to your Google or Facebook account.</p>
      </>
    ),
  },
  {
    heading: 'How we use it',
    body: (
      <>
        <p>We use your information only to run MediTrack: booking and managing appointments, keeping your records, prescriptions and bills, and contacting you about them.</p>
        <p>Patients see only their own information. Clinic staff see only what their role needs.</p>
      </>
    ),
  },
  {
    heading: 'Sharing',
    body: <p>We do not sell your data or use it for advertising. We share it only with the services that run the app (sign-in, hosting, database and card payments), and only as far as they need to.</p>,
  },
  {
    heading: 'Deleting your data',
    body: <p>You can ask us to delete your account and personal data at any time. See <Link className="link" to={DATA_DELETION_PATH}>how to request deletion</Link>.</p>,
  },
  {
    heading: 'Contact',
    body: <p>Questions about this policy: <Mail />.</p>,
  },
]

export default function Privacy() {
  return (
    <LegalPage eyebrow="Legal" title="Privacy Policy" sections={SECTIONS}
      intro="What MediTrack collects, why, and what you can ask us to do with it." />
  )
}
