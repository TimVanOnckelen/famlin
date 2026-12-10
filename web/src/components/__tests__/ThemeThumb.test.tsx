import { render } from '@testing-library/react'
import { ThemeThumb } from '../ThemeThumb'

const thumb = (props: { style: string; webNav?: 'topbar' | 'sidebar' }) =>
  render(<ThemeThumb id="x" label="x" {...props} />).container.querySelector('.theme-thumb')!

describe('ThemeThumb layout', () => {
  it('draws the style mock as before without a layout', () => {
    const el = thumb({ style: 'social' })
    expect(el.className).not.toMatch(/theme-thumb-nav/)
    expect(el.querySelector('.tt-topbar')).toBeNull()
  })

  it('turns the Social top bar into a sidebar when the theme asks for one', () => {
    expect(thumb({ style: 'social', webNav: 'sidebar' }).className).toContain('theme-thumb-nav-sidebar')
    expect(thumb({ style: 'social', webNav: 'topbar' }).className).not.toMatch(/theme-thumb-nav/)
  })

  it('adds a top bar strip to the other styles when the theme asks for one', () => {
    expect(thumb({ style: 'bevel', webNav: 'topbar' }).querySelector('.tt-topbar')).not.toBeNull()
    expect(thumb({ style: 'bevel', webNav: 'sidebar' }).querySelector('.tt-topbar')).toBeNull()
    expect(thumb({ style: 'social', webNav: 'topbar' }).querySelector('.tt-topbar')).toBeNull()
  })
})
