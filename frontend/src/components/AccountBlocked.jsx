/**
 * Shown instead of the whole app when the server says this account has been
 * blocked or removed by an administrator (403 account_suspended /
 * account_removed). Nothing behind it keeps making requests, so there is no
 * retry loop; Sign out is the only way on.
 */
import Button from './ui/Button'
import { FullPageMessage } from './FullPage'
import { SUPPORT_EMAIL } from '../config/legal'

export default function AccountBlocked({ code, message, onSignOut, signingOut }) {
  const removed = code === 'account_removed'
  return (
    <FullPageMessage
      title={removed ? 'This account has been removed' : 'Your account is suspended'}
      body={
        <>
          <span className="block">{message}</span>
          <span className="mt-3 block">
            If you think this is a mistake, contact the hospital at{' '}
            <a className="link" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
          </span>
        </>
      }
      actions={<Button onClick={onSignOut} loading={signingOut}>Sign out</Button>}
    />
  )
}
