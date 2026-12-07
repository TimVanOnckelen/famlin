// The built-in style the theme draws with (issue #542): 'flat' (today's look),
// later 'bevel', 'gloss', 'glass', 'glossy' (shiny bars and a black tab bar) or 'social' (top tab row, full-width feed blocks). Set in place before any screen module
// loads, like `colors` (see BrandedRoot). Style components (src/components/
// style/) read it to decide what to add on top of the caller's own styles;
// 'flat' adds nothing, so the app looks exactly as it did before themes.
export type UiStyle = 'flat' | 'bevel' | 'gloss' | 'glass' | 'glossy' | 'social'

export const uiStyle: { current: UiStyle } = { current: 'flat' }
