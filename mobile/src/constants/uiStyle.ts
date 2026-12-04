// The built-in style the theme draws with (issue #542): 'flat' (today's look),
// later 'bevel', 'gloss' or 'glass'. Set in place before any screen module
// loads, like `colors` (see BrandedRoot). Style components (src/components/
// style/) read it to decide what to add on top of the caller's own styles;
// 'flat' adds nothing, so the app looks exactly as it did before themes.
export type UiStyle = 'flat' | 'bevel' | 'gloss' | 'glass'

export const uiStyle: { current: UiStyle } = { current: 'flat' }
