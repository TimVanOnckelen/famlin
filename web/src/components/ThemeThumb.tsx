import { useEffect, type CSSProperties } from 'react'
import { DEFAULT_UI_THEME, type WebNav } from '@famlin/api-client'
import { isThemeCssPath } from '@/utils/theme'
import './ThemeThumb.css'

// The miniature a theme store card shows (design "ThemeThumb"): a tiny drawn
// mock of each built-in *style* (social, glass, glossy, bevel), coloured from
// the theme's own tokens (the scoped theme stylesheet styles anything inside
// an element carrying data-theme, and ThemeThumb.css maps those onto the
// mock). `famlin` has its own hand-coloured mock. A style this build has no
// drawing for gets a generic swatch instead, drawn the same way.
export type ThumbKind = 'famlin' | 'social' | 'glass' | 'bevel' | 'glossy' | 'generic'

export function thumbKind(id: string, style: string | undefined): ThumbKind {
  if (id === DEFAULT_UI_THEME) return 'famlin'
  switch (style) {
    case 'social':
    case 'glass':
    case 'glossy':
    case 'bevel':
      return style
    default:
      return 'generic'
  }
}

// Family brand colours are kept in every theme, so the generic swatch pins the
// brand's primary vars inline (inline beats a theme's non-important primary).
const BRAND_PRIMARY_VARS = [
  '--fam-primary',
  '--fam-primary-dark',
  '--fam-primary-light',
  '--fam-primary-tint',
  '--fam-primary-rgb',
  '--fam-grad',
]

function brandStyle(): CSSProperties {
  const style: Record<string, string> = {}
  for (const name of BRAND_PRIMARY_VARS) {
    const value = document.documentElement.style.getPropertyValue(name)
    if (value) style[name] = value
  }
  return style as CSSProperties
}

export function ThemeThumb({
  id,
  style,
  label,
  branded = false,
  cssUrl,
  community = false,
  webNav,
}: {
  id: string
  style?: string
  label: string
  branded?: boolean
  // Installed themes only: their stylesheet, loaded so the swatch can use
  // the theme's tokens even while another theme is active.
  cssUrl?: string
  community?: boolean
  // Where the theme puts the navigation on web: the miniature draws a top
  // bar or a left sidebar to match (the other menus draw the style's own
  // mock). Omitted = the style's own mock, as drawn.
  webNav?: WebNav
}) {
  const kind = thumbKind(id, style)
  useEffect(() => {
    if (!community || !isThemeCssPath(cssUrl)) return
    const selector = `link[data-theme-thumb-css="${cssUrl}"]`
    if (document.head.querySelector(selector)) return
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.setAttribute('data-theme-thumb-css', cssUrl)
    link.href = cssUrl
    document.head.appendChild(link)
  }, [community, cssUrl])
  return (
    <div
      className={`theme-thumb theme-thumb-${kind}${kind === 'famlin' ? '' : ' theme-thumb-tokens'}${
        webNav && (kind === 'social' ? webNav === 'sidebar' : webNav === 'topbar') ? ` theme-thumb-nav-${webNav}` : ''
      }`}
      role="img"
      aria-label={label}
      // The theme's tokens only exist under its own id (famlin draws literals).
      data-theme={kind === 'famlin' ? undefined : id}
      style={kind !== 'famlin' && branded ? brandStyle() : undefined}
    >
      {webNav === 'topbar' && kind !== 'social' && <i className="tt-topbar" />}
      {kind === 'famlin' && (
        <div className="tt-famlin">
          <div className="tt-famlin-side">
            <i className="tt-famlin-on" />
            <i className="tt-famlin-tint" />
            <i className="tt-famlin-grey" />
            <i className="tt-famlin-grey" />
          </div>
          <div className="tt-famlin-main">
            <div className="tt-famlin-post">
              <i className="tt-famlin-title" />
              <i className="tt-famlin-photo" />
            </div>
            <div className="tt-famlin-note" />
          </div>
        </div>
      )}
      {kind === 'social' && (
        <div className="tt-social">
          <div className="tt-social-bar">
            <i className="tt-social-logo" />
            <i className="tt-social-search" />
            <span />
            <i className="tt-social-dot" />
            <i className="tt-social-dot" />
          </div>
          <div className="tt-social-body">
            <div className="tt-social-stories">
              <i className="tt-social-s1" />
              <i className="tt-social-s2" />
              <i className="tt-social-s3" />
              <i className="tt-social-s4" />
            </div>
            <div className="tt-social-post">
              <i />
            </div>
          </div>
        </div>
      )}
      {kind === 'glass' && (
        <div className="tt-glass">
          <i className="tt-glass-card" />
          <i className="tt-glass-pill" />
          <i className="tt-glass-round" />
        </div>
      )}
      {kind === 'glossy' && (
        <div className="tt-glossy">
          <i className="tt-glossy-nav" />
          <div className="tt-glossy-body">
            <div className="tt-glossy-list">
              <i className="tt-glossy-row tt-glossy-row-on" />
              <i className="tt-glossy-row" />
              <i className="tt-glossy-row" />
            </div>
          </div>
          <i className="tt-glossy-tabs" />
        </div>
      )}
      {kind === 'bevel' && (
        <div className="tt-win">
          <div className="tt-win-main">
            <i className="tt-win-title" />
            <i className="tt-win-well" />
          </div>
          <div className="tt-win-aside">
            <i />
          </div>
          <div className="tt-win-task">
            <i className="tt-win-start" />
            <i className="tt-win-item" />
          </div>
        </div>
      )}
      {kind === 'generic' && (
        <span
          className="theme-preview"
          data-theme={id}
          data-style={style && style !== 'flat' ? style : undefined}
          style={branded ? brandStyle() : undefined}
          aria-hidden="true"
        >
          <span className="theme-preview-card">
            <span className="theme-preview-title" />
            <span className="theme-preview-line" />
            <span className="theme-preview-button" />
          </span>
        </span>
      )}
    </div>
  )
}
