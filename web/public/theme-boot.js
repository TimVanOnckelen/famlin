// Draws the member's theme before first paint (issue #542). A separate file
// because the CSP allows same-origin scripts only (no inline <script>), and
// plain script (no modules, no imports) because it runs before the app bundle loads.
//
// Inputs: the theme this browser last drew for the signed-in member
// (localStorage `famlin.theme`, written by src/utils/theme.ts), else the
// server default the backend injected as attributes on <html>
// (injectThemeIntoHtml in backend/src/services/themes.ts). The `famlin`
// theme is "no attributes", so a page that never had a theme stays exactly
// as it always was. Keep in step with applyThemeAttributes() in
// src/utils/theme.ts.
/* global window, document */
;(function () {
  var root = document.documentElement
  var theme
  try {
    theme = JSON.parse(window.localStorage.getItem('famlin.theme') || 'null')
  } catch {
    theme = null
  }
  if (!theme || typeof theme.id !== 'string') {
    theme = {
      id: root.getAttribute('data-theme') || 'famlin',
      style: root.getAttribute('data-style') || 'flat',
      dark: root.hasAttribute('data-theme-dark'),
    }
  }
  var dark
  try {
    dark = !!theme.dark && window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    dark = false
  }
  if (theme.id === 'famlin') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme.id)
  if (!theme.style || theme.style === 'flat') root.removeAttribute('data-style')
  else root.setAttribute('data-style', theme.style)
  if (dark) root.setAttribute('data-scheme', 'dark')
  else root.removeAttribute('data-scheme')
  if (theme.dark) root.setAttribute('data-theme-dark', '')
  else root.removeAttribute('data-theme-dark')
})()
