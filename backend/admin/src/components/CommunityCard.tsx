import { SectionCard } from '@famlin/ui/common/section-card'
import { Button } from '@famlin/ui/button'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from './Icon'

export const FAMLIN_REPO_URL = 'https://github.com/TimVanOnckelen/famlin'
export const FAMLIN_DISCUSSIONS_URL = `${FAMLIN_REPO_URL}/discussions`

// Only ask once the instance is actually in use, so a fresh install's
// dashboard stays about setting up rather than about the project.
export const COMMUNITY_CARD_MIN_POSTS = 20

const DISMISS_KEY = 'famlin_admin_community_dismissed'

function isDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * A dismissible invitation to star the project or join its Discussions.
 * Plain outbound links: nothing is sent anywhere unless the admin clicks.
 */
export function CommunityCard({ postCount }: { postCount: number }) {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = useState(isDismissed)

  if (dismissed || postCount < COMMUNITY_CARD_MIN_POSTS) return null

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // Storage unavailable: hide it for this visit only.
    }
    setDismissed(true)
  }

  return (
    <SectionCard title={t('community.title')} icon={<Icon name="heart" size={20} />}>
      <p className="mt-0 text-sm text-muted-foreground">{t('community.body')}</p>
      <div className="wizard-actions">
        <Button nativeButton={false} render={<a href={FAMLIN_REPO_URL} target="_blank" rel="noreferrer" />}>
          <Icon name="star" size={14} />
          {t('community.star')}
        </Button>
        <Button
          variant="secondary"
          nativeButton={false}
          render={<a href={FAMLIN_DISCUSSIONS_URL} target="_blank" rel="noreferrer" />}
        >
          <Icon name="message-circle" size={14} />
          {t('community.discuss')}
        </Button>
        <Button variant="ghost" type="button" onClick={dismiss}>
          {t('community.dismiss')}
        </Button>
      </div>
    </SectionCard>
  )
}
