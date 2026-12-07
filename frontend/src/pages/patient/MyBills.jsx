import { useState } from 'react'
import { RiBillLine } from 'react-icons/ri'
import { billsApi } from '../../services/api'
import { useAsync } from '../../hooks/useAsync'
import { usePagedList } from '../../hooks/usePagedList'
import PageHeader from '../../components/ui/PageHeader'
import Panel from '../../components/ui/Panel'
import DataTable from '../../components/ui/DataTable'
import StatusBadge from '../../components/ui/StatusBadge'
import { EmptyState } from '../../components/ui/States'
import { formatCurrency, formatDate } from '../../utils/format'
import { PendingPayments } from '../../components/billing/BillingGroups'
import PaymentReturnNotice from '../../components/billing/PaymentReturnNotice'
import { useHighlightParam } from '../../hooks/useHighlightParam'
import PayButton from '../../components/billing/PayButton'
import { Alert } from '../../components/ui/States'

export default function MyBills() {
  const list = usePagedList(billsApi.page, { filters: { newest_first: true } })
  // Totals and the pending list cover every bill, not just this page.
  const extras = useAsync(() => Promise.all([billsApi.totals(), billsApi.summary()]), [list.queryKey])
  const [totals, summary] = extras.data ?? [null, null]
  const reload = list.reload
  const [payError, setPayError] = useState(null)
  const highlight = useHighlightParam()

  return (
    <>
      <PageHeader title="Bills" description="Charges for your visits and their payment status." />
      <PaymentReturnNotice onConfirmed={reload} />
      {totals && totals.count > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-ink-100 bg-surface px-4 py-3.5">
            <p className="text-xs text-ink-500">Outstanding</p>
            <p className="mt-1 text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">{formatCurrency(totals.pending)}</p>
          </div>
          <div className="rounded-lg border border-ink-100 bg-surface px-4 py-3.5">
            <p className="text-xs text-ink-500">Bills on record</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{totals.count}</p>
          </div>
        </div>
      )}
      {summary && summary.pending.length > 0 && (
        <div className="mb-6">
          <PendingPayments summary={summary} canPay showPatient={false} title="Awaiting payment" />
        </div>
      )}
      {payError && <div className="mb-4"><Alert onDismiss={() => setPayError(null)}>{payError}</Alert></div>}
      <Panel title="Payment history">
        <DataTable
          caption="Your bills"
          {...list.table}
          rowKey={(b) => b.bill_id} highlightKey={highlight}
          actions={summary ? (b) => (b.payment_status === 'pending'
            ? <PayButton billId={b.bill_id} enabled={summary.online_payment_enabled} onError={setPayError} />
            : null) : undefined}
          empty={<EmptyState icon={RiBillLine} title="No bills yet" description="Bills issued for your visits will appear here." />}
          columns={[
            { key: 'bill_id', header: 'Bill', primary: true, render: (b) => <span className="font-mono text-[13px]">#{b.bill_id}</span> },
            { key: 'issued_at', header: 'Issued', render: (b) => formatDate(b.issued_at) },
            { key: 'appointment_id', header: 'Visit', render: (b) => `Appointment #${b.appointment_id}` },
            { key: 'status', header: 'Status', render: (b) => <StatusBadge type="payment" value={b.payment_status} /> },
            { key: 'paid_at', header: 'Paid', render: (b) => (b.paid_at ? formatDate(b.paid_at) : '—') },
            { key: 'amount', header: 'Amount', align: 'right', render: (b) => <span className="font-medium">{formatCurrency(b.amount)}</span> },
          ]}
        />
      </Panel>
    </>
  )
}
