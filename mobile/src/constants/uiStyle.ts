import type { ThemeLayout } from '@famlin/api-client'

// The built-in style the theme draws with (issue #542): 'flat' (today's look),
// later 'bevel', 'gloss', 'glass', 'glossy' (shiny bars and a black tab bar) or 'social' (top tab row, full-width feed blocks). Set in place before any screen module
// loads, like `colors` (see BrandedRoot). Style components (src/components/
// style/) read it to decide what to add on top of the caller's own styles;
// 'flat' adds nothing, so the app looks exactly as it did before themes.
export type UiStyle = 'flat' | 'bevel' | 'gloss' | 'glass' | 'glossy' | 'social'

export const uiStyle: { current: UiStyle } = { current: 'flat' }

// Flat's layout, written out so this module needs no runtime import.
export const DEFAULT_LAYOUT: Readonly<ThemeLayout> = {
  webNav: 'sidebar',
  mobileTabBar: 'bottom',
  webShortcutsColumn: false,
  webComposerCard: false,
}

// Where the menus go, independent of the style's skin (theme layouts): the tab
// bar at the bottom (drawn in the style's own skin), as a top row, or as a
// floating pill. Set in place together with `uiStyle` (see applyThemeTokens),
// from the theme's cached layout; a style without one gets its own defaults,
// so every theme without a `layout` looks exactly as before.
export const uiLayout: { current: ThemeLayout } = { current: { ...DEFAULT_LAYOUT } }

// Safe-area edges for a screen that is a tab of MainTabs. With the tab row at
// the top, that row already pads the status bar (the navigator adds the top
// inset to it), so the screen under it must not pad it a second time. Under
// the floating bar the content runs to the bottom edge, beneath the bar (the
// screen pads its scroll content instead, see useTabBarClearance).
export function tabScreenEdges(): ('top' | 'right' | 'bottom' | 'left')[] | undefined {
  const placement = uiLayout.current.mobileTabBar
  if (placement === 'top') return ['left', 'right', 'bottom']
  if (placement === 'floating') return ['top', 'left', 'right']
  return undefined
}
