import { useSyncExternalStore } from 'react'
import type { ThemeLayout } from '@famlin/api-client'
import { getThemeLayout, subscribeThemeLayout } from '@/utils/theme'

// Where the theme puts the menus (top bar or sidebar, the shortcuts column,
// the composer card), independent of its style: the resolved layout drawn on
// <html> right now (see utils/theme.ts). Lets a component mount markup only a
// layout needs. Follows live theme changes.
export function useThemeLayout(): ThemeLayout {
  return useSyncExternalStore(subscribeThemeLayout, getThemeLayout, getThemeLayout)
}
