import { useTranslation } from 'react-i18next'
import type { User } from '@famlin/api-client'
import { Avatar } from '@/components/Avatar'

export type SocialComposerType = 'MILESTONE' | 'POLL'

// The Social theme's "What's new?" card at the top of the feed (issue #542).
// Pure shortcut into the existing composer: the pill opens it, the action row
// opens it with a post type preselected. FeedPage mounts it only while the
// Social style is active.
export function SocialComposer({ user, onOpen }: { user: User; onOpen: (type?: SocialComposerType) => void }) {
  const { t } = useTranslation()
  const firstName = user.name.trim().split(/\s+/)[0] ?? user.name

  return (
    <section className="social-composer" aria-label={t('social.composer.label')}>
      <div className="social-composer-top">
        <span aria-hidden>
          <Avatar name={user.name} avatarUrl={user.avatarUrl} size={40} />
        </span>
        <button type="button" className="social-composer-pill" onClick={() => onOpen()}>
          {t('social.composer.prompt', { name: firstName })}
        </button>
      </div>
      <div className="social-composer-actions">
        <button type="button" className="social-composer-action" onClick={() => onOpen()}>
          <svg width="22" height="22" viewBox="0 0 20 20" aria-hidden>
            <rect x="2.5" y="4" width="15" height="12" rx="2.5" className="social-composer-photo" />
            <path d="M4 14 L8 9.5 L11 12.5 L13 10.5 L16 14 Z" fill="#fff" />
          </svg>
          {t('social.composer.photo')}
        </button>
        <button type="button" className="social-composer-action" onClick={() => onOpen('MILESTONE')}>
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
            <path
              d="M11 2 L13.4 7.8 L19.6 8.2 L14.9 12.3 L16.4 18.4 L11 15.1 L5.6 18.4 L7.1 12.3 L2.4 8.2 L8.6 7.8 Z"
              className="social-composer-milestone"
            />
          </svg>
          {t('social.composer.milestone')}
        </button>
        <button type="button" className="social-composer-action" onClick={() => onOpen('POLL')}>
          <svg width="22" height="22" viewBox="0 0 20 20" aria-hidden>
            <g className="social-composer-poll">
              <rect x="3" y="11" width="3" height="6" rx="1" />
              <rect x="8.5" y="6" width="3" height="11" rx="1" />
              <rect x="14" y="3" width="3" height="14" rx="1" />
            </g>
          </svg>
          {t('social.composer.poll')}
        </button>
      </div>
    </section>
  )
}
