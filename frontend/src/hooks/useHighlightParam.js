import { useSearchParams } from 'react-router'

/** The record id a link asked to highlight: ?highlight=<id>, or ?bill=<id> from older payment links. */
export function useHighlightParam() {
  const [params] = useSearchParams()
  const raw = params.get('highlight') ?? params.get('bill')
  return raw && /^[0-9]+$/.test(raw) ? raw : null
}
