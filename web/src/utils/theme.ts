import { DEFAULT_UI_THEME, type ResolvedTheme } from '@famlin/api-client'

// Opt-in member themes (issue #542). The theme is drawn through attributes
// on <html>: `data-theme` (the theme id), `data-style` (its built-in style)
// and `data-scheme="dark"` (its dark variant, when the device prefers dark).
// The default `famlin` theme is "no attributes", so index.css's :root values
// apply untouched for every member who never picks a theme.

// The theme-engine level of this web build: themes whose `minClient.web` is
// higher are hidden and fall back (resolveUiTheme). Raise it only when the
// web app learns to draw something older builds can't.
// 4 = runtime theme CSS: installed (catalog) themes are drawn from a
// stylesheet the server generates (theme catalogs).
export const WEB_THEME_LEVEL = 4

// Read by public/theme-boot.js before first paint — keep the key and the
// stored shape in step with it.
export const THEME_STORAGE_KEY = 'famlin.theme'

interface StoredTheme {
  id: string
  style: string
  dark: boolean
  // Installed (catalog) themes: the same-origin stylesheet to draw them with.
  cssUrl?: string
}

// Only a same-origin path under /themes/ may become a stylesheet link —
// never an arbitrary URL (storage and server data are not trusted for it).
// Keep in step with public/theme-boot.js.
export function isThemeCssPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.startsWith('/themes/') &&
    !value.startsWith('//') &&
    !value.includes('..') &&
    !value.includes('\\') &&
    !/[\s"'<>]/.test(value)
  )
}

// Keeps exactly one <link data-theme-css> for an installed theme and none for
// a built-in. Added before the attributes so the variables exist when they
// start to match.
function applyThemeStylesheet(cssUrl: string | undefined) {
  const head = document.head
  const links = Array.from(head.querySelectorAll<HTMLLinkElement>('link[data-theme-css]'))
  const href = isThemeCssPath(cssUrl) ? cssUrl : null
  if (!href) {
    links.forEach((link) => link.remove())
    return
  }
  const [first, ...rest] = links
  rest.forEach((link) => link.remove())
  if (first) {
    if (first.getAttribute('href') !== href) first.setAttribute('href', href)
    return
  }
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.setAttribute('data-theme-css', '')
  link.href = href
  head.appendChild(link)
}

const darkQuery = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null

let current: StoredTheme = { id: DEFAULT_UI_THEME, style: 'flat', dark: false }
let listening = false

// Same logic as public/theme-boot.js.
function applyThemeAttributes(theme: StoredTheme) {
  const root = document.documentElement
  const toggle = (name: string, value: string | null) =>
    value === null ? root.removeAttribute(name) : root.setAttribute(name, value)
  toggle('data-theme', theme.id === DEFAULT_UI_THEME ? null : theme.id)
  toggle('data-style', !theme.style || theme.style === 'flat' ? null : theme.style)
  toggle('data-scheme', theme.dark && darkQuery()?.matches ? 'dark' : null)
  toggle('data-theme-dark', theme.dark ? '' : null)
}

function onSchemeChange() {
  applyThemeAttributes(current)
}

// Drops the remembered theme (logout), so public/theme-boot.js falls back to
// the server default on the next load.
export function forgetTheme() {
  try {
    window.localStorage.removeItem(THEME_STORAGE_KEY)
  } catch {
    // Storage unavailable: nothing was remembered.
  }
}

// Draws `theme` now and, while a member is signed in, remembers it so the
// next load draws it before paint. Pass `remember: false` when signed out:
// the page then follows the server default the backend injected.
export function applyTheme(theme: ResolvedTheme, { remember }: { remember: boolean }) {
  current = { id: theme.id, style: theme.style, dark: theme.hasDark }
  if (theme.cssUrl && isThemeCssPath(theme.cssUrl)) current.cssUrl = theme.cssUrl
  applyThemeStylesheet(current.cssUrl)
  applyThemeAttributes(current)

  try {
    // famlin is remembered too: otherwise the boot script would draw a
    // non-famlin server default before the app corrects it.
    if (remember) {
      window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(current))
    } else {
      forgetTheme()
    }
  } catch {
    // Storage unavailable (private mode): the theme still applies, it just
    // isn't drawn before paint on the next load.
  }

  const query = darkQuery()
  if (query && !listening && typeof query.addEventListener === 'function') {
    query.addEventListener('change', onSchemeChange)
    listening = true
  }
}
