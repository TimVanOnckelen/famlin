import type { ViewStyle } from 'react-native'

// Shadow presets (issue #542), spread into styles: `...elevation.card`.
// Overwritten in place by a theme before any screen module loads, like
// `colors` (see BrandedRoot). The defaults are today's exact shadows. The
// tinted presets (`fab`, `tripGlow`) leave out shadowColor: the style sets it
// from `colors`, so it follows the family's brand.
type Shadow = Pick<ViewStyle, 'shadowColor' | 'shadowOffset' | 'shadowOpacity' | 'shadowRadius' | 'elevation'>

const black = (y: number, opacity: number, radius: number, androidElevation: number): Shadow => ({
  shadowColor: '#000',
  shadowOffset: { width: 0, height: y },
  shadowOpacity: opacity,
  shadowRadius: radius,
  elevation: androidElevation,
})

export const elevation = {
  // Feed post card.
  card: black(1, 0.06, 4, 2),
  // A card nested inside another (trip stop).
  cardSubtle: black(1, 0.05, 4, 2),
  // Trip, album and gift-list feed cards.
  feature: black(2, 0.06, 6, 2),
  // Profile/settings section blocks.
  section: black(1, 0.04, 4, 1),
  // Notification rows.
  row: black(1, 0.04, 3, 1),
  // Profile header card.
  raised: black(2, 0.06, 8, 2),
  // Headers pinned over scrolling content.
  sticky: black(1, 0.06, 4, 5),
  // The login/invite card.
  panel: black(2, 0.08, 14, 3),
  // A floating control over a map.
  floating: black(2, 0.15, 6, 3),
  // A badge over a photo.
  overlay: black(4, 0.14, 10, 4),
  // The reaction picker.
  popover: black(4, 0.15, 10, 8),
  // A large card over a hero image.
  sheet: black(6, 0.1, 20, 4),
  // A bar pinned to the bottom of the screen (shadow upward).
  bottomBar: black(-4, 0.1, 14, 4),
  // Brand-tinted: set shadowColor next to the spread.
  fab: { shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.4, shadowRadius: 14, elevation: 6 } as Shadow,
  tripGlow: { shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.35, shadowRadius: 14, elevation: 3 } as Shadow,
}

export type ElevationToken = keyof typeof elevation
