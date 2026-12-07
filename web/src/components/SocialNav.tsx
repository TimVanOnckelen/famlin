import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { fetchMyGiftLists, fetchOnThisDay, type Group, type User } from '@famlin/api-client'
import { Avatar } from '@/components/Avatar'

// The Social theme's left link column (issue #542): profile, the tinted
// section links and the family list, which sets the feed's family filter.
// Rendered only while the Social style is active (FeedPage gates it with
// useThemeStyle) and hidden below 1280px by social.css, where the sidebar bar
// and the filter chips cover the same ground. Every entry reuses a callback
// the feed already has, and a link whose target would be empty (gift lists,
// on this day) is left out rather than shown dead.
const GLYPHS: Record<string, ReactNode> = {
  members: (
    <>
      <circle cx="7.5" cy="7" r="3" fill="currentColor" />
      <circle cx="14" cy="8" r="2.4" fill="currentColor" opacity="0.65" />
      <path d="M2 17 A5.5 5.5 0 0 1 13 17 Z M12 17 A4.5 4.5 0 0 1 18.5 17 Z" fill="currentColor" />
    </>
  ),
  photos: (
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="2.5" fill="currentColor" />
      <path d="M4 14 L8 9.5 L11 12.5 L13 10.5 L16 14 Z" fill="#fff" />
    </>
  ),
  favorites: <path d="M10 17 L3 10 A4 4 0 0 1 10 4.5 A4 4 0 0 1 17 10 Z" fill="currentColor" />,
  onThisDay: (
    <>
      <circle cx="10" cy="10" r="7.5" fill="currentColor" />
      <path d="M10 5.5 V10 L13 12" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  wiki: (
    <>
      <path d="M4 3 H14 A2 2 0 0 1 16 5 V17 H6 A2 2 0 0 1 4 15 Z" fill="currentColor" />
      <path d="M4 15 A2 2 0 0 1 6 13 H16" fill="none" stroke="#fff" strokeWidth="1.6" />
    </>
  ),
  gifts: (
    <>
      <rect x="3" y="8" width="14" height="9" rx="1.5" fill="currentColor" />
      <rect x="2.5" y="5.5" width="15" height="3" fill="currentColor" />
      <rect x="9" y="5.5" width="2" height="11.5" fill="#fff" />
    </>
  ),
}

function NavLink({
  tone,
  onClick,
  children,
  glyph,
}: {
  tone: string
  onClick: () => void
  children: ReactNode
  glyph: keyof typeof GLYPHS
}) {
  return (
    <li>
      <button type="button" className="social-nav-link" onClick={onClick}>
        <span className={`social-nav-dot social-nav-dot-${tone}`} aria-hidden>
          <svg width="20" height="20" viewBox="0 0 20 20">
            {GLYPHS[glyph]}
          </svg>
        </span>
        {children}
      </button>
    </li>
  )
}

function familyInitials(name: string): string {
  const words = name.trim().split(/\s+/)
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[1][0] : (words[0]?.[1] ?? ''))).toUpperCase()
}

export function SocialNav({
  user,
  groups,
  selectedGroupIds,
  onOpenProfile,
  onOpenMembers,
  onOpenPhotos,
  onOpenFavorites,
  onOpenWiki,
  onOpenPost,
  onSelectGroup,
}: {
  user: User
  groups: Group[]
  selectedGroupIds: string[]
  onOpenProfile: () => void
  onOpenMembers?: () => void
  onOpenPhotos?: () => void
  onOpenFavorites?: () => void
  onOpenWiki?: () => void
  onOpenPost: (postId: string) => void
  onSelectGroup: (groupId: string) => void
}) {
  const { t } = useTranslation()

  // Same ['gift-lists'] cache entry as the profile's "My gift lists" section,
  // which is where this link goes.
  const giftLists = useQuery({ queryKey: ['gift-lists'], queryFn: fetchMyGiftLists })
  // Same ['onThisDay', groupId] entry as the side panel, which only looks at
  // a single family; the link opens that memory in the detail modal.
  const active = selectedGroupIds.length ? groups.filter((g) => selectedGroupIds.includes(g.id)) : groups
  const memoryGroupId = active.length === 1 ? active[0].id : undefined
  const onThisDay = useQuery({
    queryKey: ['onThisDay', memoryGroupId],
    queryFn: () => fetchOnThisDay(memoryGroupId!),
    enabled: !!memoryGroupId,
  })
  const memory = memoryGroupId ? onThisDay.data?.[0] : undefined

  return (
    <nav className="social-nav" aria-label={t('social.nav.label')}>
      <ul className="social-nav-list">
        <li>
          <button type="button" className="social-nav-link" onClick={onOpenProfile}>
            <span className="social-nav-avatar" aria-hidden>
              <Avatar name={user.name} avatarUrl={user.avatarUrl} size={36} />
            </span>
            {user.name}
          </button>
        </li>
        {onOpenMembers && (
          <NavLink tone="members" glyph="members" onClick={onOpenMembers}>
            {t('social.nav.members')}
          </NavLink>
        )}
        {onOpenPhotos && (
          <NavLink tone="photos" glyph="photos" onClick={onOpenPhotos}>
            {t('tabs.photos')}
          </NavLink>
        )}
        {onOpenFavorites && (
          <NavLink tone="favorites" glyph="favorites" onClick={onOpenFavorites}>
            {t('tabs.favorites')}
          </NavLink>
        )}
        {memory && (
          <NavLink tone="onThisDay" glyph="onThisDay" onClick={() => onOpenPost(memory.id)}>
            {t('social.nav.onThisDay')}
          </NavLink>
        )}
        {onOpenWiki && (
          <NavLink tone="wiki" glyph="wiki" onClick={onOpenWiki}>
            {t('social.nav.wiki')}
          </NavLink>
        )}
        {(giftLists.data?.length ?? 0) > 0 && (
          <NavLink tone="gifts" glyph="gifts" onClick={onOpenProfile}>
            {t('social.nav.giftLists')}
          </NavLink>
        )}
      </ul>

      {groups.length > 0 && (
        <>
          <hr className="social-nav-divider" />
          <h2 className="social-nav-heading">{t('social.nav.families')}</h2>
          <ul className="social-nav-list">
            {groups.map((group, index) => (
              <li key={group.id}>
                <button
                  type="button"
                  className="social-nav-link"
                  onClick={() => onSelectGroup(group.id)}
                  aria-pressed={selectedGroupIds.length === 1 && selectedGroupIds[0] === group.id}
                >
                  <span className={`social-nav-dot social-nav-family social-nav-family-${index % 6}`} aria-hidden>
                    {familyInitials(group.name)}
                  </span>
                  {group.name}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </nav>
  )
}
