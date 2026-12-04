// Stylesheets of every built-in non-famlin theme (issue #542). Each one is
// scoped to `[data-theme='<id>']`, so importing them all changes nothing
// until utils/theme.ts sets that attribute. `famlin` is the :root defaults in
// index.css and has no file. Add a theme's CSS here when it ships.
import '@famlin/design-tokens/themes/social.css'
