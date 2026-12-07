/** Payment return wording and status mapping, shared by PaymentReturnNotice and /payments/complete. */

/** Shared with the /payments/complete page so both say the same thing. */
export const PAYMENT_MESSAGES = {
  failed: ['error', 'Payment did not go through', 'Nothing was charged. The bill is still pending; you can try again.'],
  review: ['warn', 'Payment needs review', 'This bill had already been paid or changed. The clinic will review the payment and refund it if needed.'],
  error: ['error', 'Could not check the payment', 'We could not reach the server to confirm this payment. Refresh the page in a moment.'],
}

/** Maps a session status from the API to 'paid' | 'failed' | 'review', or null while still open. */
export function paymentOutcome(s) {
  if (s.bill_status === 'paid' && s.payment_status === 'paid') return 'paid'
  if (['failed', 'expired'].includes(s.payment_status)) return 'failed'
  if (['duplicate', 'needs_review'].includes(s.payment_status)) return 'review'
  return null
}
