import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { notificationLanguageToSync } from '@famlin/api-client'

import { updateMe } from '@/api/auth'
import { useServerInfo } from '@/hooks/useServerInfo'
import { useAuthStore } from '@/stores/authStore'

// Tells the server which language this member reads Famlin in, once, when
// they have none stored yet: notifications are then written in it instead of
// the server's default. A language picked later on the profile screen is
// sent from there.
export function useNotificationLanguageSync() {
  const { i18n } = useTranslation()
  const user = useAuthStore((s) => s.user)
  const { data: serverInfo } = useServerInfo()
  const sent = useRef(false)
  const language = notificationLanguageToSync(serverInfo, user, i18n.language)
  useEffect(() => {
    if (!language || sent.current) return
    sent.current = true
    // Best effort (offline, older server): notifications stay in the default language.
    updateMe({ language }).catch(() => {})
  }, [language])
}
