import type { NavLink } from '@famlin/api-client'
import { Icon, isIconName } from '@/components/Icon'

// One admin-configured link (issue #582). "browser" links open in a new tab;
// "app" links replace the current one.
export function NavLinkAnchor({
  link,
  className,
  labelClassName,
  iconSize = 20,
}: {
  link: NavLink
  className: string
  labelClassName: string
  iconSize?: number
}) {
  const external = link.openIn === 'browser'
  return (
    <a
      className={className}
      href={link.url}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
      aria-label={link.label}
      title={link.label}
    >
      <Icon name={isIconName(link.icon) ? link.icon : 'external-link'} size={iconSize} />
      <span className={labelClassName}>{link.label}</span>
    </a>
  )
}
