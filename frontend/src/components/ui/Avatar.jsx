/** A round profile picture, or the person's initials when there is none. */
import { initials } from '../../utils/format'

const SIZES = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-7 w-7 text-[11px]',
  md: 'h-9 w-9 text-xs',
  xl: 'h-20 w-20 text-xl',
}

export default function Avatar({ src, name, size = 'sm', className = '' }) {
  const cls = `${SIZES[size]} shrink-0 overflow-hidden rounded-full ${className}`
  if (src) return <img src={src} alt="" className={`${cls} object-cover`} />
  return (
    <span aria-hidden className={`${cls} flex items-center justify-center bg-ink-800 font-semibold text-white`}>
      {initials(name)}
    </span>
  )
}
