import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchServerInfo, resolveUiTheme, type ResolvedTheme, type ThemeLayout, type User } from '@famlin/api-client'
import { WEB_THEME_LEVEL, applyTheme } from '@/utils/theme'

// Draws the theme the member chose (issue #542), or the server default while
// signed out, and returns what was resolved (`fellBack` lets a page explain
// why a chosen theme isn't shown). Shares the server-info cache entry with
// useBranding. Until server-info loads nothing changes: public/theme-boot.js
// already drew the last known theme. Pass `ready: false` while the session
// is still being restored, so a signed-in member's remembered theme isn't
// briefly replaced by the server default.
export function useUiTheme(user: User | null, ready = true): ResolvedTheme | null {
  const { data } = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const themes = data?.themes
  const loaded = data !== undefined
  const userTheme = user?.uiTheme ?? null
  const signedIn = !!user

  const resolved =
    loaded && ready ? resolveUiTheme({ themes, userTheme, platform: 'web', level: WEB_THEME_LEVEL }) : null

  const id = resolved?.id
  const style = resolved?.style
  const hasDark = resolved?.hasDark
  const cssUrl = resolved?.cssUrl
  const layoutKey = resolved ? JSON.stringify(resolved.layout) : undefined
  useEffect(() => {
    if (!id || !style || hasDark === undefined || !layoutKey) return
    applyTheme(
      { id, style, hasDark, fellBack: false, cssUrl, layout: JSON.parse(layoutKey) as ThemeLayout },
      { remember: signedIn }
    )
  }, [id, style, hasDark, cssUrl, layoutKey, signedIn])

  return resolved
}
