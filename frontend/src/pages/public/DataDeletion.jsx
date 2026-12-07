import { Link } from 'react-router'
import LegalPage from './LegalPage'
import { PRIVACY_PATH, SUPPORT_EMAIL } from '../../config/legal'

const SECTIONS = [
  {
    heading: 'Ask us to delete your data',
    body: (
      <ol className="list-decimal space-y-1.5 pl-5">
        <li>Email <a className="link" href={`mailto:${SUPPORT_EMAIL}?subject=Delete%20my%20MediTrack%20account`}>{SUPPORT_EMAIL}</a> from the email address on your MediTrack account, with the subject “Delete my MediTrack account”.</li>
        <li>If your account has no email address (some Facebook accounts), tell us the name on the account and how you sign in. We may ask you to confirm it is yours.</li>
        <li>We delete your account and personal data within 30 days and email you when it is done.</li>
      </ol>
    ),
  },
  {
    heading: 'What we keep',
    body: <p>Some medical and billing records must be kept by law for a set period. We keep only those records, only for as long as required, and then delete them.</p>,
  },
  {
    heading: 'Removing the app from Facebook',
    body: <p>If you signed in with Facebook, you can also remove MediTrack’s access yourself: in Facebook, go to <strong>Settings &amp; privacy → Settings → Apps and Websites</strong>, find MediTrack and choose <strong>Remove</strong>. This stops Facebook sharing your details with us. To delete what we already hold, email us as above.</p>,
  },
  {
    heading: 'Removing the app from Google',
    body: <p>If you signed in with Google, go to your Google Account → <strong>Security → Third-party apps &amp; services</strong>, find MediTrack and remove its access.</p>,
  },
  {
    heading: 'More information',
    body: <p>See our <Link className="link" to={PRIVACY_PATH}>Privacy Policy</Link>.</p>,
  },
]

export default function DataDeletion() {
  return (
    <LegalPage eyebrow="Legal" title="User Data Deletion Instructions" sections={SECTIONS}
      intro="How to have your MediTrack account and personal data deleted." />
  )
}
