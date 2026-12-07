/**
 * /payments/complete — Stripe sends the browser here after Checkout.
 *
 * The URL proves nothing: the page polls the server (which reconciles with
 * Stripe if the webhook is late) every 1.5 s for up to 30 s, and only shows
 * "Payment complete" once the server reports the bill paid.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { RiCheckboxCircleFill } from 'react-icons/ri'
import { paymentsApi } from '../../services/api'
import Button from '../../components/ui/Button'
import Panel from '../../components/ui/Panel'
import Spinner from '../../components/ui/Spinner'
import { Alert } from '../../components/ui/States'
import { PAYMENT_MESSAGES, paymentOutcome } from '../../components/billing/paymentMessages'
import { formatCurrency, formatDateTime } from '../../utils/format'

const POLL_MS = 1500
const TIMEOUT_MS = 30_000
const REDIRECT_MS = 4000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default function PaymentComplete() {
  const [params] = useSearchParams()
  const sessionId = params.get('session_id')
  const navigate = useNavigate()
  const [state, setState] = useState(sessionId ? 'checking' : 'missing')
  const [status, setStatus] = useState(null)
  const [redirecting, setRedirecting] = useState(true)
  const headingRef = useRef(null)

  useEffect(() => {
    if (!sessionId) return undefined
    let cancelled = false
    ;(async () => {
      const deadline = Date.now() + TIMEOUT_MS
      let failures = 0
      while (!cancelled && Date.now() < deadline) {
        try {
          const s = await paymentsApi.sessionStatus(sessionId)
          if (cancelled) return
          failures = 0
          setStatus(s)
          const outcome = paymentOutcome(s)
          if (outcome) { setState(outcome); return }
        } catch (err) {
          // A missing or someone else's session will not appear by waiting.
          if (cancelled) return
          if (err.status === 404 || err.status === 403 || err.status === 422) { setState('error'); return }
          if (++failures >= 3) { setState('error'); return }
        }
        await sleep(POLL_MS)
      }
      if (!cancelled) setState('waiting')
    })()
    return () => { cancelled = true }
  }, [sessionId])

  useEffect(() => { if (state !== 'checking') headingRef.current?.focus() }, [state])

  const billsLink = status ? `/bills?highlight=${status.bill_id}` : '/bills'

  // Paid: go to the bill after a few seconds unless the user does something first.
  useEffect(() => {
    if (state !== 'paid' || !redirecting) return undefined
    const stop = () => setRedirecting(false)
    const timer = setTimeout(() => navigate(billsLink, { replace: true }), REDIRECT_MS)
    window.addEventListener('pointerdown', stop)
    window.addEventListener('keydown', stop)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', stop)
      window.removeEventListener('keydown', stop)
    }
  }, [state, redirecting, billsLink, navigate])

  if (state === 'checking') {
    return (
      <Panel className="mx-auto mt-6 max-w-lg" bodyClassName="flex flex-col items-center gap-4 px-6 py-12 text-center">
        <Spinner size="lg" className="text-pine-600" />
        <div role="status">
          <h1 className="text-lg font-semibold">Confirming your payment…</h1>
          <p className="mt-1 text-sm text-ink-600">Waiting for Stripe to confirm. This usually takes a few seconds.</p>
        </div>
      </Panel>
    )
  }

  if (state === 'paid') {
    return (
      <Panel className="mx-auto mt-2 max-w-lg sm:mt-6" bodyClassName="flex flex-col items-center px-5 py-10 text-center sm:px-6">
        <RiCheckboxCircleFill aria-hidden size={64} className="text-emerald-600" />
        <h1 ref={headingRef} tabIndex={-1} className="mt-3 text-2xl font-semibold focus:outline-none">Payment complete</h1>
        <p className="mt-1 text-sm text-ink-600">Stripe confirmed your payment. Thank you.</p>
        <dl className="mt-6 grid w-full max-w-xs grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-left text-sm">
          <dt className="text-ink-500">Bill</dt><dd className="text-right font-mono">#{status.bill_id}</dd>
          <dt className="text-ink-500">Amount</dt><dd className="text-right font-semibold tabular-nums">{formatCurrency(status.amount)}</dd>
          <dt className="text-ink-500">Paid</dt><dd className="text-right">{formatDateTime(status.paid_at)}</dd>
        </dl>
        <div className="mt-8 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-center">
          <Button to={billsLink}>View my bills</Button>
          <Button variant="secondary" to="/dashboard">Back to dashboard</Button>
        </div>
        <p className="mt-4 text-xs text-ink-500" aria-live="polite">
          {redirecting ? 'Taking you to your bills in a few seconds…' : ' '}
        </p>
      </Panel>
    )
  }

  let alert
  if (state === 'waiting') {
    alert = ['info', 'Payment not confirmed yet', "Stripe received your payment; confirmation is taking a little longer. Please don't pay again."]
  } else if (state === 'missing') {
    alert = ['info', 'No payment to confirm', 'This page is opened by Stripe after a payment. Your bills show every payment.']
  } else {
    alert = PAYMENT_MESSAGES[state] ?? PAYMENT_MESSAGES.error
  }
  const [tone, title, body] = alert
  return (
    <div className="mx-auto mt-6 max-w-lg">
      <h1 ref={headingRef} tabIndex={-1} className="mb-4 text-xl font-semibold focus:outline-none">Payment</h1>
      <Alert tone={tone} title={title}>{body}</Alert>
      <Button className="mt-4 w-full sm:w-auto" variant="secondary" to={billsLink}>Go to my bills</Button>
    </div>
  )
}
