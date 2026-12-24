---
sidebar_position: 2
---

# Architecture

This is the high-level map of Famlin. See [Backend reference](./backend-reference.md) for implementation details and the [API reference](./api-reference/famlin-api) for exact endpoint schemas.

## Repository layout

| Path | Purpose |
| --- | --- |
| `backend/` | Fastify, TypeScript, Prisma, and Postgres API |
| `backend/admin/` | React + Vite admin UI, served at `/admin` |
| `web/` | Member-facing React + Vite app, served at `/` |
| `mobile/` | Expo / React Native app for iOS and Android |
| `packages/api-client/` | Shared API, domain types, and React Query helpers |
| `packages/design-tokens/` | Platform-independent design values and generated CSS |
| `packages/ui/` | Shared browser primitives used by the admin UI |
| `deploy/` | Packaging for third-party app stores |
| `docs/` | This Docusaurus documentation site |
| `website/` | Static marketing site at `famlin.app` |

The root `docker-compose.yml` defines the production stack. `docker-compose.override.yml` adds local hot-reload development settings.

## System overview

```mermaid
flowchart LR
  family(["Family members"]):::people
  admin(["Administrators"]):::people

  subgraph apps["Clients"]
    mobile["Mobile app"]:::app
    web["Web app"]:::app
    adminui["Admin UI"]:::app
  end

  subgraph server["Your Famlin server"]
    backend["Fastify backend"]:::server
    db[("Postgres")]:::store
    files[("Photo and video storage")]:::store
  end

  optional["Optional SSO, push, email,<br/>and external photo libraries"]:::optional

  family --> mobile
  family --> web
  admin --> adminui
  mobile --> backend
  web --> backend
  adminui --> backend
  backend --> db
  backend --> files
  backend -.-> optional
```

A deployment serves the API, member web app, and admin UI from one backend container, with Postgres alongside it. Photos and videos use local storage by default or an S3-compatible service. External identity, notification, and media providers are optional.

## Request lifecycle

1. A client calls the Fastify API using a session token, personal API token, or media token where appropriate.
2. The backend authenticates the caller and applies family and circle visibility rules.
3. Routes validate input and delegate domain work to services.
4. Prisma reads or writes Postgres; media services handle uploaded or linked photos and videos.
5. Committed changes emit domain events. Subscribers handle notifications and other side effects without making the request depend on them.

Background jobs handle backups, expired stories, memories, linked-album changes, and system checks.

## Backend structure

| Location | Responsibility |
| --- | --- |
| `backend/src/routes/` | HTTP endpoints, validation, and authorization |
| `backend/src/services/` | Domain logic and integrations |
| `backend/src/plugins/` | Fastify authentication and request plumbing |
| `backend/src/events.ts` | Typed in-process domain events |
| `backend/src/subscribers/` | Notification and other event reactions |
| `backend/src/jobs/` | Scheduled background work |
| `backend/prisma/` | Schema, migrations, and development seed data |

Member-facing list endpoints use cursor pagination. Posts, comments, and users are hard-deleted rather than soft-deleted.

## Core design rules

- **Family membership is the main authorization boundary.** Every member-facing content query is scoped to the caller's families. Private conversations are the intentional exception: their two explicit participants are still allowed only while they currently share at least one family, checked live on every route and upload read.
- **Circles only narrow access.** They cannot grant access to someone outside the family. Member-facing queries must use the shared visibility helpers so private content is not exposed accidentally.
- **Uploads are authorized per request.** An unguessable media URL is not treated as permission to read it. Participant-only chat uploads are authorized through the conversation's current shared-family boundary, not through a saved participant snapshot.
- **Configuration is split by lifetime.** Startup environment variables configure the process and storage; most runtime settings live in the database and are managed in `/admin`.
- **Upload limits are runtime settings.** `maxAttachments` (default 10, 10–50), `maxVideoDurationSeconds` (120, 10–1800) and `maxUploadSizeMb` (200, 10–2048) live in the `Setting` table and reach clients as `limits` on `GET /api/auth/server-info`, advertised by the `configurableLimits` feature. Clients read them through api-client's `resolveServerLimits()`, which falls back to 10/120/200 on older servers. The server enforces the attachment count (posts, comments, album photos, trip check-ins) and the per-file size; video length is checked only by the clients before upload. The attachment minimum is 10 because installed app versions that predate the setting hardcode 10.
- **Public origins come from the request.** Behind a reverse proxy, forwarded headers are trusted only when `TRUST_PROXY=true`.
- **Interface text is translated.** Apps and server-rendered messages use locale keys rather than hardcoded user-facing strings.

The user-facing implications are covered in [Security](/security).

## Data model at a glance

The main model groups are:

- **Identity and audiences:** `User`, `Group`, `GroupMember`, `Circle`, `CircleMember`, `ChatConversation`, and `ChatConversationParticipant`
- **Family and conversation content:** `Post`, `Comment`, `Like`, `Favorite`, `Story`, `ChatMessage`, `WikiPage`, and gift-list models
- **Media:** `Upload`, `UploadSource`, `UserImmichConnection`, `MediaAlbumLink`, and `MediaPersonLink`
- **Runtime state:** `Setting`, `Notification`, `PushToken`, `ApiToken`, `Device`, `DiagnosticReport` (scroll performance reports members chose to send to their admins, pruned after 30 days — see [Mobile scroll diagnostics](./mobile-performance.md)), and backup/job status models

A post belongs to one family and can optionally belong to one circle. Its open `type` plus handler-owned `typeData` supports updates, milestones, polls, events, trips, albums, and gift lists. Cross-posting creates linked sibling posts in multiple families while preserving each family's access boundary.

Chat has one conversation model: `FAMILY` conversations preserve the existing group-chat API, while `PRIVATE` conversations are canonical one-to-one pairs. A private conversation remains accessible only while the participants still share a family; losing and later regaining that relationship changes visibility without rewriting or transferring the stored messages. Direct-message uploads are conversation-scoped, and `new_direct_message` notifications carry generic push copy plus a conversation id, never message text.

See [`backend/prisma/schema.prisma`](https://github.com/TimVanOnckelen/famlin/blob/main/backend/prisma/schema.prisma) for fields and relations, and [Backend reference](./backend-reference.md#data-model) for the design rationale.

## Extension points

| Extension | Location | Examples |
| --- | --- | --- |
| Post type handlers | `backend/src/services/postTypes/` | Polls, events, trips, albums, gift lists |
| Media providers | `backend/src/services/media/` | Immich and local photo libraries |
| Notification channels | `backend/src/services/notificationChannels/` | Push and email |

Registries make these capabilities explicit. Persisted post-type and provider ids must remain stable because existing installations store them.

## Clients and shared code

Mobile and web use `@famlin/api-client` for API calls and domain types. Each platform supplies its own token-storage adapter. The admin UI additionally uses `@famlin/ui` and `@famlin/design-tokens`; see [Shared UI](./shared-ui.md).

The backend serves the production web and admin builds. During development, each frontend can run through Vite or Expo against the same API.

### Web theming

The web app can be restyled by a theme (issue #542). Members pick one in the theme store at `/profile/themes` (`pages/ThemeStorePage.tsx`, linked from Profile → Appearance by `components/AppearanceSummary.tsx`; `PATCH /api/auth/me {uiTheme}`), admins choose what is offered in `/admin/themes` (`ThemesPage.tsx`). A theme is a set of attributes on `<html>`: `data-theme="<id>"`, `data-style="<style>"` (omitted for `flat`), `data-scheme="dark"` (the dark variant is active) and `data-theme-dark` (the theme has a dark variant). The built-in `famlin` theme sets **no attributes**, so an unthemed page is exactly what it always was.

`web/public/theme-boot.js` is loaded synchronously from `<head>` (the CSP is `script-src 'self'`, so it can't be inline) and sets those attributes before first paint, from the theme this browser last drew (`localStorage` key `famlin.theme`, `{id, style, dark}`), else from the attributes the server injected for its default theme. `web/src/utils/theme.ts` (`applyTheme`, `WEB_THEME_LEVEL`, `THEME_STORAGE_KEY`) and `hooks/useUiTheme.ts` (wired in `App.tsx`) keep it current at runtime. Resolution order: the member's `uiTheme` if it is offered and this client can draw it, else the server default, else `famlin`.

**Theme store.** Web: `ThemeStorePage` lists the `GET /api/themes` entries this client can draw (`minClient.web <= WEB_THEME_LEVEL`), filter chips come from the themes' `tags` (only tags present), and each card draws `ThemeThumb` (`web/src/components/ThemeThumb.tsx/.css`: one hand-drawn mock per built-in **style**, selected by `thumbKind(id, style)` — `famlin` (the only one keyed on an id), `social`, `glass`, `bevel`, `glossy` — and a generic token-driven swatch for an unknown style). Every non-`famlin` mock is coloured from the theme's own tokens, not literals: the thumb root carries `data-theme=<id>` (so the theme's stylesheet scopes its `--fam-*` tokens to it) and the `theme-thumb-tokens` class maps them to `--tt-*` variables the mock's CSS reads; a thumbnail depicts another theme, so it never uses the active one's. The store card also shows "by *name*" from the entry's `author` (a link to `https://github.com/<github>` via `themeAuthorUrl()` in api-client, `rel="noopener noreferrer nofollow"`, when the author gave a login). **Preview** calls `applyTheme(..., {remember: false})` and always reverts (Cancel, leaving the page) to the resolved current theme; **Apply** saves `uiTheme` and `useUiTheme` redraws. Mobile: `ThemeThumb` (`components/ThemeThumb.tsx`) ports the same drawings with Views (two-tone instead of gradients), coloured from the theme's tokens (`getThemeTokens`), and falls back to `ThemeSwatch`; the author is plain text ("by *name*"). There is no in-app restart on mobile: `expo-updates`' `reloadAsync` would add a native module and change OTA behaviour, so "Restart and apply" saves the choice and asks the member to close and reopen Famlin (in `__DEV__` it calls `DevSettings.reload()`). If a restart mechanism is added later, only `ThemesScreen.apply` needs to change.

Rule for CSS: style new rules with the token variables in `web/src/index.css` (radii such as `--r-input`, shadows such as `--shadow-fab`/`--shadow-knob`, fonts `--fam-font-body`/`--fam-font-mono`, `--fam-focus-ring`), never literal values, so a theme can override them in one place. Colors follow the existing `--fam-*` rule (see [Branding](./backend-reference.md#branding)).

### Theme tokens and mobile theming

**Token sources.** Famlin ships **no theme besides `famlin`** (the `:root` defaults): Social, Classic 95, Glass and Glossy '07 live in the official catalog repository (`TimVanOnckelen/famlin-themes`) and reach a server as installed catalog themes. A theme package is one JSON file (`id`, `style`, `light.color`, `shape.web`/`shape.mobile`, `elevation.web`/`elevation.mobile`, `type`), and the design-tokens generator (`scripts/themes.mjs`, which reads `src/themes/*.json` — absent today, so `generate`/`check` emit nothing for themes) is kept working and tested over the four real packages in `packages/design-tokens/tests/fixtures/themes/` (`tests/themes.test.mjs` asserts WCAG AA contrast (4.5:1) for text on `bg`/`surface` and white on `primary`, and the generated CSS shapes). The backend's runtime port (`services/themeCatalogs/tokens.ts`) is proven equal to the generator by `backend/tests/theme-catalogs-parity.test.ts`, which imports the generator and computes the expected output over those fixtures. The generated CSS is scoped to `:root[data-theme='<id>'], [data-theme='<id>']` (the first beats `index.css`'s `:root` by specificity, not import order; the second lets a preview element carry a theme); the neutrals (`--fam-bg`, `--fam-surface`, `--fam-border`, text colours) are `!important` so they win over the inline variables branding sets on `<html>`, while the primary family is not, so a family's brand colour stays the accent. `web/src/themes/index.ts` imports only the built-in *style* sheets (`web/src/themes/styles/`, keyed on `data-style`, never on a theme id, so a catalog theme under any id draws like the old built-in did); the theme's own stylesheet is the server-generated `cssUrl` link. The `famlin` theme has no file: it is the `:root` defaults.

**Layout is separate from style.** A package's optional `layout` (`webNav`, `mobileTabBar`, `webShortcutsColumn`, `webComposerCard`; defaults per style in `STYLE_LAYOUT_DEFAULTS`, resolved by the server and by `resolveThemeLayout()` in the api-client) says where menus go; web keys structural rules on `data-nav` (`web/src/themes/layouts/`: `topbar.css`, and `menus.css` for `dock`, `rail`, `header` and `drawer`, whose menu button and slide-out state live in `AppShell`) and mobile on `uiLayout`, while `data-style`/`uiStyle` stay for the skin. Never key either on a theme id.

**Adding a theme:** add it to the catalog repository (see [Creating themes](/docs/creating-themes)); nothing in this repository changes. Only a new *style* needs Famlin code: a style sheet in `web/src/themes/styles/`, the mobile style components, a `THEME_STYLES` entry (`backend/src/services/themes.ts`, `themeCatalogs/tokens.ts`), an api-client/mobile style name and, for phone-only values, a `MOBILE_STYLE_OVERLAYS` entry keyed by **style**. Never rename a shipped id. Admins must tick an installed theme to offer it.

**Installed (catalog) themes and client level 4.** A theme an admin installed from a catalog has `source: 'catalog'`, a `version` and a `cssUrl` (`/themes/<id>/<version>/theme.css`) in `themes.offered` (server-info), and its mobile-format `tokens` in `GET /api/themes` only; `resolveUiTheme` copies `cssUrl` into the `ResolvedTheme` (and `community: true`). Its `minClient` is at least 4, the level of "runtime theme tokens": `WEB_THEME_LEVEL` and `MOBILE_THEME_LEVEL` are both 4. Web: `applyTheme` (`utils/theme.ts`) keeps exactly one `<link rel="stylesheet" data-theme-css href=cssUrl>` in `<head>` for an installed theme (added before the attributes, removed for a built-in) and stores `cssUrl` in the `famlin.theme` entry; `public/theme-boot.js` inserts the stored link before first paint. Both only ever use a same-origin path starting with `/themes/` (`isThemeCssPath`), never an arbitrary stored or server-sent URL. `ThemeThumb` draws an installed theme's style miniature from its tokens (it loads the theme's stylesheet so those tokens exist while another theme is active) and the store shows a **Community** label. Mobile: the theme cache entry (`famlin_theme_entries`, per server + account) also holds `{version, tokens}` for an installed theme; `cacheResolvedTheme` takes the tokens from `GET /api/themes` (the store passes what it fetched; a refresh with server-info alone reuses the cached tokens for the same version, else fetches them), and `applyThemeTokens(id, scheme, cachedTokens)` uses the cached tokens (the app bundles none; `famlin` is the stock look and tokens can never replace it), validated by `validateThemeTokens`, with `MOBILE_STYLE_OVERLAYS` (keyed by style) supplying the structural keys a package omits (known keys only, type/range checked, core palette required; anything malformed draws `famlin`). The theme's `style` field drives the built-in style components, and the style's structural colours (bevel edges, title bars, glass pills) from `MOBILE_STYLE_OVERLAYS` sit underneath the package's own colours. Mobile uses the system font for installed themes.

**Mobile.** The app applies the cached theme (per server + account, `mobile/src/themes/index.ts` `loadCachedTheme`) in `BrandedRoot` before branding at cold start, overwriting `colors`/`radii`/`elevation` in place; a change reaches the app on its next cold start. Profile → Appearance (`AppearanceSection`) is a summary row that opens the `Themes` route (`ThemesScreen`, registered in `AuthenticatedScreens.tsx`; `hooks/useThemeCatalog.ts` is the shared catalog/choice logic); picking a card opens `ThemeApplySheet`. Style values live in mutable token modules in `mobile/src/constants/`: `radii.ts` (the corner-radius scale), `fonts.ts` (the Nunito weights), `elevation.ts` (named shadow presets, spread as `...elevation.card`; the tinted `fab` and `tripGlow` presets leave `shadowColor` to the call site) and `uiStyle.ts` (the active built-in style, `flat` by default). Like `colors`, they are overwritten in place before any screen module loads, because `StyleSheet.create()` captures their values at import time.

- Use the tokens in new styles instead of literal radii, font names or shadow blocks. A radius that is half the element's size (a circle) is geometry, not a token, and stays a number.
- Built-in styles (`style` in the theme JSON/catalog entry, `data-style` on web; the themes named below are the official catalog's): `flat` (Famlin), `bevel` (Classic 95: raised/sunken edges from `--fam-bevel-*` / `colors.bevel*`), `glass` (Glass: translucent surfaces over a `glassFrom`→`glassTo` gradient, blurred with `backdrop-filter` on web and `expo-blur` on mobile via `GlassBackdrop`) `glossy` (Glossy '07: pinstriped page, steel-blue glossy navigation bars and a black glossy tab bar, white grouped-list cards, shiny buttons; the gloss is drawn with hard-stopped CSS gradients on web and as banded views (`GlossBar`) plus a sheen overlay in `Button` on mobile, from the `colors.gloss*` tokens) and `social` (Social: top navigation on web and mobile, edge-to-edge feed blocks via `radii.feedBlock` and `colors.feedGap`). Web style sheets live in `web/src/themes/styles/<style>.css`, every rule scoped under `[data-style='<style>']`, so `famlin` stays untouched. A style that needs a newer client engine raises the theme's `minClient` (web `WEB_THEME_LEVEL`, mobile `MOBILE_THEME_LEVEL`, both 3 today, raised for `glossy`); an unknown style is drawn with the stock layout, so a style that only refines layout needs no bump.
- A dark variant (`dark` block in the JSON, `hasDark`) is applied under `data-scheme='dark'` on web and by `applyThemeTokens(id, scheme)` on mobile, following the system colour scheme.
- `mobile/src/components/style/` holds the style components later built-in styles hook into: `Surface` (cards and sections), `Bar` (headers), `Button` (primary actions, wrapping `TouchableOpacity`) and `StyledTabBar` (MainTabs' `tabBar`). With `flat` they add nothing to the styles they are given.
- Mobile style layouts (all gated on `uiStyle.current`, so `flat` renders the stock tree): `StyledTabBar` picks `SocialTabBar` (with `SocialHeader` above the row on Feed), `TaskbarTabBar` (bevel, Start-style taskbar), `GlossyTabBar` (glossy, black glossy bar with the navigator's icons) or `FloatingTabBar` (glass; `FLOATING_BAR_CLEARANCE` is the bottom padding scenes and the feed list reserve). `TitleBar` (gradient window caption, used by `ScreenHeader` under bevel) and `bevel.tsx` (`BevelInner`/`bevelOuterStyle`, the double 2px raised/sunken edge shared by `Surface` and `Button`) are the bevel primitives; `FeedChrome.tsx` holds the feed's per-style pieces (`BevelFeedHeader`, `SocialComposer`, `GlassTitle`, `GlassFloatingButtons`, `QuickLinks`, `FilterChip`). `MainTabs` drops the FAB under bevel and on Feed under social/glass, and swaps Chat for Notifications under social (`useChatEntry`/`useOpenSearch` share the chat and search entry points; `stores/feedFilterStore.ts` publishes the feed's family filter to chrome outside the feed and is cleared on logout). Phone-only token values (badge, love, chip, title-bar colours, Glass's 26 card radius) live in `MOBILE_STYLE_OVERLAYS` in `mobile/src/themes/index.ts`, layered over the shared theme tokens by `applyThemeTokens`.
- Web layouts: `hooks/useThemeStyle.ts` returns the current `data-style` (via `useSyncExternalStore` on `<html>`), so markup only one style needs is mounted only then: Social's `SocialNav` link column and `SocialComposer` card in `FeedPage`, and its search pill in `AppShell`. `AppShell` also sets `--shell-brand-name` on the shell under bevel so Classic 95's title-bar caption shows the server's brand name instead of a hardcoded string.

## Further reading

- [Backend reference](./backend-reference.md) — routes, models, uploads, authentication, and background services
- [Using the API](./api.md) — authentication, pagination, errors, and examples
- [API reference](./api-reference/famlin-api) — generated endpoint and schema documentation
- [Quick start](./quick-start.md) — run the stack locally
- [Contributing](./contributing.md) — development and pull-request conventions
