import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { DEFAULT_PAGE_SIZE } from '../services/api'
import { useDebounced } from './useDebounced'

/**
 * One server-paged list: `fetchPage({ page, pageSize, q, ...filters })` must
 * resolve to { rows, total } (e.g. patientsApi.page).
 *
 * - The page number lives in the URL (?page=3, or ?<param>= when a screen has
 *   two lists), so reload, back and shared links keep it.
 * - `search` is debounced and sent as `q`; empty filters are left out.
 * - Changing the search or any filter goes back to page 1.
 * - The previous rows stay on screen while the next page loads (`refreshing`).
 * - reload() after create / edit / delete. If the current page ends up past the
 *   last one (its last row was deleted), it moves to the last page.
 *
 * Spread `table` into <DataTable>.
 */
export function usePagedList(fetchPage, { search = '', filters = {}, pageSize = DEFAULT_PAGE_SIZE, param = 'page', enabled = true } = {}) {
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number.parseInt(params.get(param) ?? '1', 10) || 1)

  const setPage = useCallback((next, { replace = false } = {}) => {
    setParams((prev) => {
      const out = new URLSearchParams(prev)
      if (next <= 1) out.delete(param)
      else out.set(param, String(next))
      return out
    }, { replace })
  }, [setParams, param])

  const q = useDebounced(search.trim(), 300)
  // Stable key for the filters, so a new object each render does not refetch.
  const filtersKey = JSON.stringify(filters)
  const query = useMemo(() => {
    const all = { q, ...JSON.parse(filtersKey) }
    const clean = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== '' && v != null && v !== false))
    return { clean, key: JSON.stringify(clean) }
  }, [q, filtersKey])

  const [state, setState] = useState({ rows: [], total: 0, loaded: false, loading: true, error: null })
  const [nonce, setNonce] = useState(0)
  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const callId = useRef(0)
  const lastKey = useRef(query.key)
  const fetchRef = useRef(fetchPage)
  useEffect(() => { fetchRef.current = fetchPage })

  useEffect(() => {
    if (!enabled) return undefined
    if (lastKey.current !== query.key) {
      lastKey.current = query.key
      if (page !== 1) {
        setPage(1, { replace: true })
        return undefined // the page change runs this effect again
      }
    }
    const id = ++callId.current
    setState((s) => ({ ...s, loading: true, error: null }))
    fetchRef.current({ page, pageSize, ...query.clean })
      .then(({ rows, total }) => {
        if (id !== callId.current) return
        setState({ rows, total, loaded: true, loading: false, error: null })
        const lastPage = Math.max(1, Math.ceil(total / pageSize))
        if (!rows.length && page > lastPage) setPage(lastPage, { replace: true })
      })
      .catch((error) => {
        if (id === callId.current) setState((s) => ({ ...s, loading: false, error }))
      })
    const calls = callId
    return () => { calls.current++ }
  }, [enabled, query.key, query.clean, page, pageSize, nonce, setPage])

  const initial = !state.loaded
  return {
    rows: state.rows,
    total: state.total,
    page,
    pageSize,
    setPage,
    /** True until the first page has arrived. */
    loading: state.loading && initial,
    /** True while a later page or a reload is on its way (old rows stay visible). */
    refreshing: state.loading && !initial,
    error: state.error,
    reload,
    /** The filters actually sent (debounced q, empty values dropped), and a key that changes with them or a reload. */
    query: query.clean,
    queryKey: `${query.key}#${nonce}`,
    /** Replace one row in place, e.g. after an edit that should not refetch. */
    setRows: (update) => setState((s) => ({ ...s, rows: typeof update === 'function' ? update(s.rows) : update })),
    table: {
      rows: state.rows,
      total: state.total,
      page,
      pageSize,
      onPageChange: setPage,
      loading: state.loading && initial,
      refreshing: state.loading && !initial,
      error: state.error,
      onRetry: reload,
    },
  }
}
