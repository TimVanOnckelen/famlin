import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import './SidebarMenu.css'

type SidebarMenuProps = {
  id?: string
  label: string
  className?: string
  header?: ReactNode
  children: ReactNode
  actions?: ReactNode
  footer?: ReactNode
}

// Both placements share the panel, grouped list and footer. Only AppShell
// opts into the global navigation layout (rail, top bar, drawer, etc.).
export function SidebarMenu({ id, label, className = '', header, children, actions, footer }: SidebarMenuProps) {
  return (
    <nav id={id} aria-label={label} className={`sidebar-panel ${className}`}>
      {header}
      <ul className="sidebar-nav">{children}</ul>
      {actions}
      {footer && <div className="sidebar-footer">{footer}</div>}
    </nav>
  )
}

type SidebarMenuItemProps = {
  label: string
  icon: IconName
  active: boolean
  onClick?: () => void
  controls?: string
  title?: string
  badge?: boolean
  className?: string
}

export function SidebarMenuItem({
  label,
  icon,
  active,
  onClick,
  controls,
  title,
  badge,
  className,
}: SidebarMenuItemProps) {
  return (
    <li className={className}>
      <button
        type="button"
        className={`sidebar-item${active ? ' sidebar-item-active' : ''}`}
        onClick={onClick}
        aria-current={active ? 'page' : undefined}
        aria-controls={controls}
        aria-label={label}
        title={title}
      >
        <Icon name={icon} size={20} />
        <span className="sidebar-label">{label}</span>
        {badge && <span className="sidebar-item-badge" aria-hidden />}
      </button>
    </li>
  )
}
