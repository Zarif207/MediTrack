/** Human-readable messages for Firebase Auth error codes. */
const MESSAGES = {
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/invalid-credential': 'The email or password is incorrect.',
  'auth/wrong-password': 'The email or password is incorrect.',
  'auth/user-not-found': 'The email or password is incorrect.',
  // Disabled in Firebase = blocked by an administrator (MediTrack disables it when suspending or removing).
  'auth/user-disabled': 'Your account has been suspended. Please contact the hospital.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes or reset your password.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
  'auth/email-already-in-use': 'An account with this email already exists. Try signing in.',
  'auth/weak-password': 'Choose a stronger password (at least 8 characters).',
  'auth/operation-not-allowed': 'This sign-in method is not enabled. Try another way to sign in.',
  'auth/account-exists-with-different-credential':
    'An account with this email already exists. Sign in the way you did before to link this method.',
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
  'auth/unauthorized-domain': "This domain isn't authorised for sign-in yet.",
  'auth/credential-already-in-use': 'That account is already linked to a different MediTrack sign-in.',
  'auth/provider-already-linked': 'This sign-in method is already linked to your account.',
}

export function authErrorMessage(err) {
  return MESSAGES[err?.code] ?? err?.message?.replace(/^Firebase: /, '') ?? 'Something went wrong. Please try again.'
}
