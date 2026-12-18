import { act, renderHook } from '@testing-library/react'
import { applyTheme } from '@/utils/theme'
import { useThemeLayout } from '../useThemeLayout'

const draw = (style: string, layout?: Record<string, unknown>) =>
  applyTheme({ id: 'anything', style, hasDark: false, fellBack: false, layout }, { remember: false })

afterEach(() => {
  draw('flat')
  for (const name of ['data-style', 'data-nav']) document.documentElement.removeAttribute(name)
})

describe('useThemeLayout', () => {
  it('returns the layout of the theme drawn, resolved from its style', () => {
    draw('social')
    const { result } = renderHook(() => useThemeLayout())
    expect(result.current).toMatchObject({ webNav: 'topbar', webShortcutsColumn: true, webComposerCard: true })
  })

  it('follows live theme changes and a theme layout overrides the style defaults', () => {
    draw('flat')
    const { result } = renderHook(() => useThemeLayout())
    expect(result.current.webNav).toBe('sidebar')
    act(() => draw('flat', { webNav: 'topbar', webComposerCard: true }))
    expect(result.current).toMatchObject({ webNav: 'topbar', webComposerCard: true, webShortcutsColumn: false })
    act(() => draw('social', { webNav: 'sidebar' }))
    expect(result.current).toMatchObject({ webNav: 'sidebar', webShortcutsColumn: true })
  })

  it('keeps the same object while nothing changes', () => {
    draw('glass')
    const { result, rerender } = renderHook(() => useThemeLayout())
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
  })
})
