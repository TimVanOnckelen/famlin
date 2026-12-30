import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fetchServerInfo, notificationLanguageToSync, updateMe, type User } from '@famlin/api-client'

// Tells the server which language this member reads Famlin in, once, when
// they have none stored yet: notifications (push, email, ntfy and the in-app
// list) are then written in it instead of the server's default. A language
// picked later on the profile page is sent from there.
export function useNotificationLanguageSync(user: User) {
  const { i18n } = useTranslation()
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const sent = useRef(false)
  const language = notificationLanguageToSync(serverInfo.data, user, i18n.language)
  useEffect(() => {
    if (!language || sent.current) return
    sent.current = true
    // Best effort: without it notifications simply stay in the default language.
    updateMe({ language }).catch(() => {})
  }, [language])
}
