<p align="center">
  <img src="assets/github-banner.png" alt="Famlin banner">
</p>

# Famlin

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/TimVanOnckelen/famlin/ci.yml?branch=main&label=CI)](https://github.com/TimVanOnckelen/famlin/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/TimVanOnckelen/famlin)](https://github.com/TimVanOnckelen/famlin/releases)
[![Docker image](https://img.shields.io/badge/ghcr.io-timvanonckelen%2Ffamlin-2496ED?logo=docker&logoColor=white)](https://github.com/TimVanOnckelen/famlin/pkgs/container/famlin)

**Private, self-hosted family updates — your family, on your own server.**

Famlin is a small social network for one family (or a few related ones): share updates, photos and videos, milestones, polls and trips with the people who matter, without handing any of it to a social media company. You run it on your own hardware, and only the people you invite can get in.

- **Self-hosted** — one Docker Compose stack on a NAS, a VPS or a home server.
- **Private by default** — a post is only visible to members of the families it was shared with, and a *circle* narrows that further to a smaller group within one family.
- **Apps everywhere** — free official [iOS](https://apps.apple.com/us/app/famlin/id6786783660) and [Android](https://play.google.com/store/apps/details?id=be.xeweb.famlin) apps, a web app served from the same server, and an admin UI at `/admin`.

<p align="center">
  <img src="website/assets/images/screenshots/feed.webp" alt="The Famlin feed on a phone: a birthday milestone post and a photo post, with a filter for each family" width="200">
  <img src="website/assets/images/screenshots/trips.webp" alt="A Famlin trip journal with check-ins" width="200">
  <img src="website/assets/images/screenshots/story.webp" alt="A Famlin story with reaction buttons and a private reply field" width="200">
  <img src="website/assets/images/screenshots/chat.webp" alt="A Famlin family chat" width="200">
</p>
<p align="center">
  <img src="website/assets/images/screenshots/web-feed.webp" alt="The Famlin web app's feed on a desktop browser" width="820">
</p>

## Project status

🧪 **Pre-1.0, in daily use.** Breaking changes are still possible and are marked in the release notes, so read those before you upgrade. As with any self-hosted app that holds family photos, keep [scheduled backups](https://famlin.app/docs/maintenance#scheduled-backups) on.

🤖 **Built with AI assistance.** AI tooling helps write the code. A human maintainer decides what gets built and reviews what ships, and every pull request runs through automated tests. See the [AI guidelines](AI-GUIDELINES.md) and how Famlin [protects your data](https://famlin.app/docs/security).

## Features

**Share**

- **One feed, several families** — filter between them, or share a post with several at once.
- **More than plain posts** — milestones, polls, events with RSVPs, trip journals with check-ins, and shared albums.
- **Stories** — a photo that's visible for 24 hours, with reactions and private replies. Pin the good ones as Highlights.
- **Reactions, comments and @mentions**, with photos and videos in comments too.

**Together**

- **Chat** — optional family chats, plus private one-to-one messages.
- **Family Wiki** — recipes, house instructions and traditions in pages everyone can edit.
- **Gift lists** — wishlists for an occasion, with an optional private Secret Santa draw.
- **Calendar subscription** — your families' events in Google Calendar, Apple Calendar or Outlook.

**Photos**

- **Your photos, your storage** — uploads stay on your server, and you can link albums from [Immich](https://immich.app) or a local folder.
- **Who's in the photo** — Immich face recognition tags family members, in linked albums and (with the optional upload mirror) in photos uploaded to Famlin. Filter the Photos view by person.

**Run it your way**

- **Flexible login** — email and password, any OpenID Connect provider (Google, Microsoft, Authentik, Keycloak, …), or Sign in with Apple. Invite links make joining easy.
- **Backups and restore** — scheduled (optionally encrypted) backups, a full export, and restore from the admin UI or the first-run screen.
- **Your brand, your look** — your family's name, color and logo, plus extra themes from a theme catalog.
- **Family admins** — let a trusted member manage their own family's settings, invites and circles.
- **Integrations** — a personal API with access tokens, and signed outbound webhooks (Home Assistant, n8n, …).
- **Multilingual** — English, Dutch, Simplified Chinese, European and Brazilian Portuguese, French, Spanish, Russian, German, and Italian.

📖 Full documentation: **[famlin.app/docs](https://famlin.app/docs)** · 🌐 Website: **[famlin.app](https://famlin.app)** · 📝 [Changelog](CHANGELOG.md)

## Table of contents

- [Project status](#project-status)
- [Features](#features)
- [Get the app](#get-the-app)
- [Self-hosting](#self-hosting)
- [Development](#development)
- [Project structure](#project-structure)
- [Community](#community)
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

You need Docker and Node.js (`^20.19.0` or `>=22.12.0`).

```bash
docker compose up --build                             # backend on http://localhost:3000, with hot reload
docker compose exec famlin-backend npx prisma db seed # in a second terminal: load sample data
```

Log in as `admin@example.com` / `test123456`. The [developer quick start](https://famlin.app/docs/developers/quick-start) covers the web app, the mobile app, the admin UI, tests and useful commands; [CONTRIBUTING.md](CONTRIBUTING.md) lists what to check before you open a pull request.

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
<a href="https://github.com/soladxy"><img src="https://avatars.githubusercontent.com/u/51918729?v=4&s=64" width="64" height="64" alt="soladxy" title="soladxy" /></a>
<a href="https://github.com/pun4m-srestha"><img src="https://avatars.githubusercontent.com/u/221304877?v=4&s=64" width="64" height="64" alt="pun4m-srestha" title="pun4m-srestha" /></a>
<a href="https://github.com/TremorsCreed"><img src="https://avatars.githubusercontent.com/u/78454488?v=4&s=64" width="64" height="64" alt="TremorsCreed" title="TremorsCreed" /></a>
<!-- CONTRIBUTORS:END -->

## License

Famlin is released under the [MIT License](LICENSE).
