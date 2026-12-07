/**
 * DataTable — paginated table.
 *
 * Client mode (default): `rows` is the whole list; the table pages through it.
 * Server mode (pass `total`): `rows` is one page from the server and is shown
 * as is. `page` (1-based), `pageSize` and `onPageChange(page)` drive the pager,
 * and `refreshing` dims the current rows while the next page loads.
 *
 * columns: [{ key, header, render?(row), align?: 'right', className?, primary?: bool,
 *            hideOnMobile?: bool, badge?: bool, hideBelow?: 'lg' | 'xl' }]
 * On screens narrower than `md` each row renders as a card: the primary column
 * is the heading, a `badge` column (e.g. status) sits beside it, the others are
 * label/value pairs that wrap rather than truncate, and the row actions get a
 * row of full-size touch buttons. With `onRowClick` the whole card is the tap
 * target. `hideOnMobile` leaves a column out of the cards.
 *
 * Tablets (768–1279px: the drawer at 768, the sidebar at 1024) have about
 * 720px for the table, so low-priority columns can drop out with `hideBelow`
 * ('xl' = shown from 1280px). They are still in the row's detail view.
 *
 * highlightKey (optional): the rowKey of a row to bring into view and flash
 * once, e.g. the bill a payment return page sent the user to.
 */
import { useEffect, useRef, useState } from 'react'
import { RiArrowLeftDoubleLine, RiArrowLeftSLine, RiArrowRightDoubleLine, RiArrowRightSLine } from 'react-icons/ri'
import { EmptyState, ErrorState, LoadingState } from './States'

const PAGE_SIZE = 25

function cell(col, row) {
  return col.render ? col.render(row) : (row[col.key] ?? '—')
}

const pagerButton = 'inline-flex items-center justify-center rounded-md p-1.5 hover:bg-ink-100 active:bg-ink-200 disabled:pointer-events-none disabled:opacity-40 touch:h-11 touch:w-11'
const HIDE_BELOW = { lg: 'hidden lg:table-cell', xl: 'hidden xl:table-cell' }

/** "Showing 26–50 of 312" with first / previous / next / last. `page` is 0-based here. */
function Pager({ page, pageSize, total, onChange, busy }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize && page === 0) return null
  const from = Math.min(total, page * pageSize + 1)
  const to = Math.min(total, (page + 1) * pageSize)
  const go = (p) => onChange(Math.min(pages - 1, Math.max(0, p)))
  const first = page <= 0
  const last = page >= pages - 1
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t border-ink-100 px-4 py-2.5 text-xs text-ink-500 min-[420px]:justify-between sm:px-5 touch:py-1.5">
      <span aria-live="polite">
        Showing <span className="tabular-nums">{from}–{to}</span> of <span className="tabular-nums">{total.toLocaleString()}</span>
      </span>
      <div className="flex items-center gap-0.5" aria-busy={busy || undefined}>
        <button type="button" onClick={() => go(0)} disabled={first} aria-label="First page" className={pagerButton}>
          <RiArrowLeftDoubleLine aria-hidden size={18} />
        </button>
        <button type="button" onClick={() => go(page - 1)} disabled={first} aria-label="Previous page" className={pagerButton}>
          <RiArrowLeftSLine aria-hidden size={18} />
        </button>
        <span className="px-1.5 tabular-nums" aria-label={`Page ${page + 1} of ${pages}`}>{page + 1} / {pages}</span>
        <button type="button" onClick={() => go(page + 1)} disabled={last} aria-label="Next page" className={pagerButton}>
          <RiArrowRightSLine aria-hidden size={18} />
        </button>
        <button type="button" onClick={() => go(pages - 1)} disabled={last} aria-label="Last page" className={pagerButton}>
          <RiArrowRightDoubleLine aria-hidden size={18} />
        </button>
      </div>
    </nav>
  )
}

/**
 * The same pager for card lists that are not tables (1-based `page`). Spread a
 * usePagedList `table` into it.
 */
export function ListPager({ page, pageSize, total, onPageChange, refreshing }) {
  return <Pager page={Math.max(0, page - 1)} pageSize={pageSize} total={total} busy={refreshing}
    onChange={(p) => onPageChange(p + 1)} />
}

export default function DataTable({
  columns, rows, rowKey, loading, error, onRetry, empty, actions, onRowClick, caption, highlightKey,
  total, page: serverPage, pageSize: serverPageSize, onPageChange, refreshing = false,
}) {
  const server = total != null
  const pageSize = server ? (serverPageSize ?? PAGE_SIZE) : PAGE_SIZE
  const [clientPage, setClientPage] = useState(0)
  const page = server ? Math.max(0, (serverPage ?? 1) - 1) : clientPage
  const setPage = server ? (p) => onPageChange?.(p + 1) : setClientPage
  const count = server ? total : (rows?.length ?? 0)
  const pages = Math.max(1, Math.ceil(count / pageSize))
  useEffect(() => { if (!server && clientPage > pages - 1) setClientPage(0) }, [server, clientPage, pages])

  const rootRef = useRef(null)
  const flashKey = highlightKey == null || highlightKey === '' ? null : String(highlightKey)
  const flashIndex = flashKey && !loading ? (rows ?? []).findIndex((r) => String(rowKey(r)) === flashKey) : -1
  // Client mode: open the page that holds the highlighted row. Server mode: the
  // row is flashed only when it is on the current page. Then scroll whichever
  // layout is showing.
  useEffect(() => { if (!server && flashIndex >= 0) setClientPage(Math.floor(flashIndex / PAGE_SIZE)) }, [server, flashIndex])
  useEffect(() => {
    if (flashIndex < 0 || !rootRef.current) return
    const el = [...rootRef.current.querySelectorAll(`[data-row-key="${CSS.escape(flashKey)}"]`)]
      .find((n) => n.offsetParent !== null)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [flashIndex, flashKey, page])
  const flash = (row) => (flashKey && String(rowKey(row)) === flashKey ? 'row-flash' : '')

  if (loading && !(server && rows?.length)) return <LoadingState rows={6} label="Loading records" />
  if (error) return <ErrorState error={error} onRetry={onRetry} />
  if (!rows?.length) {
    // A page past the end (e.g. after deleting its last row): offer a way back.
    if (server && total > 0) {
      return (
        <div>
          <EmptyState title="No rows on this page" />
          <Pager page={page} pageSize={pageSize} total={total} onChange={setPage} busy={refreshing} />
        </div>
      )
    }
    return empty ?? <EmptyState title="Nothing here yet" />
  }

  const visible = server ? rows : rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const dim = server && (refreshing || loading)
  const primary = columns.find((c) => c.primary) ?? columns[0]
  const badges = columns.filter((c) => c !== primary && c.badge && !c.hideOnMobile)
  const secondary = columns.filter((c) => c !== primary && !c.badge && !c.hideOnMobile)
  const hide = (c) => HIDE_BELOW[c.hideBelow] ?? ''

  return (
    <div ref={rootRef} aria-busy={dim || undefined}>
      {/* Desktop / tablet table */}
      <div className={`hidden overflow-x-auto transition-opacity md:block ${dim ? 'opacity-60' : ''}`}>
        <table className="w-full text-left text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="border-b border-ink-100">
              {columns.map((c) => (
                <th key={c.key} scope="col"
                  className={`whitespace-nowrap px-4 py-2.5 text-xs font-medium text-ink-500 first:pl-5 last:pr-5 ${c.align === 'right' ? 'text-right' : ''} ${hide(c)}`}>
                  {c.header}
                </th>
              ))}
              {actions && <th scope="col" className="px-4 py-2.5 pr-5 text-right text-xs font-medium text-ink-500"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {visible.map((row) => (
              <tr key={rowKey(row)} data-row-key={rowKey(row)}
                className={`align-top ${onRowClick ? 'cursor-pointer hover:bg-ink-50' : ''} ${flash(row)}`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}>
                {columns.map((c) => (
                  <td key={c.key} className={`px-4 py-3 first:pl-5 last:pr-5 ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${hide(c)} ${c.className ?? ''}`}>
                    {cell(c, row)}
                  </td>
                ))}
                {actions && (
                  <td className="px-4 py-2 pr-5" onClick={(e) => e.stopPropagation()}>
                    <div className="flex justify-end gap-0.5">{actions(row)}</div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phone cards */}
      <ul className={`divide-y divide-ink-100 transition-opacity md:hidden ${dim ? 'opacity-60' : ''}`}>
        {visible.map((row) => (
          <li key={rowKey(row)} data-row-key={rowKey(row)}
            className={`relative px-4 py-3.5 ${onRowClick ? 'active:bg-ink-50' : ''} ${flash(row)}`}>
            <div className="flex items-start justify-between gap-3">
              {onRowClick ? (
                // The title button stretches over the whole card, so any tap on it opens the row.
                <button type="button" onClick={() => onRowClick(row)}
                  className="min-w-0 text-left text-[15px] font-medium leading-snug text-ink-900 [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-pine-500">
                  {cell(primary, row)}
                </button>
              ) : (
                <div className="min-w-0 text-[15px] font-medium leading-snug text-ink-900 [overflow-wrap:anywhere]">{cell(primary, row)}</div>
              )}
              {badges.length > 0 && (
                <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
                  {badges.map((c) => <div key={c.key} aria-label={c.header}>{cell(c, row)}</div>)}
                </div>
              )}
            </div>
            {secondary.length > 0 && (
              <dl className="pointer-events-none mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 [&_a]:pointer-events-auto [&_a]:relative [&_button]:pointer-events-auto [&_button]:relative [&_select]:pointer-events-auto [&_select]:relative">
                {secondary.map((c) => (
                  <div key={c.key} className="min-w-0">
                    <dt className="text-xs text-ink-500">{c.header}</dt>
                    <dd className="text-sm text-ink-800 [overflow-wrap:anywhere]">{cell(c, row)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {actions && (
              <div className="relative -mb-1.5 -mr-2 mt-2 flex flex-wrap justify-end gap-1">{actions(row)}</div>
            )}
          </li>
        ))}
      </ul>

      <Pager page={page} pageSize={pageSize} total={count} onChange={setPage} busy={dim} />
    </div>
  )
}
