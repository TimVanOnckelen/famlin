import { DEFAULT_UI_THEME, type ResolvedTheme } from '@famlin/api-client'

// Opt-in member themes (issue #542). The theme is drawn through attributes
// on <html>: `data-theme` (the theme id), `data-style` (its built-in style)
// and `data-scheme="dark"` (its dark variant, when the device prefers dark).
// The default `famlin` theme is "no attributes", so index.css's :root values
// apply untouched for every member who never picks a theme.

// The theme-engine level of this web build: themes whose `minClient.web` is
// higher are hidden and fall back (resolveUiTheme). Raise it only when the
// web app learns to draw something older builds can't.
export const WEB_THEME_LEVEL = 3

// Read by public/theme-boot.js before first paint — keep the key and the
// stored shape in step with it.
export const THEME_STORAGE_KEY = 'famlin.theme'

interface StoredTheme {
  id: string
  style: string
  dark: boolean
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
