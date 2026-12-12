<p align="center">
  <img src="assets/github-banner.png" alt="Famlin banner">
</p>

# Famlin

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/TimVanOnckelen/famlin/ci.yml?branch=main&label=CI)](https://github.com/TimVanOnckelen/famlin/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/TimVanOnckelen/famlin)](https://github.com/TimVanOnckelen/famlin/releases)
[![Docker image](https://img.shields.io/badge/ghcr.io-timvanonckelen%2Ffamlin-2496ED?logo=docker&logoColor=white)](https://github.com/TimVanOnckelen/famlin/pkgs/container/famlin)
[![Last commit](https://img.shields.io/github/last-commit/TimVanOnckelen/famlin)](https://github.com/TimVanOnckelen/famlin/commits/main)
[![GitHub stars](https://img.shields.io/github/stars/TimVanOnckelen/famlin?style=flat)](https://github.com/TimVanOnckelen/famlin/stargazers)

> 🤖 **AI-Assisted Project.** This codebase is developed with the assistance of AI. Code generation, architecture design, and development workflows leverage AI tooling.

> 🧪 **Pre-1.0.** Famlin is in daily use and reasonably stable, but it hasn't reached 1.0 yet. Breaking changes are still possible; they're marked in the release notes, so read those before you upgrade. As with any self-hosted app that holds family photos, keep [scheduled backups](https://famlin.app/docs/maintenance#scheduled-backups) on.

**Private, self-hosted family updates — your family, on your own server.**

Famlin is a small social network for one family (or a few related ones): share updates, photos and videos, milestones, polls and trips with the people who matter, without handing any of it to a social media company. You run it on your own hardware, and only the people you invite can get in.

- **Self-hosted** — one Docker Compose stack on a NAS, a VPS or a home server.
- **Private by default** — a post is only visible to members of the families it was shared with, and a *circle* narrows that further to a smaller group within one family.
- **Apps everywhere** — free official [iOS](https://apps.apple.com/us/app/famlin/id6786783660) and [Android](https://play.google.com/store/apps/details?id=be.xeweb.famlin) apps, a web app served from the same server, and an admin UI at `/admin`.

## Features

- **One feed, several families** — belong to more than one family and filter between them, or share a post with several at once.
- **More than plain posts** — milestones that stand out, polls for family decisions, events with RSVPs, trips as a shared travel journal with check-ins, and shared albums anyone in the family can add to.
- **Gift lists** — wishlists for an occasion, with an optional private Secret Santa draw.
- **Family Wiki** — recipes, house instructions and traditions in pages everyone can edit.
- **Calendar subscription** — your families' events in Google Calendar, Apple Calendar or Outlook through a personal iCal feed.
- **Stories** — a photo that's visible for 24 hours, with reactions and private replies. Pin the good ones as Highlights.
- **Reactions, comments and @mentions**, with photos and videos in comments too.
- **Chat** — optional family chats plus private one-to-one messages with people you currently share a family with.
- **Your photos, your storage** — uploads stay on your server, and you can link existing albums from [Immich](https://immich.app) or a local folder.
- **Who's in the photo** — Immich face recognition tags the family members in linked albums and, with the optional upload mirror, in photos uploaded to Famlin too. Filter the Photos view by person.
- **Flexible login** — email and password, any OpenID Connect provider (Google, Microsoft, Authentik, Keycloak, …), or Sign in with Apple. Invite links make joining easy.
- **Your brand, your look** — set your family's name, color and logo, and offer extra themes from a theme catalog.
- **Family admins** — let a trusted member manage their own family's settings, invites and circles.
- **Multilingual** — English, Dutch, Simplified Chinese, European and Brazilian Portuguese, French and Spanish.
- **Backups and restore** — scheduled (optionally encrypted) backups, a full export, and restore from the admin UI or the first-run screen.
- **Integrations** — a personal API with access tokens, and signed outbound webhooks (Home Assistant, n8n, …).

📖 Full documentation: **[famlin.app/docs](https://famlin.app/docs)** · 🌐 Website: **[famlin.app](https://famlin.app)** · 📝 [Changelog](CHANGELOG.md)

## Screenshots

<p align="center">
  <img src="website/assets/images/screenshots/feed.webp" alt="The Famlin feed on a phone: a birthday milestone post and a photo post, with a filter for each family" width="200">
  <img src="website/assets/images/screenshots/trips.webp" alt="A Famlin trip journal with check-ins" width="200">
  <img src="website/assets/images/screenshots/story.webp" alt="A Famlin story with reaction buttons and a private reply field" width="200">
  <img src="website/assets/images/screenshots/chat.webp" alt="A Famlin family chat" width="200">
</p>
<p align="center">
  <img src="website/assets/images/screenshots/web-feed.webp" alt="The Famlin web app's feed on a desktop browser" width="820">
</p>

## Table of contents

- [Screenshots](#screenshots)
- [Get the app](#get-the-app)
- [Self-hosting](#self-hosting)
- [Development](#development)
- [Project structure](#project-structure)
- [Community](#community)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Get the app

The official apps are free. Both ask for your server's address on first launch, so the same download works for every Famlin server.

- [**App Store**](https://apps.apple.com/us/app/famlin/id6786783660) (iOS)
- [**Google Play**](https://play.google.com/store/apps/details?id=be.xeweb.famlin) (Android)
- **Android without Google Play** — download the `.apk` from the [latest release](https://github.com/TimVanOnckelen/famlin/releases/latest). It's signed differently from the Play Store version, so uninstall one before installing the other.

Family members who'd rather not install anything can open your server's address in a browser.

## Self-hosting

Not sure how to run it? [Choose your installation](https://famlin.app/docs/choose-installation) helps you pick the easiest route (Umbrel, Home Assistant, Synology, a rented server or Docker).

You need a machine with Docker. Famlin ships as a pre-built multi-arch image (`linux/amd64` + `linux/arm64`) at [`ghcr.io/timvanonckelen/famlin`](https://github.com/TimVanOnckelen/famlin/pkgs/container/famlin), so no source checkout is needed.

On a fresh Debian or Ubuntu server, the one-line installer sets up Docker, Famlin, optional HTTPS and automatic updates ([read it first](scripts/install.sh), or see the [VPS guide](https://famlin.app/docs/install-vps)):

```bash
curl -fsSL https://famlin.app/install.sh | sh
```

Or run the Compose stack yourself:

```bash
mkdir famlin && cd famlin
curl -LO https://github.com/TimVanOnckelen/famlin/releases/latest/download/docker-compose.yml
# No .env needed: secrets are generated on first start. Optionally download env.example as .env to override settings.
docker compose up -d
```

Then open `http://your-server:3000/admin`. A fresh install has no users, so you'll see a one-time setup screen to create your admin account. From there you create your family, invite people, and optionally set up SSO, email and media integrations.

For production, put Famlin behind HTTPS: your own reverse proxy (set `TRUST_PROXY=true` in `.env` when you do), or one of the overlays attached to every release — `docker-compose.caddy.yml` (Caddy with automatic Let's Encrypt) or `docker-compose.tunnel.yml` (Cloudflare Tunnel).

New installs run a daily backup into the `famlin-backups` volume. Copy that volume to another disk or machine, and keep the `famlin-db-data`, `famlin-db-secret`, `famlin-uploads` and `famlin-data` volumes in your server backups too.

Read more in the docs:

- [Server setup](https://famlin.app/docs/server-setup) — reverse proxies, Synology Container Manager, and a read-only demo mode
- [Admin configuration](https://famlin.app/docs/admin-configuration) — SSO (including Google and Apple), Immich and local folders, branding
- [Inviting family](https://famlin.app/docs/inviting-family) and [Managing users and content](https://famlin.app/docs/managing-users-and-content)
- [Maintenance](https://famlin.app/docs/maintenance) — updates, pinning a version, backups, and building from source
- [Security](https://famlin.app/docs/security) — how Famlin protects your family's data, and what you're responsible for

## Development

You need Docker and Node.js (`^20.19.0` or `>=22.12.0`). The full guide is the [developer quick start](https://famlin.app/docs/developers/quick-start).

```bash
docker compose up --build    # backend on http://localhost:3000, hot reload via docker-compose.override.yml
```

In a second terminal, load sample data (a "Familie de Vries" family; log in as `admin@example.com` / `test123456`):

```bash
docker compose exec famlin-backend npx prisma db seed
```

**Web app** — `web/` and the shared `packages/api-client` are npm workspaces at the repo root:

```bash
npm install        # repo root: links and builds @famlin/api-client
npm run dev:web    # Vite dev server on http://localhost:5174, /api proxied to the backend
```

**Mobile app** — uses a development build (`expo-dev-client`), not Expo Go:

```bash
npm install        # repo root first: mobile's @famlin/api-client dependency is built by it
cd mobile
cp .env.example .env
npm install
npm run ios        # or: npm run android (needs Xcode / Android Studio)
```

Leaving the server field empty at login uses `EXPO_PUBLIC_API_URL` from `mobile/.env`: `http://localhost:3000` on the iOS simulator, `http://10.0.2.2:3000` on the Android emulator.

**Admin and shared UI** — run `npm ci` once at the repo root, then
`npm run dev:admin`. Browser primitives and
independent compositions live in `packages/ui`; shared values live in
`packages/design-tokens`. See the [shared UI guide](docs/developers/shared-ui.md)
for ownership, checks and token generation. Web and mobile keep their current UI.

**Tests** — `cd backend && npm run test:docker` runs the backend suite inside the dev container against a separate test database. `npm test` in `web/`, `mobile/` and `packages/api-client/` runs their unit tests, and `e2e/` holds Playwright smoke tests against a running instance (see [e2e/README.md](e2e/README.md)).

**Before opening a PR** — run `npx tsc --noEmit` in each package you touched, `npm run format` from the repo root (CI checks formatting), and `npm run check:locales` if you added UI strings (every string needs all seven locales).

Useful commands:

```bash
docker compose logs -f famlin-backend                                        # follow backend logs
docker compose down -v && docker compose up --build                          # reset the database
docker compose exec famlin-backend npx prisma migrate dev --name description # create a migration
docker compose exec famlin-backend npx prisma studio                         # browse the database
```

## Project structure

```
famlin/
  backend/                 Fastify + Prisma API, Docker image
    admin/                 React + Vite admin UI (served at /admin)
  web/                     React + Vite member-facing web app (served at /)
  mobile/                  Expo React Native app (iOS + Android)
  packages/api-client/     shared API/data layer for web + mobile + admin
  packages/design-tokens/  JSON tokens, typed exports and generated CSS
  packages/ui/             shared browser components (admin consumer)
  e2e/                     Playwright end-to-end smoke tests
  docs/                    Docusaurus documentation (famlin.app/docs)
  website/                 landing page (famlin.app)
  design/                  styleguide, the source of the design tokens
  deploy/                  Umbrel and CasaOS app store packaging
  scripts/                 one-line installer and CI helper scripts
  docker-compose.yml       production stack (pre-built image)
  docker-compose.override.yml  local development with hot reload
```

The [architecture overview](https://famlin.app/docs/developers/architecture) explains how the pieces fit together, and there's an [API reference](https://famlin.app/docs/developers/api) for building your own scripts and integrations.

## Community

- 💬 **Questions and self-hosting help** — [GitHub Discussions](https://github.com/TimVanOnckelen/famlin/discussions)
- 🐛 **Bugs and feature requests** — [open an issue](https://github.com/TimVanOnckelen/famlin/issues/new/choose)
- 🔒 **Security issues** — please report them privately, see [SECURITY.md](SECURITY.md)

### Contributing

Contributions are welcome, whether that's code, docs, translations or bug reports. Before opening a pull request, please read:

- [CONTRIBUTING.md](CONTRIBUTING.md) — how to contribute
- [AI-GUIDELINES.md](AI-GUIDELINES.md) — how to use AI responsibly when working on Famlin
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

Working with an AI coding agent? [AGENTS.md](AGENTS.md) is the architecture reference and rule book it (and you) should follow. Translations are welcome too: `en.json` in each app's `i18n/locales/` folder is the source.

### Supporting the project

If Famlin is useful to your family, you can [sponsor its development](https://github.com/sponsors/TimVanOnckelen), star the repository, or help another self-hoster in Discussions.

### Contributors

Thanks to everyone who has contributed to Famlin!

<!-- Generated by .github/workflows/contributors.yml (bots and AI accounts excluded) — don't edit by hand. -->
<!-- CONTRIBUTORS:START -->
<a href="https://github.com/TimVanOnckelen"><img src="https://avatars.githubusercontent.com/u/2817556?v=4&s=64" width="64" height="64" alt="TimVanOnckelen" title="TimVanOnckelen" /></a>
<a href="https://github.com/gsomoza"><img src="https://avatars.githubusercontent.com/u/106219?v=4&s=64" width="64" height="64" alt="gsomoza" title="gsomoza" /></a>
<a href="https://github.com/codewec"><img src="https://avatars.githubusercontent.com/u/4204501?v=4&s=64" width="64" height="64" alt="codewec" title="codewec" /></a>
<a href="https://github.com/mprazz"><img src="https://avatars.githubusercontent.com/u/23500620?v=4&s=64" width="64" height="64" alt="mprazz" title="mprazz" /></a>
<a href="https://github.com/adamgerges"><img src="https://avatars.githubusercontent.com/u/105960929?v=4&s=64" width="64" height="64" alt="adamgerges" title="adamgerges" /></a>
<a href="https://github.com/raphaklaus"><img src="https://avatars.githubusercontent.com/u/901936?v=4&s=64" width="64" height="64" alt="raphaklaus" title="raphaklaus" /></a>
<a href="https://github.com/pun4m-srestha"><img src="https://avatars.githubusercontent.com/u/221304877?v=4&s=64" width="64" height="64" alt="pun4m-srestha" title="pun4m-srestha" /></a>
<a href="https://github.com/TremorsCreed"><img src="https://avatars.githubusercontent.com/u/78454488?v=4&s=64" width="64" height="64" alt="TremorsCreed" title="TremorsCreed" /></a>
<!-- CONTRIBUTORS:END -->

## Troubleshooting

### `npm install` in `mobile/` fails with `tsc: command not found`

Run `npm install` in the repo root first — mobile's `@famlin/api-client` `file:` dependency is built by the root workspace install.

## License

Famlin is released under the [MIT License](LICENSE).
