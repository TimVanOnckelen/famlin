import { InitialAvatar } from '@/components/common/InitialAvatar'
import { Badge } from '@famlin/ui/badge'
import { Button } from '@famlin/ui/button'
import { useTranslation } from 'react-i18next'
import type { GroupMember } from '../api/client'
import { Icon } from './Icon'

export function MemberCards({
  members,
  onRemove,
  onToggleRole,
  disabled = false,
}: {
  members: GroupMember[]
  onRemove: (member: GroupMember) => void
  onToggleRole?: (member: GroupMember) => void
  disabled?: boolean
}) {
  const { t, i18n } = useTranslation()
  return (
    <ul className="member-cards">
      {members.map((member) => (
        <li key={member.id} className="member-card">
          <InitialAvatar name={member.name} avatarUrl={member.avatarUrl} />
          <span className="member-card-info">
            <span className="member-card-name">
              {member.name}
              {member.isAdmin && <Badge variant="default">{t('common.admin')}</Badge>}
              {member.role === 'ADMIN' && <Badge variant="secondary">{t('groups.familyAdmin')}</Badge>}
              {!member.hasPassword && <Badge variant="accent">{t('users.table.sso')}</Badge>}
            </span>
            <span className="member-card-sub">
              {member.email} ·{' '}
              {t('groups.joinedOn', { date: new Date(member.joinedAt).toLocaleDateString(i18n.language) })}
            </span>
          </span>
          {onToggleRole && (
            <Button
              variant="secondary"
              size="sm"
              type="button"
              disabled={disabled}
              aria-label={t(member.role === 'ADMIN' ? 'groups.removeFamilyAdmin' : 'groups.makeFamilyAdmin', {
                name: member.name,
              })}
              onClick={() => onToggleRole(member)}
            >
              {t(member.role === 'ADMIN' ? 'groups.demoteAdmin' : 'groups.appointAdmin')}
            </Button>
          )}
          <Button
            variant="destructive"
            size="icon"
            type="button"
            className="icon-button danger member-card-remove"
            aria-label={t('members.removeNamed', { name: member.name })}
            title={t('common.remove')}
            disabled={disabled}
            onClick={() => onRemove(member)}
          >
            <Icon name="x" size={14} />
          </Button>
        </li>
      ))}
    </ul>
  )
}
