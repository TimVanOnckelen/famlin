// Theme layouts (issue #542, server feature `themeLayouts`). A file of its own
// with no imports, so the backend's test can pin its copy of the defaults
// against this one without pulling in the HTTP client.

// Where a theme puts the menus, independent of how they look (the style).
// A theme package may set any of these; what it leaves out comes from its
// style (STYLE_LAYOUT_DEFAULTS), so a theme without a `layout` looks exactly
// as its style always did.
// Every webNav value, in the order they were added (sidebar/topbar first).
export const WEB_NAV_VALUES = ['sidebar', 'topbar', 'dock', 'rail', 'header', 'drawer'] as const
export type WebNav = (typeof WEB_NAV_VALUES)[number]

export interface ThemeLayout {
  // Web, wide screens: the left sidebar, a top bar, a floating dock of icons
  // at the bottom, a slim icon-only rail, a centred header with a slide-out
  // menu, or only a menu button with a slide-out menu. On narrow screens a top
  // bar also moves the bottom tab bar to the top. A client that doesn't know
  // a value draws the style's default (resolveThemeLayout ignores it).
  webNav: WebNav
  // Mobile app: the tab bar at the bottom (drawn in the style's own skin),
  // as a row at the top, or as a floating pill.
  mobileTabBar: 'bottom' | 'top' | 'floating'
  // Web feed, wide screens: a left column of shortcuts (members, photos,
  // favorites, ...) and the families.
  webShortcutsColumn: boolean
  // Web feed: an inline "What's on your mind?" composer card above the posts.
  webComposerCard: boolean
}

export const THEME_LAYOUT_KEYS = ['webNav', 'mobileTabBar', 'webShortcutsColumn', 'webComposerCard'] as const

export const FLAT_LAYOUT: ThemeLayout = {
  webNav: 'sidebar',
  mobileTabBar: 'bottom',
  webShortcutsColumn: false,
  webComposerCard: false,
}

// Each style's layout when a theme sets none. Keep in step with the
// backend's copy in backend/src/services/themes.ts (pinned by a test).
export const STYLE_LAYOUT_DEFAULTS: Record<string, ThemeLayout> = {
  flat: FLAT_LAYOUT,
  social: { webNav: 'topbar', mobileTabBar: 'top', webShortcutsColumn: true, webComposerCard: true },
  bevel: FLAT_LAYOUT,
  glass: { ...FLAT_LAYOUT, mobileTabBar: 'floating' },
  glossy: FLAT_LAYOUT,
}

const LAYOUT_VALUES: { [K in keyof ThemeLayout]: readonly ThemeLayout[K][] } = {
  webNav: WEB_NAV_VALUES,
  mobileTabBar: ['bottom', 'top', 'floating'],
  webShortcutsColumn: [true, false],
  webComposerCard: [true, false],
}

// The full layout to draw: the style's defaults (flat's for a style this
// client doesn't know) overridden by every valid value in `layout`. Unknown
// keys and values a newer server might send are ignored.
export function resolveThemeLayout(style: string | null | undefined, layout?: unknown): ThemeLayout {
  const base = (style && STYLE_LAYOUT_DEFAULTS[style]) || FLAT_LAYOUT
  const result: ThemeLayout = { ...base }
  if (layout && typeof layout === 'object') {
    const source = layout as Record<string, unknown>
    for (const key of THEME_LAYOUT_KEYS) {
      const value = source[key]
      if ((LAYOUT_VALUES[key] as readonly unknown[]).includes(value)) {
        ;(result as unknown as Record<string, unknown>)[key] = value
      }
    }
  }
  return result
}
