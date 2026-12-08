// Built-in theme *styles* (data-style): layout and effects beyond what tokens
// express. Famlin bundles no themes besides `famlin` (the :root defaults in
// index.css): every other theme is installed from a catalog, arrives as a
// generated stylesheet scoped to `[data-theme='<id>']` (utils/theme.ts links
// it) and picks one of these styles. Each sheet is keyed on data-style, never
// on a theme id, so it draws any catalog theme that names its style.
import './styles/bevel.css'
import './styles/glass.css'
import './styles/glossy.css'
import './styles/social.css'
