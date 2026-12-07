import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { RiArrowDownSLine, RiLogoutBoxRLine, RiUser3Line } from 'react-icons/ri'
import { useAuth } from '../context/useAuth'
import { ROLE_LABELS } from '../config/navigation'
import Avatar from './ui/Avatar'
import HeaderPopover from './ui/HeaderPopover'

const item = 'flex w-full items-center gap-2.5 px-3.5 py-2 text-sm text-ink-700 hover:bg-ink-50 active:bg-ink-100 touch:min-h-12 touch:gap-3 touch:px-5 touch:text-[15px]'

export default function AccountMenu() {
  const { user, profile, signOut, avatarUrl } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const navigate = useNavigate()

  const name = profile?.display_name || user?.displayName || user?.email?.split('@')[0] || 'Account'

  async function handleSignOut() {
    setOpen(false)
    // Leave the protected area first; otherwise the route guard reacts to the
    // signed-out state and sends the user to the sign-in page instead of home.
    navigate('/', { replace: true })
    await signOut()
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${name}`}
        className="flex items-center gap-2 rounded-md py-1 pl-1 pr-1.5 hover:bg-ink-100 active:bg-ink-200 touch:min-h-11 touch:min-w-11 touch:justify-center touch:gap-1"
      >
        <Avatar src={avatarUrl} name={name} />
        <span className="hidden max-w-[10rem] truncate text-[13px] font-medium text-ink-800 sm:block">{name}</span>
        <RiArrowDownSLine aria-hidden size={16} className="hidden text-ink-400 sm:block" />
      </button>
      <HeaderPopover open={open} onClose={() => setOpen(false)} anchorRef={ref} label="Account" data-sheet="account" className="w-60 py-1.5">
        <div className="border-b border-ink-100 px-3.5 pb-2.5 pt-1.5 touch:px-5 touch:pb-3">
          <p className="truncate text-sm font-medium text-ink-900">{name}</p>
          {user?.email && <p className="truncate text-xs text-ink-500">{user.email}</p>}
          {profile?.role && <p className="mt-1.5 text-xs text-ink-600">{ROLE_LABELS[profile.role] ?? profile.role}</p>}
        </div>
        <div role="menu" aria-label="Account" className="py-1">
          <Link role="menuitem" to="/profile" onClick={() => setOpen(false)} className={item}>
            <RiUser3Line aria-hidden size={17} /> My profile
          </Link>
          <button role="menuitem" type="button" onClick={handleSignOut} className={item}>
            <RiLogoutBoxRLine aria-hidden size={17} /> Sign out
          </button>
        </div>
      </HeaderPopover>
    </div>
  )
}
