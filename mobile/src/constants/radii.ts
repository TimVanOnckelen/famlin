// Corner radii (issue #542). Like `colors`, a theme OVERWRITES these in place
// before any screen module is required (see src/branding/BrandedRoot.tsx), so
// they're read at StyleSheet.create() time. The defaults are today's look
// exactly. Use them for every corner; keep a circle's radius (half the
// element's size) as geometry instead, since a circle stays a circle in every
// theme. Mirrors --r-* in web/src/index.css where the values match.
export const radii = {
  xxs: 2,
  xs: 4,
  xsm: 6,
  s: 8,
  sm: 10,
  input: 12,
  md: 14,
  card: 16,
  lg: 18,
  xl: 20,
  xxl: 22,
  xxxl: 24,
  // Fully rounded ends (chips, pills, buttons).
  pill: 100,
  // Feed blocks (post cards, story tray, banner). Social makes them full
  // width with square corners; today's value is the post card's `lg`.
  feedBlock: 18,
}

export type RadiusToken = keyof typeof radii
