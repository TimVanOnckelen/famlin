---
sidebar_position: 6
---

# Creating themes

Famlin members can pick a **theme** in **Profile → Appearance**, and server admins decide which themes are offered (see [Themes in the admin configuration](./admin-configuration.md#themes)). This page is for people who want to **make their own theme**. You do not need to know anything about Famlin's code: a theme is one small JSON file.

## What a theme is

A theme is **data only**. It is made of:

- **Colours** for the light appearance, and optionally a second set for a dark appearance.
- **Shapes**: how round corners are.
- **Elevation**: how strong shadows are.
- **Type**: the font stack used for text on the web app.
- Optionally, **font files** (web app only).
- Optionally, a **layout**: where the menus go (a sidebar, top bar, floating dock, icon rail, centred header or slide-out drawer on the web, and the tab bar position in the phone apps), see [Layout](#layout).
- A choice of one **built-in style**: `flat`, `social`, `bevel`, `glass` or `glossy`. The style decides the overall treatment (for example flat cards, bevelled retro panels, frosted glass, shiny glossy buttons) and is drawn by Famlin itself. The tokens then tune that style with your colours, corners and shadows. See [Styles](#styles) for a screenshot of each.

A theme can **not** contain custom CSS, scripts or markup, and cannot invent new layouts: it can only choose between the placements Famlin already offers (see [Layout](#layout)). That is deliberate:

- **Safety.** A theme is installed on a family's private server and runs inside the web app and the phone apps. Because it is only numbers, colours and a few font files, it cannot read family content, call out to other servers or break the layout.
- **It works everywhere.** The same JSON is turned into CSS for the web app and into native values for the iOS and Android apps. Free-form CSS could not do that.

## Quick start

1. Fork the [community catalog](https://github.com/TimVanOnckelen/famlin-themes) (or start your own catalog repository with the same layout) and copy the [example](#annotated-example) below into `themes/<id>/theme.json`, with a [`meta.json`](#metajson) next to it.
2. Change the colours, corners and shadows to taste, keeping to the [contrast rules](#contrast-rules).
3. Run `npm run validate` and [preview it](#previewing-and-testing-locally).
4. [Publish it](#publishing-your-theme): open a pull request to the community catalog, or publish your own catalog as a GitHub Release.

## Styles

Every theme picks one built-in **style** in `theme.json` (`"style": "flat"`). The style is the part of the look you cannot express with colours alone: bevelled borders, frosted glass, glossy gradients, the shape of the navigation. Your tokens then colour and shape it. The screenshots below are the real Famlin web app with one theme from the [community catalog](https://github.com/TimVanOnckelen/famlin-themes) per style; with your own colours, corners and shadows the same style can look very different.

Pick the style that is closest to the look you want, then change the tokens. Where the menus go is a separate choice, the [layout](#layout), which works with every style.

### `flat`

Plain cards on a flat background, a left sidebar, and no decoration beyond your own colours, corners and shadows. The most flexible style: most themes start here. Shown with the Sunset theme.

![The flat style: the Famlin feed with a left sidebar and plain cards, in warm orange colours](./img/themes/style-flat.webp)

### `social`

A familiar social-network look: a top bar with a search field and icon tabs, a shortcuts column on the left, and a "What's on your mind?" card above the feed. Shown with the Social theme.

![The social style: a top bar with search and icon tabs, a shortcuts column and a composer card above the posts](./img/themes/style-social.webp)

### `bevel`

A retro desktop: the whole app is drawn as one window with a title bar, raised and sunken bevelled panels, and a navigation tree. Set the `bevelLight`, `bevelShadow` and `bevelDark` colour tokens to colour the bevels. Shown with the Classic 95 theme.

![The bevel style: the app as a grey window with a title bar, bevelled panels and square corners](./img/themes/style-bevel.webp)

### `glass`

Frosted, translucent panels over a soft gradient (`glassFrom` to `glassTo`), with large rounded corners and a floating tab bar in the phone apps. This is also the style that recolours milestone, trip and other tinted cards for a dark appearance, so pick it if your theme has a `dark` block with a dark background. Shown with the Glass theme, light and dark.

![The glass style: frosted panels over a soft blue-lilac gradient](./img/themes/style-glass.webp)

![The glass style's dark appearance: frosted panels over a deep blue gradient](./img/themes/style-glass-dark.webp)

### `glossy`

Shiny, gradient buttons and bars, a pinstriped background and a navigation bar with the server's name, after the first smartphones. Shown with the Glossy '07 theme.

![The glossy style: a pinstriped background, a glossy title bar and shiny blue buttons](./img/themes/style-glossy.webp)

:::tip[Dark themes]

The `flat`, `social`, `bevel` and `glossy` styles draw some cards in fixed light colours (milestones are cream, for example). On a dark background those cards keep their light colours, so a theme whose `light` block is dark will have hard-to-read milestones. For a dark look, use the `glass` style with a `dark` block.

:::

## The theme package

In a catalog repository every theme lives in its own folder, `themes/<id>/`:

```text
themes/sunset/
  theme.json                    the package described below
  meta.json                     version, names, descriptions, tags
  fonts/                        optional
    SunsetSans-Regular.woff2
    SunsetSans-Regular.license.txt
```

Nothing else is allowed in the folder. `theme.json` has the same shape as the fixture files in `packages/design-tokens/tests/fixtures/themes/` in the Famlin repository (real Social, Classic 95, Glass and Glossy '07 packages that its tests run the generator over), plus an optional `fonts` list. It is **strictly validated**: an unknown key anywhere (including a stray `hasDark` or `version`) is an error, not ignored. When the catalog is built, `theme.json` is published as `<id>-<version>.json`, for example `sunset-1.0.0.json`, using the version from `meta.json`.

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | The theme's identifier. Must match `^[a-z][a-z0-9-]{1,30}$` (lowercase letters, digits and hyphens, starting with a letter, 2 to 31 characters). It must equal the folder name `themes/<id>/`, must not be the built-in id (`famlin`, the only theme Famlin ships itself), and must be unique on the server. Never rename it once published: members' choices are stored by id. |
| `style` | yes | One of the built-in styles: `flat`, `social`, `bevel`, `glass`, `glossy`. The catalog entry's `style` is taken from here. |
| `light.color` | yes | The [colour tokens](#colour-tokens) for the light appearance. |
| `dark.color` | no | A second set of colour tokens for a dark appearance. Same keys as `light.color`. If present, the theme counts as having a dark variant. `hasDark` is derived from this by the build; you never write it yourself. |
| `shape.web` | yes | Corner radii in pixels for the web app: `sm`, `input`, `md`, `lg`, and optionally `pill`. Plain numbers. |
| `shape.mobile` | yes | Corner radii for the phone apps: `s`, `sm`, `input`, `md`, `card`, `lg`, `feedBlock`, `xl`, `xxl`, `xxxl`, and optionally `pill`. Plain numbers. |
| `elevation.web` | yes | Shadows for the web app: `card` and `raised`, each a CSS `box-shadow` value (or `none`). |
| `elevation.mobile` | yes | Shadows for the phone apps. At least `card`, `cardSubtle`, `feature` and `section`; each is `{ "y": number, "opacity": number, "radius": number, "elevation": number }` (vertical offset, shadow opacity from 0 to 1, blur radius, and Android elevation). Square or flat styles may add `raised`, `panel`, `sticky` and `row` (the Classic 95 theme does). |
| `type.web.body` | yes | A CSS `font-family` stack for the web app's text, for example `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`. Phones always use the system font. |
| `fonts` | no | Up to four font files, see [Fonts](#fonts). |
| `layout` | no | Where the menus go, see [Layout](#layout). Without it the theme gets its style's usual layout. |

Only the **light** block's `shape`, `elevation` and `type` apply; a dark appearance changes colours only, so there is one `shape`, `elevation` and `type` for the whole theme.

### Colour tokens

Because the values are written into generated CSS, only these formats are accepted, and nothing else (no named colours, `hsl()`, 3-digit hex, `url()` or gradients):

- **`#rrggbb`**: six-digit hex.
- **`rgb(r, g, b)`** or **`rgba(r, g, b, a)`**, with whole-number channels from `0` to `255` (`rgb(999, 0, 0)` is rejected) and an optional alpha of `0`, `1`, `1.0` (any number of zeros) or a decimal such as `0.62` or `.5`. Alpha above 1 is rejected.

Some tokens are read by the contrast check or used as backdrops, so they must be **opaque six-digit hex**, no `rgb()`/`rgba()`: `primary`, `bg`, `textMuted`, `textBody`, `textTitle`, `glassFrom` and `glassTo`. All other colours may be hex or `rgb()`/`rgba()`.

| Token | What it colours | Required |
| --- | --- | --- |
| `primary` | The accent colour: buttons, links, active tab, selected states. White text is drawn on top of it. | yes |
| `primaryDark` | The darker end of the accent (pressed buttons, the lower end of the accent gradient). | yes |
| `primaryLight` | The lighter end of the accent (the top of the accent gradient). | yes |
| `primaryTint` | A very light wash of the accent: selected-row and chip backgrounds. | yes |
| `primaryBorder` | A border in the accent family (selected outlines, tinted chips). | yes |
| `bg` | The page background behind the feed. | yes |
| `loginBgFrom` | The start colour of the sign-in page background. On the web it is also the colour used on the login screen. | yes |
| `loginBgTo` | The end colour of the sign-in background gradient (used on the phone). Can equal `loginBgFrom`. | yes |
| `surface` | Cards, panels, sheets and menus. May be translucent (`rgba`) for glass styles. | yes |
| `border` | Hairlines and card borders. | yes |
| `textMuted` | Secondary text: timestamps, captions, hints. | yes |
| `textBody` | Normal reading text. | yes |
| `textTitle` | Titles and names. | yes |
| `bevelLight`, `bevelShadow`, `bevelDark` | The three edge colours of a bevelled panel (highlight, shadow, darkest edge). Used by the `bevel` style. | no (set them for `bevel`) |
| `glassFrom`, `glassTo`, `glassBorder` | The gradient behind frosted panels and the panel edge. Used by the `glass` style. `glassFrom` and `glassTo` must be opaque hex. | no (set them for `glass`) |
| `feedGap`, `iconButtonBg` | Extra colours of the `social` style: the strip colour between feed posts and the background of round icon buttons. | no (set them for `social`) |

`dark.color` takes exactly the same keys and rules as `light.color`; the required tokens must all be given again.

### Annotated example

JSON has no comments, so the notes below are in a separate list. This is a complete, valid `flat` theme with a dark appearance:

```json
{
  "id": "sunset",
  "style": "flat",
  "light": {
    "color": {
      "primary": "#c2410c",
      "primaryDark": "#9a3412",
      "primaryLight": "#ea580c",
      "primaryTint": "#ffedd5",
      "primaryBorder": "#fdba74",
      "bg": "#fff7ed",
      "loginBgFrom": "#ffedd5",
      "loginBgTo": "#fde68a",
      "surface": "#ffffff",
      "border": "#fed7aa",
      "textMuted": "#6b5b4d",
      "textBody": "#3b2a1e",
      "textTitle": "#1f130b"
    }
  },
  "dark": {
    "color": {
      "primary": "#c2410c",
      "primaryDark": "#9a3412",
      "primaryLight": "#ea580c",
      "primaryTint": "#431407",
      "primaryBorder": "#7c2d12",
      "bg": "#1c1410",
      "loginBgFrom": "#1c1410",
      "loginBgTo": "#431407",
      "surface": "#2a1d16",
      "border": "#4a3426",
      "textMuted": "#c9b8a8",
      "textBody": "#f1e6dc",
      "textTitle": "#fff7ed"
    }
  },
  "shape": {
    "web": { "sm": 8, "input": 10, "md": 14, "lg": 18, "pill": 64 },
    "mobile": {
      "s": 6, "sm": 8, "input": 10, "md": 14, "card": 16, "lg": 18,
      "feedBlock": 18, "xl": 20, "xxl": 24, "xxxl": 28, "pill": 64
    }
  },
  "elevation": {
    "web": {
      "card": "0 2px 8px rgba(124, 45, 18, 0.10)",
      "raised": "0 6px 20px rgba(124, 45, 18, 0.16)"
    },
    "mobile": {
      "card": { "y": 2, "opacity": 0.1, "radius": 8, "elevation": 2 },
      "cardSubtle": { "y": 1, "opacity": 0.06, "radius": 4, "elevation": 1 },
      "feature": { "y": 6, "opacity": 0.14, "radius": 16, "elevation": 4 },
      "section": { "y": 1, "opacity": 0.06, "radius": 4, "elevation": 1 }
    }
  },
  "type": {
    "web": { "body": "'Sunset Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" }
  },
  "fonts": [
    {
      "family": "Sunset Sans",
      "weight": 400,
      "style": "normal",
      "asset": "SunsetSans-Regular.woff2",
      "license": "OFL-1.1"
    }
  ]
}
```

Notes:

- `id` must equal the folder name; `style` is one of the five built-in styles.
- The accent (`primary`) stays the same in light and dark here; the neutrals (`bg`, `surface`, text colours) are what flip.
- `fonts` is optional. Drop it, and the `'Sunset Sans'` family name from `type.web.body`, if you do not ship a font.
- `family` is the name you then use in `type.web.body`; keep a system fallback at the end of the stack.
- A web shadow (`elevation.web.*`) is `none` or one or more comma-separated layers, each `[inset ]<x> <y> [<blur> [<spread>]] <colour>`, where every length is `0` or a number with `px` (so `1 2 3 #000000` is rejected) and the colour is `#rrggbb` or `rgb()`/`rgba()`; at most 300 characters. No `;`, braces, `var()` or `url()`.
- `type.web.body` is a comma-separated list of bare words (`system-ui`, `sans-serif`) or `'Quoted Name'` entries made of letters, digits, spaces and `-`; at most 300 characters. No `url()`, `var()`, `calc()` or parentheses.
- Corner radii are whole numbers from 0 to 64. A mobile shadow is `{ y, opacity, radius, elevation }`: `y` and `radius` from -64/0 up to 64, `opacity` from 0 to 1, `elevation` a whole number from 0 to 24.

### meta.json

The catalog details live next to the package, in `themes/<id>/meta.json`:

```json
{
  "version": "1.0.0",
  "name": { "en": "Sunset", "nl": "Zonsondergang" },
  "description": { "en": "Warm evening colours: soft orange accents on a creamy background." },
  "tags": ["modern", "colourful"],
  "author": { "name": "Jane Doe", "github": "janedoe" }
}
```

| Field | Rules |
| --- | --- |
| `version` | Plain [semver](https://semver.org) `x.y.z`. Bump it whenever `theme.json` or the fonts change: admins are offered an update when the version in the latest release is newer than the installed one. CI fails a pull request that changes `theme.json` or `fonts/` of an existing theme without raising this. |
| `name` | Object keyed by language code (`en`, `nl`, `zh`, `pt-PT`, `fr`, `es`, ...). `en` is required, each at most 40 characters. See [the naming rule](#naming-rule). |
| `description` | Same shape, each at most 200 characters. |
| `tags` | A list (no duplicates) from `modern`, `retro`, `dark`, `colourful`, `minimal`; may be empty. |
| `author` | Who made the theme: `name` (1 to 60 characters, plain text) and an optional `github` login (`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`). Members and admins see "by *name*" on the theme, linked to `https://github.com/<github>` when a login is given. Optional for Famlin: an invalid `author` is dropped without rejecting the theme. |

Only these five keys are allowed, plus the optional `screenshots` list described below. Do not add `hasDark`, `style`, `id` or any digest: the build derives them.

### Screenshots

Every theme in the community repository **must** ship 2 or 3 screenshots, **at least one of the desktop layout and one of the phone layout**. Admins see them in the catalog overview before installing the theme, and members see them in the theme store once it is offered. A landscape image counts as desktop, a portrait image (higher than wide) as a phone screenshot. Put them in `themes/<id>/screenshots/` as `<name>.png` or `<name>.webp`, where `<name>` matches `^[a-z0-9][a-z0-9-]{0,40}$` (for example `feed.png`, `post-detail.webp`).

| Rule | Limit |
| --- | --- |
| Count | 2 or 3, at least one landscape (desktop) and one portrait (phone) |
| Size | at most 500 KB each |
| Dimensions | width 600-2400 px, height 400-2400 px (read from the real file header) |
| Format | real PNG or WebP (magic bytes checked); no symlinks |

For order and alt text add an optional `screenshots` list to `meta.json`; `en` is required in every `alt`:

```json
"screenshots": [
  { "file": "feed.png", "alt": { "en": "The feed", "nl": "De tijdlijn" } },
  { "file": "post-detail.png", "alt": { "en": "A post open in the detail view" } }
]
```

Without it the files are taken in name order and the alt text is the theme name. In the release they are attached as `<id>-<version>-<name>.<ext>` assets and listed in `catalog.json` as `screenshots: [{ asset, sha256, alt, device, width, height }]` (up to 3; `device` is `desktop` or `mobile`, derived from the image size). Famlin downloads them, checks the digest, and re-encodes them to WebP (at most 1200 px wide, metadata removed) for the admin overview and the members' theme store, which puts each app's own kind first and labels them by `device`; a screenshot it cannot read is left out without failing the catalog (an `alt` may be up to 200 characters; an invalid `screenshots` list is ignored). Screenshots are downloaded in the background after you add or refresh a catalog, and they are not part of the export or the backups. Do not name companies or products in them either. In your own catalog `screenshots` is optional. Famlin ignores `catalog.json` keys it does not know, so a catalog can gain new fields without breaking older servers.

## Layout

A theme's **style** decides how things look; its **layout** decides where the menus are. They are independent: a `flat` theme can have a top bar, a `social` theme can keep the left sidebar. `layout` is an optional object in `theme.json`. Every key is optional and unknown keys or values are rejected.

| Key | Values | Meaning |
| --- | --- | --- |
| `webNav` | `"sidebar"`, `"topbar"`, `"dock"`, `"rail"`, `"header"`, `"drawer"` | Web app, wide screens: where the navigation goes, see [Web menus](#web-menus) below. A top bar also moves the narrow-screen tab bar from the bottom to the top, as a row of icons; the other menus keep the narrow-screen header and bottom tab bar. |
| `mobileTabBar` | `"bottom"`, `"top"`, `"floating"` | Phone apps. `bottom` is the bar at the bottom, drawn in the style's own skin (a bevelled taskbar for `bevel`, a glossy bar for `glossy`, the standard bar otherwise). `top` is a row of tabs at the top of the screen (on the feed, under its header). `floating` is a floating pill. |
| `webShortcutsColumn` | `true`, `false` | Web feed, wide screens: a left column with shortcuts (members, photos, favourites) and your families. |
| `webComposerCard` | `true`, `false` | Web feed: an inline "What's on your mind?" card above the posts that opens the composer. |

What you leave out comes from the style:

| Style | `webNav` | `mobileTabBar` | `webShortcutsColumn` | `webComposerCard` |
| --- | --- | --- | --- | --- |
| `flat` | `sidebar` | `bottom` | `false` | `false` |
| `social` | `topbar` | `top` | `true` | `true` |
| `bevel` | `sidebar` | `bottom` | `false` | `false` |
| `glass` | `sidebar` | `floating` | `false` | `false` |
| `glossy` | `sidebar` | `bottom` | `false` | `false` |

So a theme with no `layout` looks exactly as its style always has. Example: a flat theme with a top bar and a floating phone tab bar, but no extra feed furniture:

```json
{
  "id": "sunset",
  "style": "flat",
  "layout": {
    "webNav": "topbar",
    "mobileTabBar": "floating",
    "webShortcutsColumn": false,
    "webComposerCard": false
  }
}
```

(The other required fields are left out here; `layout` sits next to `style` in the full package shown above.) The server sends every client the complete, resolved layout. Apps that predate layouts ignore the field and use the layout of the theme's style, which is an acceptable fallback.

### Web menus

These are the six values of `webNav`, shown with the Sunset theme (`flat` style). They work with every style, and on narrow screens (720 pixels or less) every menu becomes the compact header and bottom tab bar.

| `webNav` | What it looks like |
| --- | --- |
| `sidebar` | A left sidebar with icons and labels. The default for every style except `social`. Between 721 and 1100 pixels wide it shrinks to icons only. |
| `topbar` | A bar across the top: brand and a search field on the left, icon tabs in the middle, the new post button and avatar on the right. The default for `social`. |
| `dock` | A floating pill of round icon buttons at the bottom centre of the screen, ending in a round new post button. The brand sits top left and the avatar top right, so the feed gets the whole width. Matches the phone apps' `floating` tab bar. |
| `rail` | A slim column of round icon buttons on the left, without labels at any width (each shows its name on hover). |
| `header` | A light header with a round menu button on the left, the brand in the centre and notifications on the right. The menu button slides the full menu in from the left. |
| `drawer` | Only a round menu button in the top left corner; it slides the full menu in from the left. The most minimal menu. |

**`sidebar`**

![The sidebar menu: a left column with icons and labels](./img/themes/style-flat.webp)

**`topbar`**

![The top bar menu: brand, search, icon tabs and the avatar in one bar across the top](./img/themes/nav-topbar.webp)

**`dock`**

![The dock menu: a floating pill of round icons at the bottom centre, the brand top left and the avatar top right](./img/themes/nav-dock.webp)

**`rail`**

![The rail menu: a slim column of round icons on the left](./img/themes/nav-rail.webp)

**`header`** (menu open)

![The header menu: a centred brand with a menu button and notifications, and the menu slid open below it](./img/themes/nav-header.webp)

**`drawer`** (menu open)

![The drawer menu: the full menu slid in from the left over a dimmed feed](./img/themes/nav-drawer.webp)

:::note[Which Famlin versions draw them]

`sidebar` and `topbar` work on every Famlin version with theme layouts. `dock`, `rail`, `header` and `drawer` need a Famlin release newer than 0.12.0. A Famlin server older than that refuses to install a package that names one of them (the admin sees "theme invalid"); nothing that is already installed changes. If you want your theme to install on older servers as well, keep `webNav` at `sidebar` or `topbar` until most servers have updated.

:::

## Contrast rules

Every colour set that is present (`light`, and `dark` if you have one) is checked against **WCAG AA** with a ratio of **4.5:1**. This is what Famlin's own test suite enforces over its fixture themes, and a theme installed from a catalog is validated with the same rules:

- `textBody`, `textTitle` and `textMuted` must each reach **4.5:1** against `bg` (an opaque hex colour).
- The same three must each reach **4.5:1** against `surface` drawn on top of `bg`. When `surface` is translucent (`rgba`), it is first blended over `bg`, so what is measured is what members actually see.
- If you use `glassFrom` and `glassTo`, the three text colours must also reach 4.5:1 against each of those two colours, and against `surface` blended over each of them.
- **White** text on `primary` must reach **4.5:1**. In practice: choose a `primary` that is dark or saturated enough for white labels on buttons.

Other colours (`border`, tints, `primaryBorder`, gradient ends) are not contrast-checked, but you should still look at them. A handy free tool is any "WCAG contrast checker" website.

## Fonts

Fonts are optional and apply to the **web app only**. The iOS and Android apps always use the system font, so a theme must still look fine without its font.

- Format: **`.woff2` only** (the file is checked for the woff2 signature).
- Layout: put the file in `themes/<id>/fonts/` and, next to it, a licence text named like the font with `.license.txt` instead of `.woff2` (`SunsetSans-Regular.woff2` needs `SunsetSans-Regular.license.txt`, not empty). Every file in `fonts/` must be declared in `theme.json`, and every declared font must exist. Font file names must be unique across all themes in the catalog, because they share one release.
- Licence: each font declares an SPDX `license` from this allow-list: `OFL-1.1`, `Apache-2.0`, `MIT`, `CC0-1.0`. Only ship fonts you are allowed to redistribute; fonts keep their own licence, separate from the theme's.
- At most **4** fonts per theme, each at most **512 KB**.
- Each entry in the package's `fonts` list has: `family` (the CSS family name: letters, digits, spaces and `-`, at most 60 characters), `weight` (a whole number from 100 to 900), `style` (`normal` or `italic`), `asset` (a plain file name ending in `.woff2`) and `license`.
- The build adds each font's sha256 to `catalog.json` so it cannot be swapped after release.

## `catalog.json` and the release layout

A **catalog** is one GitHub repository whose **latest GitHub Release** has these assets:

- `catalog.json`
- one `<themeId>-<version>.json` package per theme (the theme's `theme.json`)
- optional font files such as `SunsetSans-Regular.woff2`
- optional screenshot images such as `sunset-1.0.0-feed.png` (see [Screenshots](#screenshots))

In the community catalog you never write these by hand: `npm run build` generates them into `dist/` from `themes/<id>/theme.json` and `meta.json`, sorted by id and byte-for-byte reproducible, and CI attaches them to the release. This is what the generated `catalog.json` looks like:

```json
{
  "schemaVersion": 1,
  "themes": [
    {
      "id": "sunset",
      "version": "1.0.0",
      "name": { "en": "Sunset", "nl": "Zonsondergang" },
      "description": { "en": "Warm evening colours." },
      "tags": ["colourful"],
      "style": "flat",
      "hasDark": true,
      "author": { "name": "Jane Doe", "github": "janedoe" },
      "package": { "asset": "sunset-1.0.0.json", "sha256": "<64 hex characters>" },
      "fonts": [{ "asset": "SunsetSans-Regular.woff2", "sha256": "<64 hex characters>" }]
    }
  ]
}
```

| Field | Where it comes from |
| --- | --- |
| `schemaVersion` | Always `1`. |
| `id`, `style` | From `theme.json`. |
| `version`, `name`, `description`, `tags`, `author` | From `meta.json`. |
| `hasDark` | Derived: `true` when `theme.json` has a `dark` block. |
| `package`, `fonts`, `screenshots` | The release asset names and their sha256 digests (and, for screenshots, the alt text from `meta.json`), computed by the build. |

Famlin downloads every asset, compares the digest and rejects the install on a mismatch. A release may contain several themes. The server only ever reads the **latest** release, so every change needs a new release.

If you run your own catalog without the community tooling, write `catalog.json` yourself to this shape (get a digest with `sha256sum` on Linux or `shasum -a 256` on macOS) and attach the files to a release.

## Naming rule

Theme names and descriptions must **not name companies or products**, for example do not call a theme after a phone brand, an operating system or a social network. Describe the look instead ("Warm evening colours", "Grey bevelled panels"). The themes in the official catalog follow this rule.

## Previewing and testing locally

The community catalog repository, [`TimVanOnckelen/famlin-themes`](https://github.com/TimVanOnckelen/famlin-themes), has the tooling. You need Node 20 or newer, and a checkout of the Famlin repository next to it (the tools reuse Famlin's own CSS generator and its built-in theme id, `famlin`):

```bash
git clone https://github.com/TimVanOnckelen/famlin.git
git clone https://github.com/<you>/famlin-themes.git
cd famlin-themes
npm ci
```

The tools look for Famlin in `../famlin` (as above), then `./.famlin`. If your checkout is somewhere else, set `FAMLIN_DIR` to it, for example `FAMLIN_DIR=~/src/famlin npm run validate`.

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests of the validator itself. |
| `npm run validate` | Checks every `themes/<id>/`: schema, contrast, fonts and licences, id rules, and that Famlin's generator can render it. Prints each problem with its path. |
| `npm run build` | Runs the same validation, then writes the release (`catalog.json`, packages, fonts) into `dist/`. |
| `npm run preview` | Writes a static page to `dist/preview/index.html` with light and dark swatches and a sample card for every theme, styled by Famlin's own generator. Open it in a browser. The built-in style itself (bevel, glass, ...) is not drawn there. |
| `npm run screenshot` | Takes the [screenshots](#screenshots) of your theme in the real web app, for the `screenshots/` folder: the desktop feed, or with `--mobile` the feed on a phone-sized screen (this is the web app's phone layout: the Famlin phone apps are built separately and draw the same colours, corners and tab bar position, but can differ in details such as fonts, shadows and some style decorations, so a screenshot of the phone app is welcome too). |

Pull requests also run these in CI. The workflow uploads the preview as the **`theme-preview`** artifact on every run, so reviewers (and you) can download and open it from the run's page.

You edit themes in the catalog repository only: Famlin has no list of built-in themes to add to any more (`famlin` is the only one), and nothing in its code needs to change for a new theme. To try a theme in a real server, publish a release of your own catalog (see [Your own catalog](#your-own-catalog)), add it on the admin **Themes** page, install the theme, tick it under **Available themes** and pick it under **Profile → Appearance**.

For Famlin contributors: the five built-in **styles** (`flat`, `social`, `bevel`, `glass`, `glossy`) live in Famlin's code, and the generator and the contrast rules are tested against the real theme packages in `packages/design-tokens/tests/fixtures/themes/` (`npm test --workspace=@famlin/design-tokens`; a failing line names the theme, the appearance and the pair, for example `sunset (dark): WCAG AA contrast`).

## Publishing your theme

### The community catalog

The easiest way to share a theme is a pull request to the community catalog, [`TimVanOnckelen/famlin-themes`](https://github.com/TimVanOnckelen/famlin-themes). Its [CONTRIBUTING.md](https://github.com/TimVanOnckelen/famlin-themes/blob/main/CONTRIBUTING.md) has the steps:

1. Fork the repository and add `themes/<id>/theme.json` and `meta.json` (plus optional `fonts/`).
2. Run `npm run validate`, then open a pull request. CI runs the tests, the validation, the build and the preview, and, for a change to an existing theme's `theme.json` or `fonts/`, checks that the `version` in `meta.json` was raised.
3. When the pull request is merged to `main`, a release is published **automatically** (tagged `catalog-YYYYMMDD-HHMMSS`, with `catalog.json` and the assets built from the repository). No one has to publish anything by hand, and servers see the update on their next daily check.

Admins use the catalog with one click: **Add the official Famlin catalog** on the Themes page (it is the repository `TimVanOnckelen/famlin-themes`; no token is needed because it is public). See [Themes in the admin configuration](./admin-configuration.md#themes).

### Your own catalog

1. Create a GitHub repository (public, or private). You can copy the community repository's layout and workflows, or build the files yourself.
2. Create a **Release** and attach `catalog.json`, the package JSON file(s) and any `.woff2` files (see [the release layout](#catalogjson-and-the-release-layout)).
3. In Famlin, an admin opens **Themes** in the admin UI and adds the catalog by entering `owner/repo`, then installs the themes from it. For a **private** repository the admin also enters a fine-grained personal access token with read-only **Contents** access to that repository.
4. For later versions, publish a new release with a higher `version`. The server checks daily and shows "update available"; an admin presses **Update**. Nothing is installed automatically.

## Limits and validation summary

When a theme is installed or updated, the server checks all of this. Anything that fails rejects the install.

| Check | Limit or rule |
| --- | --- |
| `catalog.json` size | at most 256 KB |
| Theme package size | at most 64 KB |
| Font file size | at most 512 KB each |
| Number of fonts | at most 4 per theme |
| Font format | woff2 (magic bytes checked) |
| Font licence | `OFL-1.1`, `Apache-2.0`, `MIT` or `CC0-1.0` |
| Theme id | `^[a-z][a-z0-9-]{1,30}$`, not `famlin`, unique among installed themes; in the community repository also equal to the folder name |
| Package JSON | matches the schema in this page **strictly** (unknown keys are rejected); `id` and `style` equal the catalog entry |
| Colours | `#rrggbb` or `rgb()`/`rgba()` (channels 0-255, alpha 0-1) only; `primary`, `bg`, the three text colours and `glassFrom`/`glassTo` opaque hex |
| Shadows and font stack | only the safe grammars described above (px lengths required in shadows; no `;`, braces, `var()`, `url()`) |
| Layout | optional `layout` object with only the keys and values listed in [Layout](#layout) |
| Contrast | WCAG AA (4.5:1) for light and, if present, dark, see [Contrast rules](#contrast-rules) |
| Integrity | sha256 of the package and every font matches `catalog.json` |
| Name and description | `en` present (name at most 40, description at most 200 characters); language keys like `en`, `pt-PT` or `es-419` |
| `meta.json` (community repository) | exactly `version`, `name`, `description`, `tags`; `version` raised when `theme.json` or fonts change |
| Screenshots | 2-3 per theme in the community repository, at least one desktop and one phone (optional in other catalogs); PNG or WebP, at most 500 KB, 600-2400 x 400-2400 px; unreadable ones are skipped by Famlin, never fatal |
| Tags | only `modern`, `retro`, `dark`, `colourful`, `minimal` |

## Troubleshooting

Adding a catalog or refreshing it can fail with one of these codes in the admin UI:

| Code | Likely cause |
| --- | --- |
| `catalogNotFound` | The repository does not exist, has no published release yet (a draft or pre-release does not count), the latest release has no `catalog.json`, or you mistyped `owner/repo`. A private repository without a token also looks like this on GitHub's side. |
| `catalogUnauthorized` | The token is missing, expired, or does not have read-only **Contents** access to that repository; or GitHub rate-limited the request. |
| `catalogInvalid` | `catalog.json` or a package breaks a rule: bad JSON or schema, an `id` that is `famlin` or does not match the pattern, mismatched `id` or `style`, a wrong sha256, a file over its size limit, a font that is not woff2 or has a disallowed licence, or failing contrast. Run `npm run validate` in the catalog repository to find which. |
| `catalogNetwork` | The Famlin server could not reach `api.github.com` (firewall, DNS, proxy or GitHub being down). Try again, then check the server's outbound network access. |
| `catalogExists` | That repository is already added as a catalog (owner and repository are compared ignoring case). |

Installing or updating a theme can fail with one of these codes:

| Code | Likely cause |
| --- | --- |
| `themeChecksum` | A downloaded package or font does not match the sha256 in `catalog.json`: the release assets were changed or rebuilt after `catalog.json` was written. Publish a fresh release. |
| `themeTooLarge` | A package is over 64 KB or a font over 512 KB. |
| `themeInvalid` | The package is not valid JSON or breaks the schema (an unknown key, a bad colour, shadow or font stack), its `id`, `style` or dark variant disagrees with `catalog.json`, the fonts it declares differ from the ones the catalog lists, an asset is missing from the release, or a font is not a woff2 file. Run `npm run validate`. |
| `themeContrast` | Light or dark colours miss WCAG AA 4.5:1, see [Contrast rules](#contrast-rules). |
| `themeIdTaken` | The id is `famlin`, is already installed from another catalog, or is already installed from this one: Install never replaces or downgrades an installed theme, use **Update** for a newer version (or remove the theme first). |
| `themeNoUpdate` | The catalog has no newer version than the installed one (or the theme's catalog was removed). |

If a theme installs but looks wrong, check that its `style` is the one you intended (the style changes layout, not just colours), and that `primaryTint` and `border` are visible against `surface`.
