import { describe, expect, it } from 'vitest'
import { DEFAULT_UI_THEME, localizedThemeText, resolveUiTheme, type ServerThemes, type ThemeOption } from '../index'

const theme = (id: string, minClient = { web: 1, mobile: 1 }, extra: Partial<ThemeOption> = {}): ThemeOption => ({
  id,
  style: 'flat',
  minClient,
  hasDark: false,
  ...extra,
})

const themes = (defaultId: string, ...offered: ThemeOption[]): ServerThemes => ({
  default: defaultId,
  offered: [theme('famlin'), ...offered],
})

const resolve = (t: ServerThemes | undefined, userTheme: string | null, level = 1) =>
  resolveUiTheme({ themes: t, userTheme, platform: 'web', level })

describe('resolveUiTheme', () => {
  it('draws famlin on a server without the feature', () => {
    expect(resolve(undefined, null)).toEqual({ id: DEFAULT_UI_THEME, style: 'flat', hasDark: false, fellBack: false })
    expect(resolve(undefined, 'social').fellBack).toBe(true)
  })

  it('uses the member choice when it is offered and drawable', () => {
    const t = themes('famlin', theme('social', undefined, { style: 'bevel', hasDark: true }))
    expect(resolve(t, 'social')).toEqual({ id: 'social', style: 'bevel', hasDark: true, fellBack: false })
  })

  it('uses the server default when the member never chose', () => {
    expect(resolve(themes('social', theme('social')), null)).toMatchObject({ id: 'social', fellBack: false })
  })

  it('falls back to the server default when the choice is no longer offered', () => {
    expect(resolve(themes('social', theme('social')), 'glass')).toMatchObject({ id: 'social', fellBack: true })
  })

  it('falls back when this client is too old for the chosen theme', () => {
    const t = themes('famlin', theme('glass', { web: 1, mobile: 3 }))
    expect(resolveUiTheme({ themes: t, userTheme: 'glass', platform: 'mobile', level: 2 })).toMatchObject({
      id: 'famlin',
      fellBack: true,
    })
    expect(resolveUiTheme({ themes: t, userTheme: 'glass', platform: 'web', level: 1 })).toMatchObject({
      id: 'glass',
      fellBack: false,
    })
  })

  it('falls back to famlin when the server default is not drawable either', () => {
    const t = themes('glass', theme('glass', { web: 9, mobile: 9 }))
    expect(resolve(t, null)).toMatchObject({ id: 'famlin', fellBack: false })
  })

  it('never reports a fallback for an explicit famlin choice', () => {
    expect(resolve(themes('social', theme('social')), 'famlin')).toMatchObject({ id: 'famlin', fellBack: false })
  })

  it('treats a missing minClient as not drawable', () => {
    const broken = { id: 'odd', style: 'flat', hasDark: false } as unknown as ThemeOption
    expect(resolve(themes('famlin', broken), 'odd')).toMatchObject({ id: 'famlin', fellBack: true })
  })
})

describe('localizedThemeText', () => {
  const text = { en: 'Classic', nl: 'Klassiek', 'pt-PT': 'Clássico' }
  it('matches exact tag, then primary subtag, then English', () => {
    expect(localizedThemeText(text, 'nl')).toBe('Klassiek')
    expect(localizedThemeText(text, 'pt-BR')).toBe('Clássico')
    expect(localizedThemeText(text, 'fr')).toBe('Classic')
  })
})
