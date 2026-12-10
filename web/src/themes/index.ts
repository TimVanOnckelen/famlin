// Built-in theme *styles* (data-style): the skin beyond what tokens express.
// Where the menus go is a separate axis, the theme's layout (data-nav on <html>,
// plus the shortcuts column and composer card FeedPage mounts): ./layouts/,
// keyed on the layout, never the style. Famlin bundles no themes besides `famlin` (the :root defaults in
// index.css): every other theme is installed from a catalog, arrives as a
// generated stylesheet scoped to `[data-theme='<id>']` (utils/theme.ts links
// it) and picks one of these styles. Each sheet is keyed on data-style, never
// on a theme id, so it draws any catalog theme that names its style.
import './styles/bevel.css'
import './styles/glass.css'
import './styles/glossy.css'
import './layouts/shortcuts.css'
import './layouts/topbar.css'
import './layouts/menus.css'
import './styles/social.css'
