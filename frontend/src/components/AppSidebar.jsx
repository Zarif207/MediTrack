import { Link, NavLink } from 'react-router'
import { RiHomeLine } from 'react-icons/ri'
import { useAuth } from '../context/useAuth'
import { visibleSections } from '../config/navigation'
import Brand from './Brand'
import Avatar from './ui/Avatar'
import { ROLE_LABELS } from '../config/navigation'
import { sectionCount, useNotifications } from '../context/useNotifications'
import CountBadge from './notifications/CountBadge'

function NavItem({ to, label, icon: Icon, end, onNavigate, unread }) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `group flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[13.5px] transition-colors active:bg-ink-100 touch:min-h-11 touch:gap-3 touch:text-[15px] ${
          isActive
            ? 'bg-pine-50 font-medium text-pine-800'
            : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon aria-hidden size={17} className={isActive ? 'text-pine-600' : 'text-ink-400 group-hover:text-ink-600'} />
          <span className="truncate">{label}</span>
          <CountBadge count={unread} className="ml-auto" />
        </>
      )}
    </NavLink>
  )
}

export default function AppSidebar({ onNavigate }) {
  const auth = useAuth()
  const { counts } = useNotifications()
  const sections = visibleSections(auth)
  const name = auth.profile?.display_name || auth.user?.displayName || auth.user?.email?.split('@')[0] || 'Account'

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center px-4">
        <Brand to="/dashboard" />
      </div>
      <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-2.5 pb-6 pt-2">
        {/* Return to the public site, directly above Overview. The session is
            kept: the site header then offers "Open MediTrack" to come back. */}
        <div className="border-b border-ink-100 pb-2.5">
          <Link
            to="/"
            onClick={onNavigate}
            className="group flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[13.5px] text-ink-600 transition-colors hover:bg-ink-50 hover:text-ink-900 active:bg-ink-100 touch:min-h-11 touch:gap-3 touch:text-[15px]"
          >
            <RiHomeLine aria-hidden size={17} className="text-ink-400 group-hover:text-ink-600" />
            Back to home
          </Link>
        </div>
        {sections.map((section) => (
          <div key={section.label ?? 'root'}>
            {section.label && <p className="eyebrow mb-1.5 px-2.5 text-[10.5px]">{section.label}</p>}
            <ul className="space-y-px">
              {section.items.map((item) => (
                <li key={`${section.label}-${item.to}`}>
                  <NavItem {...item} onNavigate={onNavigate} unread={sectionCount(counts, item.to)} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <Link to="/profile" onClick={onNavigate}
        className="flex shrink-0 items-center gap-2.5 border-t border-ink-100 px-4 py-3 pb-safe-3 hover:bg-ink-50 active:bg-ink-100">
        <Avatar src={auth.avatarUrl} name={name} size="md" />
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-ink-900">{name}</span>
          <span className="block truncate text-xs text-ink-500">{ROLE_LABELS[auth.role] ?? auth.role}</span>
        </span>
      </Link>
    </div>
  )
}
