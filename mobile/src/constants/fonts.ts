// Font families by weight (issue #542). Overwritten in place by a theme
// before any screen module loads, like `colors` (see BrandedRoot), so always
// read them through this object: never write a family name in a style.
// The defaults are the Nunito weights App.tsx loads.
export const fonts = {
  regular: 'Nunito_400Regular',
  semibold: 'Nunito_600SemiBold',
  bold: 'Nunito_700Bold',
  extrabold: 'Nunito_800ExtraBold',
  black: 'Nunito_900Black',
}

export type FontToken = keyof typeof fonts
