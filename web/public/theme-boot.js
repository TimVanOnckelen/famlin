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
      // The server-injected menu (top bar, dock, ...); absent = the sidebar.
      layout: { webNav: root.getAttribute('data-nav') || 'sidebar' },
      // A server-default installed theme arrives with its link already in the page.
      cssUrl: (document.querySelector('link[data-theme-css]') || {}).getAttribute
        ? document.querySelector('link[data-theme-css]').getAttribute('href')
        : undefined,
    }
  }
  // An installed (catalog) theme's stylesheet, inserted before the attributes
  // so it is there before first paint. Only a same-origin /themes/ path is
  // ever used, whatever storage holds. Keep in step with isThemeCssPath()
  // in src/utils/theme.ts.
  var css = theme.cssUrl
  var existing = document.querySelector('link[data-theme-css]')
  if (
    typeof css === 'string' &&
    css.indexOf('/themes/') === 0 &&
    css.indexOf('//') !== 0 &&
    css.indexOf('..') === -1 &&
    css.indexOf('\\') === -1 &&
    !/[\s"'<>]/.test(css)
  ) {
    if (existing) {
      if (existing.getAttribute('href') !== css) existing.setAttribute('href', css)
    } else {
      var link = document.createElement('link')
      link.rel = 'stylesheet'
      link.setAttribute('data-theme-css', '')
      link.href = css
      document.head.appendChild(link)
    }
  } else if (existing) {
    existing.parentNode.removeChild(existing)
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
  // Where the menus go: a stored theme without a layout (an older build wrote
  // it) gets its style's default, like resolveThemeLayout() in api-client.
  // Keep the list in step with WEB_NAV_VALUES in packages/api-client.
  var navs = ['sidebar', 'topbar', 'dock', 'rail', 'header', 'drawer']
  var nav = theme.layout && theme.layout.webNav
  if (navs.indexOf(nav) === -1) nav = theme.style === 'social' ? 'topbar' : 'sidebar'
  if (nav !== 'sidebar') root.setAttribute('data-nav', nav)
  else root.removeAttribute('data-nav')
})()
