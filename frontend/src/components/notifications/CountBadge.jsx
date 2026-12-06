import { badgeLabel } from '../../context/useNotifications'

/** Small unread-count pill. Renders nothing at 0. */
export default function CountBadge({ count, className = '' }) {
  if (!count) return null
  return (
    <span aria-label={`${count} unread`}
      className={`inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-pine-600 px-1.5 text-[11px] font-semibold leading-5 text-white tabular-nums ${className}`}>
      {badgeLabel(count)}
    </span>
  )
}
