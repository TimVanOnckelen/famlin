---
sidebar_position: 7
---

# Security

Famlin keeps family content on your own server and checks access on the server, not just in the apps. This page explains the security model, the privacy boundaries, and the settings that matter when you self-host.

## Security checklist

For a typical installation:

- **Use HTTPS.** Put Famlin behind the bundled Caddy setup, a Cloudflare Tunnel, or your own reverse proxy. Set `TRUST_PROXY=true` only when a reverse proxy is actually in front of Famlin. See [Server setup](./server-setup.md#4-set-up-https).
- **Keep everything updated.** Update Famlin, Docker images, dependencies, and the host OS.
- **Limit administrator access.** Give admin rights only to trusted people. Famlin prevents removing or demoting the last admin, but a compromised admin account still compromises the app.
- **Protect your secrets.** Famlin generates the login and database secrets automatically. If you provide them yourself, use long, random, private values.
- **Treat invite links like passwords.** Share them only with the intended recipient, set an expiry or email restriction when possible, and revoke unused links.
- **Keep S3 buckets private.** Famlin performs media access checks; the bucket itself should never allow public reads.

## Supported versions

Only the latest commit on the `main` branch is actively supported with security updates. While Famlin is pre-1.0, separate release branches are not maintained.

## Reporting a vulnerability

Report security vulnerabilities privately to the project maintainers rather than opening a public issue. Include:

- A description of the vulnerability
- Steps to reproduce it
- The possible impact
- A suggested mitigation or fix, if you have one

The maintainers will acknowledge receipt as soon as possible and work with you to address the issue responsibly.

## Accounts and sign-in

### First account and automatic secrets

A fresh installation has **no default or seeded admin account**. Opening `/admin` shows a one-time setup screen for the first account, which becomes an administrator. Once any account exists, the setup endpoint refuses to run again. The seed script is a development and test fixture with hardcoded passwords—never use it for a real deployment.

Without a `.env`, Famlin generates:

- A random `JWT_SECRET`, stored with mode `0600` in the `famlin-data` volume
- A random database password, stored in the `famlin-db-secret` volume

If you set `JWT_SECRET` or `POSTGRES_PASSWORD` yourself, keep both long, random, and private.

### Backups and restores

A Famlin backup (the scheduled `.zip` files and the admin **Data export**) contains every account's **password hash** and the server settings, so a restore signs everyone in as before. Treat backup files like the database itself: whoever has one can try to crack the hashes offline and learns your configuration. Backups never contain the OIDC client secret, the SMTP password, the Immich API keys (the server's or members' own), invite links or API tokens, so a leaked backup file doesn't hand out a working third-party credential, and a token revoked after a leak can't come back through a restore. A restore invalidates every session issued before it.

**Backup encryption** (off by default; see [Encrypting backups](./maintenance.md#encrypting-backups)) encrypts backup files with [age](https://age-encryption.org) to a key the server generates and keeps, so scheduled backups run unattended. It protects **copies that leave the server** — a synced or off-site copy of the backups folder, a downloaded backup — against anyone who doesn't also have the admin's emergency kit. It does **not** protect against someone who controls the server itself: the key is stored next to the database (outside the settings the admin API returns, and never in an export or backup), so whoever can read the database can read the key. The media mirror next to the backups stays unencrypted. While encryption is on, no plaintext database dump is written. Managing the key and downloading the emergency kit is limited to a signed-in admin, never an API token; the kit is downloaded over an authenticated request, never through a URL. An admin data export can additionally be encrypted with a one-off passphrase (age's scrypt mode, at least 10 characters), which is only held in memory for the one download and never stored.

Restoring a backup brings back passwords as they were when it was taken. Anyone with a backup file who can restore it can therefore reset everyone's credentials to that point in time — which is why restore is limited to the setup screen of a server with zero accounts, and on a running server to a **signed-in admin** — never an API token, even one with admin access. A restore on a running server first takes a safety backup, requires typing the family's name, and ends every session. While it runs the API answers `503`, so nobody writes into a database that's being replaced. Saved credentials stay, except one whose destination (issuer, SMTP host, Immich URL) the restored settings change — the same rule as editing settings, so a backup can't redirect a saved secret to another server.

The first-run screen can restore a backup only while the server has zero accounts, under the same protection as initial setup. It accepts an uploaded `.zip` — never executed, only parsed: rows are validated against Famlin's schema, file paths are checked against path traversal, and credential settings in an archive are refused. A legacy database dump (`.dump`) is only read from the backup volume's `db/` folder; it deliberately can't be uploaded. Restoring a dump runs SQL with Famlin's database privileges, so requiring server access to place the file prevents someone who merely reaches an unconfigured server from running an arbitrary dump.

### Two-step verification

A member who signs in with a password can add a second step from **Profile → Two-step verification** in the web app: a 6-digit code from an authenticator app (any TOTP app, such as Aegis, 2FAS, Google Authenticator or a password manager). After that, the web app, the mobile app and the admin panel ask for the code at every password sign-in. It is off until the member switches it on; there is no server setting to require it.

![Setting up two-step verification in the web app: a QR code, the key to type by hand and a field for the 6-digit code](./img/two-step-verification-setup.png)

- **What it covers.** The password sign-in only. Signing in through your identity provider (OIDC) or with Apple is not asked for a Famlin code: add the second step at the provider. API tokens and the calendar link keep working without a code, like they survive a password change, so treat them as the credentials they are.
- **Recovery codes.** Setting it up shows ten one-time recovery codes, once. Each signs the member in a single time when the app is out of reach. New codes (which replace the old ones) and switching it off both take the password and a code.
- **Guessing.** A code is only checked after the right password, so a wrong password never reveals whether an account has a second step. A code can be used once, and five wrong codes in a row lock the account's second step for 15 minutes.
- **Lost phone and lost codes.** A server admin can reset a member's two-step verification on the **Users** page (signed-in admins only, not with an API token). The member then signs in with their password and sets it up again. An admin who locks themselves out needs another admin, or a recovery code: keep the codes somewhere safe.
- **Storage.** The secret is stored encrypted with a key derived from `JWT_SECRET`; recovery codes are stored as hashes. If `JWT_SECRET` changes, authenticator codes stop working and members use a recovery code or ask an admin to reset.
- **Backups.** Two-step verification that is switched on is part of a Famlin backup and comes back with the passwords, so a restore doesn't leave accounts protected by a password alone. Restored onto a server with another `JWT_SECRET`, the note above applies. The account of the person who restores with a new password starts without it.
- **Older apps.** A mobile app version from before this feature has no field for the code. There the member types the 6-digit code directly after their password, in the password field (`mypassword123456`); the app shows that instruction when it is needed. A session that was already signed in stays signed in when two-step verification is switched on.

### Passkeys

Passkeys are **opt-in twice**: off until an admin switches them on in **Server settings → Access control** (see [Passkeys](./admin-configuration.md#passkeys)), and then each member decides whether to add one, in the web app under **Profile → Passkeys**. Nobody is moved to passkeys automatically, and passwords and single sign-on keep working.

![A member's passkeys in the web app: one passkey named "My laptop", with a button to add another](./img/passkeys-profile.png)

- **What a passkey is.** A key pair made by the member's device or password manager. Famlin stores only the public key; the private key never leaves the device, so there is nothing on the server that signs someone in if it leaks.
- **Signing in.** "Sign in with a passkey" on the sign-in screens of the web app and the admin panel. The device asks for its own unlock every time (Famlin requires user verification), which makes a passkey two factors in one: a passkey sign-in is not asked for a [two-step verification](#two-step-verification) code.
- **Adding one** takes the account's password first, so a session left open somewhere is not enough to add a lasting way in. A member can have up to 10 and removes them in the same place.
- **One address.** A passkey only works at the server's public address, and Famlin only accepts a signature made for it. That protects against look-alike sites, and it is why passkeys need HTTPS and a domain name and stop working when the server moves.
- **The mobile app** opens the server's own sign-in page in the phone's browser, where the passkey is used, and gets a one-time code back that it exchanges for the session. The shared Famlin app cannot use passkeys directly, because a passkey belongs to each server's own address.
- **Lost or stolen device.** The member removes that passkey from their profile, or an admin removes all of a member's passkeys on the **Users** page (signed-in admins only). The password still signs them in.
- **Backups.** Passkeys are part of a Famlin backup (public keys only) and come back with the passwords. They work after a restore as long as the server keeps its address.

### Sessions and account removal

Changing or resetting a password immediately invalidates the account's existing sessions. Deactivating an account does the same, so a stolen session token doesn't outlive either action.

Removing a user in the admin UI **deactivates** rather than deletes the account. Their existing posts, photos, and comments remain visible to the family, just as they do when someone leaves one group. An admin can reactivate the account later.

### API tokens

Personal API tokens for scripts and integrations are deliberately **not** revoked by a password reset, so integrations keep running. They:

- Are stored only as a SHA-256 hash; the secret is shown once
- Can have an expiry date and can be revoked individually with immediate effect
- Have no more permissions than the account that created them
- Do not carry admin rights unless an admin chose **Allow admin access** when creating the token. A token without it acts as an ordinary member, so a leaked script token cannot change server settings, manage users or export everything. Tokens that already existed when this option was added keep their admin rights; revoke and recreate them to narrow that.
- Can be made **read-only** when created. The server then refuses every change the token attempts, on every route. Prefer this for scripts that only read, and for AI assistants: family posts and comments are text an assistant might follow as instructions, and a read-only token can't act on them. It can still pass on what it reads.
- Leave a visible trace: posts and comments created with a token show "via ..." to the family. Reactions, votes, chat messages, stories and edits made with a token are not labelled.
- Cannot be used to create more tokens
- Are deleted together with their user

Treat every token like a password. See [Using the API](/developers/api).

### AI assistants

[AI assistants](./ai-assistants.md) connect at `/api/mcp`, which is **off** until an admin turns it on. Once it is on:

- Every request needs a member's API token. Login sessions and tokens with admin access are refused.
- Everything an assistant asks for goes through the same API routes as any other request with that token, so family and circle membership, read-only tokens and rate limits apply unchanged.
- Gift lists are left out everywhere: the feed, search, single posts, photos, "On this day" and notifications. Private messages, email addresses and exact coordinates are left out too. This limits the assistant, not the token: whoever holds the token can still read gift lists you take part in through the ordinary API.
- **What the assistant reads leaves your server** for the company that runs it. Famlin has no control over what happens to it there.
- **Assistants can only read, unless an admin allows more.** A second setting, **Let assistants post and react**, is also off by default. While it is on, an assistant whose token isn't read-only can comment, react, vote in polls, answer events, save favorites and create text-only posts, polls and events, as the member the token belongs to. Each of those goes through the ordinary API route, so the same permissions and limits apply, and its posts and comments are labelled "via" and the token's public name. Reactions, votes and event answers carry no label. It can't upload media, create a post in a circle, post to several families at once, or edit or delete anything. With a read-only token, or in read-only (demo) mode, the tools for writing aren't offered at all. The setting only decides whether assistants are offered those tools. It is not what stops a token from writing: a token that isn't read-only can always write through the ordinary API, and only a read-only token prevents that. Writing through an assistant is also limited to 20 changes a minute per member and 5 new posts per 10 minutes.
- **Prompt injection is limited, not prevented.** A post or comment can contain text that an assistant takes for an instruction. Famlin tells assistants to treat family content as content, and to write only when the member asks, but it can't enforce that. With a read-only token, or while writing is off, Famlin itself can't be changed, but an assistant that can also send mail or browse could still be talked into passing on what it read. With writing allowed, a misled assistant could also post, comment, react, vote or answer an event in the member's name. That is why writing is a separate setting, off by default, and why it can't edit or delete: the damage is limited to new content that the member can undo or delete, or an admin can remove.

### Calendar subscription links

A member's [calendar subscription](./calendar-subscription.md) link is a secret URL: calendar apps can't sign in, so the link itself is the credential, and anyone who has it can read the titles, times and places of that member's family events and their own replies — never comments or photos. Subscribing stores the link with a third party: Google, Apple or Microsoft fetch the feed from their own servers. Calendar links:

- Are stored only as a SHA-256 hash; the link is shown once, when created
- Work only for the calendar feed, never for the rest of the API, and only show what the member can see at that moment — leaving a family or circle removes its events on the next refresh
- Can be regenerated (the old link stops working immediately) or turned off from the member's profile, are deleted with the account, and stay valid after a password change, like API tokens
- Can only be created or managed from a signed-in session, never with an API token
- Are answered with `X-Robots-Tag: noindex` and `Cache-Control: private`, so search engines and shared caches don't keep the feed, and the secret is redacted from Famlin's request logs
- Are rate-limited per link, and an unknown or revoked link gets a `404`
- Aren't included in backups or exports, so a leaked backup can't revive them

A post link inside the feed is added only when the admin has set the [public address](./admin-configuration.md), and still requires signing in.

### Secrets in server settings

The OIDC client secret, the SMTP password, the Immich API keys (the read key and the optional upload key) and the ntfy access token are write-only. The admin UI and the admin API report only whether each one is set, so an admin session or admin token that leaks cannot be used to read them. Changing the server a secret is sent to (issuer URL, SMTP host, Immich URL, ntfy server) without entering the secret again removes it, which stops a stolen session from redirecting a saved secret to another host. They are stored unencrypted in the database, so keep database backups as private as the database itself. See [Saved secrets](./admin-configuration.md#saved-secrets).

### Changing your email address

Your email address is what you sign in with, and SSO and Sign in with Apple find your account by it. Changing it therefore asks for your current password, and an API token can never change it. If your account has no password because you only ever sign in through SSO, the change needs no password; ask an admin to set one if you want that extra check.

### SSO and Sign in with Apple

**SSO requires a verified email.** Famlin matches SSO accounts by email and rejects a login when the identity provider explicitly reports `email_verified: false`. Keep email verification enabled at providers that allow self-registration or user-editable email addresses.

**Apple sign-ins are bound to your server.** The iPhone app includes the server address in the sign-in nonce, and your server rejects a token created for another address. This prevents one Famlin server from replaying your Apple sign-in against another. Set the [public address](./admin-configuration.md) for the strongest check. While it is empty, Famlin uses the request's `Host` header, never the client-spoofable `X-Forwarded-Host`; a directly reachable server therefore trusts the requested host. Older app builds without nonce support are still accepted, so keep the app updated.

The mobile app sends your session only to the server you signed in to. An invite for another server shows its address and requires a separate sign-in; it never receives your existing session. The session is kept in the phone's secure storage (Keychain on iPhone, encrypted with the Keystore on Android). On an iPhone it can be read from the first unlock after a restart onwards, also while the phone is locked, so that waiting posts can be sent in the background.

## Family privacy

### Families and circles

Family membership is the main access boundary. **Family Circles** narrow that audience further and are enforced on the server:

- Circle posts are excluded from feeds, search, memories, photo timelines, notifications, comments, reactions, and direct media requests for non-members.
- Outsiders receive a `404`, with no hidden placeholder, so they cannot distinguish a private post from one that doesn't exist.
- People outside a circle cannot discover its name, members, or existence.
- Removing someone from a family also removes them from every circle in it immediately, ending access to its posts and photos.

#### What administrators can see

Circle privacy applies to admins too. An admin outside a circle cannot read its content, including in moderation screens and the dashboard's recent activity (the dashboard's totals and trend are aggregate counts and include every post). They can add themselves to the circle, but every member can see the member list and when each person joined—nobody can enter and read silently.

Admins are not anonymous either: a family's member list marks which of its members are server administrators, so every member can see who holds admin rights.

Consequently, content in a circle the admin hasn't joined cannot be moderated directly. Deleting the whole circle is the only available admin action; it permanently deletes its posts after showing the count and asking for confirmation.

#### Family admins

A member can be made a **family admin** of one family (appointed by a server admin or by an existing family admin of that family). The role only grants *management* of that family: its name and feature switches, members, invites and circles. It grants no access to content, so circle privacy and per-request media authorization are unchanged, and it carries no server-wide rights (no albums, mirror, moderation, accounts, backups or settings). Points to know:

- **Invites bypass the allowed-email list.** A family admin can create invite links, so they can effectively provision new accounts on the server. That is the intended feature, but only appoint people you trust. Server admins see who created each invite on the Groups page.
- **Session only.** These actions require a signed-in session; a personal access token is refused even when its owner is a family or server admin, so a leaked token can't mint invites or change roles.
- A family admin can't remove server admins or other family admins; a server admin can always override, so a family can't lock itself out.

There are two deliberate boundaries to this protection:

- The **admin backup export** (and the scheduled backups) include all family content, including every circle. Omitting private content would make the backup incomplete. A restore preserves the circles and their media access rules.
- Anyone with **direct database or filesystem access** can read everything. Circles separate family members; they don't protect content from the server operator.

### Photos and videos

Uploaded media is not served as public files. Each request uses either the member's session or a narrower, expiring media token, and Famlin checks the audience again:

- A post, comment, chat, or story attachment is available only to members of the families it was shared with. Someone from another family receives a `404`, even with the exact URL.
- Removing a member from a family also revokes access to its protected media.
- Profile pictures are visible to every signed-in user because they appear across that person's families.
- A media token unlocks media only; it cannot be used elsewhere in the API or to act as its owner.
- Media and download tokens in URLs are redacted from Famlin's request logs. A reverse proxy in front of Famlin has its own logs.
- A photo's audience is fixed when its uploader first attaches it. Reusing the URL elsewhere, or reusing someone else's photo, cannot widen or narrow access.

Files attached before these rules existed were reachable by any signed-in user who had their URL. Since the upgrade that added the **Scope legacy uploads** job, the server gives each of those files the audience of whatever uses it, a minute after starting and again every night. It never narrows access below what members can already see:

- A file used only in one circle becomes circle-private.
- A file used in a family (or in several families) becomes visible to the members of those families.
- A profile picture stays visible to every signed-in user.

Two kinds of older file are not touched and stay reachable by URL until a later release refuses them: files nothing refers to any more, and files shared both in a private message and somewhere else. The job's last run is listed under **System status → Background jobs** in the admin UI.

:::warning[Linked albums have a wider audience]
The optional [Immich upload mirror](./admin-configuration.md#mirroring-uploads-to-immich) copies a family's whole-family photos into an Immich album. Who can see that album is managed in Immich, not by Famlin: someone removed from the family keeps seeing what was already mirrored until the album's sharing changes in Immich. Removing a photo from the album (after its post is deleted) does not delete it from Immich; it stays in the library of the Immich user that owns the upload key. Circle, gift-list and story media are never mirrored ([details](./admin-configuration.md#mirroring-uploads-to-immich)). The mirror uses its own Immich key with write permissions, so the key Famlin reads albums with can stay read-only. Famlin also reads Immich's face recognition for mirrored photos with that key ([faces on uploaded photos](./admin-configuration.md#faces-on-uploaded-photos)); members only ever see the people an admin has named, and only on posts they can already see.

A photo uploaded to a circle post is circle-private, but a photo in a **linked Immich or local album** is already available to every member of that album's family through the album browser. Adding it to a circle post does not make it private. Upload the photo directly to the post when it must be circle-private.
:::

### Personal Immich accounts

An admin can let members [connect their own Immich account](./my-immich.md). It is off by default.

- **Keys are encrypted at rest** with AES-256-GCM, using a key derived from `JWT_SECRET` (HKDF). If you rotate `JWT_SECRET`, the stored keys become unreadable and members have to connect again.
- **Keys are write-only.** The API never returns them, only the last four characters, and they are never logged. They are left out of admin and member exports, backups and database dumps.
- **The server operator is not locked out.** A server admin with access to both the database and the secret could still decrypt the keys.
- **Signed-in members only.** Connecting, disconnecting, browsing and sharing need a session. A personal access token is refused with `403`.
- **Your library is yours.** A member's key is used for their own requests only. Other members, administrators included, can't browse it, and Famlin never falls back to the server's Immich key.
- **Audience checks.** Someone else's request uses your key only to fetch an item you shared, and only if they may see it under the same rules as any upload. They can't ask for any other item.
- **Originals include location.** Whoever can see a shared photo can also open the original, including any GPS location stored in it. A story is the exception, because it uploads a copy.
- **Connecting with SSO.** If the admin sets it up, a member signs in at Immich's identity provider. Immich then gives Famlin a session token with full access to that account. The server uses it only to create a read-only key (the five permissions below) and then logs the session out. The token and the sign-in code are never stored, logged or sent to the app. The sign-in is bound to the member who started it and expires after 10 minutes, so a link sent by someone else can't attach your Immich account to theirs.
- **Keys go to one address.** A key is only sent to the Immich server URL the admin set. Changing that URL deletes all members' keys.
- **Read only.** The key needs `user.read`, `asset.read`, `asset.view`, `asset.download` and `album.read`, and Famlin never changes your photos or albums. A key stays in Immich after you disconnect until you delete it there.

### Stories

An unhighlighted story stops being visible after 24 hours and is permanently deleted by a job running every 10 minutes. Deletion covers its database rows, served image, thumbnail, and original upload. Story photos must be fresh uploads owned by their author, so deletion cannot remove media used by another post.

A photo or video a member is allowed to see is cached on their own device for up to a day (`Cache-Control: private, max-age=86400`; never by a shared proxy or CDN), so a feed doesn't download every photo again. The consequence: someone removed from a family can still open media their browser or app already downloaded, for up to a day, but can't fetch anything new. That is no more than they could already have saved while they were a member.

The mobile app also keeps the top of the feed (the latest posts, the family list and circle names) in a file in its cache directory, so the feed can be read without a connection. It belongs to one account on one server, is replaced as the feed changes, and is deleted on sign-out and when the session expires. Posts written offline wait in the app's own storage, with copies of their photos and videos, until they're shared, and are deleted on sign-out. While they upload on an iPhone, further temporary copies exist in the app's cache; those go when the upload ends, on sign-out, or at a later launch if iOS closed the app meanwhile. Waiting posts can also be sent while the app is in the background, only ever to the server and with the account they were written on. Like downloaded photos, this content is only as protected as the phone itself.

Stories follow the same family and circle rules as posts, including direct media URLs. Only the author sees the viewer list. A private reply is readable only by its sender and the story's author; no API, admin screen, push log, or export exposes it to anyone else except someone with direct database access.

### Exports

**Admin exports** contain all family content. Their browser download links use a random token instead of the admin's session. The token works once, expires after 60 seconds, can only be created by a signed-in admin session—not an API token—and is checked against the account's current admin status when used.

**Member exports** contain what that member can already see in their families, including other members' posts and photos from shared groups. They exclude other families and circles, other people's favorites and settings, credentials, invites, and tokens. Members can start an export from their profile, rate-limited to five exports per user per hour.

A member export includes that member's own latest device diagnostics and the diagnostic reports they sent. Admin backups and restores exclude devices and push tokens; mobile apps report their current state again after a restore.

### Public branding

The family name and logo configured under **Server settings → Branding** are public to anyone who can reach the server because the login page displays them. Logos use the public `/branding/...` path, never protected `/uploads/...` URLs. Uploaded logos are re-encoded from pixels; SVG is rejected because it can contain script. Login backgrounds are color gradients rather than photos for the same reason.

## Network, storage, and diagnostics

### HTTPS and Cloudflare

Use a reverse proxy with HTTPS in production and set `TRUST_PROXY=true` only behind that proxy. The proxy must set the forwarded host and protocol headers correctly; see [Server setup](./server-setup.md#option-c-your-own-reverse-proxy).

With [Cloudflare Tunnel](./cloudflare-tunnel.md), Cloudflare terminates TLS and can technically read traffic between your family and the server, including posts, photos, and session tokens. The tunnel avoids open ports and reduces that part of your attack surface. If you don't want a third party in the traffic path, use Caddy or your own reverse proxy instead.

### No third-party requests from the browser

The web app and the admin UI load everything, including the Nunito font, from your own Famlin server. A family member's browser doesn't contact Google Fonts or another CDN, so their IP address isn't shared with anyone, and the apps look the same on a LAN-only or firewalled server.

### Maps and places

A post can carry a location. Showing it on a map is the one place where Famlin's apps contact a third party directly, so it's worth knowing what goes where. An admin decides which third party, if any, under [Server settings → Maps](./admin-configuration.md#maps). By default it is OpenStreetMap:

- **Map tiles (mobile app).** A post's map and the location picker load map images from OpenStreetMap's tile servers (`tile.openstreetmap.org`). Those servers see the device's IP address and which area of the map it loads, so they can tell roughly where a post was made. They don't see the post, its text, its photos or who wrote it. A post's map is drawn from those tile images directly; the location picker uses Leaflet, which ships inside the app and is never downloaded from a CDN.
- **Place names (mobile app).** When someone drops a pin in the location picker, the app sends that coordinate to OpenStreetMap's Nominatim service once to look up a place name such as a street or town. Nothing is looked up when a post is only viewed.
- **Web app.** A post's location is shown as a link to openstreetmap.org. Nothing is loaded from OpenStreetMap unless someone clicks it.

With **Own tile server**, the same requests go to the tile server and the optional place-name server you entered, and nothing goes to OpenStreetMap: no tiles, no lookups, and the web app shows the place as plain text instead of a link. The optional tile and place-name coordinate systems — WGS-84, GCJ-02 (AMap/Tencent) or BD-09 (Baidu) — are converted locally on the device, only when GCJ-02 or BD-09 is explicitly selected and only in the region where these providers shift coordinates; the conversion itself makes no extra requests and never changes what the server stores. With **Off**, the apps contact no map service at all. Until an app has loaded the server's choice it draws no map, so a server set to off never has a request slip through to OpenStreetMap. The tile address is only given to signed-in members, so an API key in it isn't public, but every member's app can read it.

If a location shouldn't leave your family at all, turn maps off or don't add one to the post: every other part of a post stays on your server. OpenStreetMap's handling of this data is described in its [privacy policy](https://osmfoundation.org/wiki/Privacy_Policy).

### S3-compatible storage

With [S3 storage](./storage.md#option-c-s3-or-an-s3-compatible-service), Famlin still serves photos through its own access checks. Keep the bucket private, restrict Famlin's key to that bucket when possible, and protect `S3_SECRET_ACCESS_KEY` like `JWT_SECRET`—in `.env`, never in the repository.

Deleted photos are removed from the bucket too. If bucket versioning is enabled, old versions remain until your lifecycle rules remove them.

### Mobile device diagnostics

The mobile app reports only a random install ID, platform, OS version, app version/build, and push permission to the Famlin server used by that account. It sends no device model, locale, IP address, activity data, timestamps, or last-seen field, and doesn't rewrite an unchanged report. Nothing is sent to the Famlin maintainer, Expo, or another third party.

Members can see these fields in their profile; admins see current device state on the Devices page. The web app reports no device diagnostics.

### Scroll diagnostic reports

A member who measures feed scrolling (Profile → About → Advanced in the mobile app) can send the report to the server's admins or share it themselves; nothing leaves the phone until they do. A report holds the phone model, OS and app version and frame/post counts — no content, names or server address. Reports are rate-limited to 10 per member per hour, deleted after 30 days, and never forwarded anywhere by the server.

### Theme catalogs

An admin can install [community themes](./creating-themes.md) from a GitHub repository (its latest release). That downloads files onto your server, so it is restricted:

- **Admin session only.** Catalogs and installed themes are managed only from a signed-in admin session, never with an API token, even one with admin access.
- **Only GitHub.** Famlin talks to `https://api.github.com` and follows at most one redirect, and only to GitHub's own download hosts (`*.githubusercontent.com`). The repository name is validated, so it can't be used to reach another address.
- **Themes are data, not code.** A theme package may contain colours, shapes, shadows, a font stack and font files, nothing else. Every value is checked against a strict format, so a theme can't inject CSS rules, scripts or markup. Colours must meet the accessibility contrast rules, and every downloaded file must match the checksum published in the catalog and stay under a size limit. Fonts must be `.woff2` files with an open licence.
- **Nothing happens by itself.** Famlin checks daily whether a newer version exists and shows it to the admin, but never installs or updates a theme without a click, and an installed theme is not offered to members until the admin chooses to offer it.
- **The token for a private repository** is a [saved secret](#secrets-in-server-settings): stored unencrypted in the database, never shown again, never logged, left out of backups and exports (enter it again after a restore) and sent to GitHub's API only, never to the download host. Give it a fine-grained token with read-only access to the one repository's contents. Changing the repository removes the saved token.

### Webhooks

An admin can make Famlin [send signed messages to another system](./managing-users-and-content.md#webhooks) (Home Assistant, n8n, a script) when something happens in a family. That sends data out of your server, so webhooks are restricted:

- **Admin session only.** Webhooks can be created, changed and read only from a signed-in admin session, never with an API token, even one with admin access, so a leaked token can't point your family's events at someone else's server.
- **IDs only.** A message names the event, the family and the IDs involved, never post text, names, photos or comment content. The receiver needs its own API token to look anything up, and the normal access rules apply to that token.
- **Nothing from circles or gift lists.** Even an ID would reveal that a private post exists, so Family Circle content and gift lists never produce a webhook, and a webhook can't be subscribed to them.
- **Signed messages.** Every message carries an HMAC-SHA256 signature over its timestamp and body, made with the webhook's secret, so a receiver can verify the sender and reject replays (see [verifying the signature](/developers/api#verifying-the-signature)). The secret is shown once and stored unencrypted in the database (signing needs it), like the other [saved secrets](#secrets-in-server-settings); rotating it invalidates the old one.
- **The URL is a secret too.** It often contains a token (a Home Assistant webhook id, an n8n path), so the admin API and UI only show its host. Changing the URL always generates a new secret, so a stolen admin session can't redirect a trusted secret elsewhere.
- **Restricted destinations.** Famlin resolves the address when it sends, not only when you save it, and refuses loopback, link-local and other cloud metadata addresses, multicast, IPv6 forms that embed a blocked IPv4 address (6to4, Teredo) and its own addresses, so a webhook can't be used to reach services on the server itself. Redirects are not followed, requests time out after 5 seconds and only the start of a response is read. Addresses on your own network (`192.168.x.x`, `.local`) are allowed on purpose, because that is where Home Assistant usually runs; a webhook can therefore send requests to other devices on that network, which is another reason to keep the number of admins small.
- **Not in backups or exports.** Webhook URLs and secrets are left out of backups and data exports, so after a restore you re-create them.

### Rate limits

Login, password change, password reset, and invite preview/registration endpoints are rate-limited automatically to slow credential-stuffing, brute-force, and token-guessing attempts.

Reading media through `GET` or `HEAD /uploads/*` is exempt so large galleries don't exhaust the shared API budget; authentication and media access checks still apply. Uploading through `POST /api/uploads` remains limited to 60 requests per 10 minutes per IP address.
