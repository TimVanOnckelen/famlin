---
sidebar_position: 3
---

# Admin configuration

Once the containers from [Server setup](./server-setup.md) are up and reachable, finish setup from the admin UI at `/admin`.

## First login

Only administrators can sign in to `/admin`, using either a password or SSO.
Signing in with a regular account shows an error on the login form so you can
try again with an administrator account. Previously saved non-admin sessions
are cleared automatically when the admin UI loads.

Open `https://famlin.yourdomain.com/admin`. On a fresh install (no users in the database yet) it shows a **one-time setup screen** instead of the login form — fill in your name, email, and a password to create the first account, which is automatically made an admin. There is no default or seeded account; if the setup screen doesn't appear, an admin account already exists and you should log in with it instead (an existing admin can reset another admin's password from the Users page; if every admin's password and access is lost, the only recovery path is connecting to the `famlin-db` container directly and clearing the affected row).

After that, two admin pages hold the configuration:

- **Server settings** has three sections, listed on the left: **General**, **Branding** and **Access control**. Changes are saved with the save bar that appears at the bottom; Branding has its own save button.
- **Integrations** holds every connection to another service: sign-in providers, email, push notifications, photo sources and media storage. See [Integrations](#integrations) below.

Backups (the schedule, the data export and restoring) have their own **Backups** page in the admin menu.

![Server settings, General section](./img/admin-settings-general.png)

- **Default language** (General): used for server-rendered pages that don't have a signed-in user yet (the invite link landing page, `/invite/:token`) and for the text of notifications (push, email, ntfy) sent to members whose language the server doesn't know yet. Once a member has opened the web or mobile app, their notifications are written in the language they use Famlin in. Choose English, Nederlands, 简体中文, Português (Portugal), Português (Brasil), Français, Español, Русский, Deutsch, or Italiano. Defaults to English.
- **Public address** (General): the address your family opens Famlin at, for example `https://famlin.example.com` — just the scheme, host and (if it isn't 80/443) port, no path. When set, notification emails end with a link to the post in the web app (trips, albums and gift lists open their own page; new photos in a linked album open **Photos**). Someone who isn't signed in logs in first and then lands on that post, and the link still only works for people who are allowed to see it. Empty by default, in which case emails are sent without a link exactly as before. The **Use …** button fills in the address you're using the admin panel from; change it if that's an internal address (such as `http://192.168.1.10:3000`) your family can't reach from outside. Famlin needs this because emails are sent in the background, where there's no browser request to read the address from. **Sign in with Apple** also checks it: the iPhone app signs in for the address it uses, and Famlin only accepts that sign-in when it matches this address — or, while this is empty, the address the request reached the server as. Set it if Apple sign-in fails with a server-log warning about a different host, which happens when a reverse proxy rewrites the address. Members' [calendar subscriptions](./calendar-subscription.md) use it too: their links are built on this address, and each calendar entry links to its event only when it is set.
- **App Store / Google Play URLs** (General): optional. If set, the invite link page shows download buttons for people who don't have the app yet; leave blank to hide them. Both default to the official pre-built apps ([App Store](https://apps.apple.com/us/app/famlin/id6786783660) and [Google Play](https://play.google.com/store/apps/details?id=be.xeweb.famlin)), so a fresh deployment already has working download links. Override either one if you build and distribute your own app instead, or clear it to hide that button.
- **Uploads** (General): how much your family can attach and upload. All three apply to every family on the server.

  ![The Uploads card in the General section of Server settings](./img/admin-settings-limits.png)

  - **Photos and videos per post**: the most attachments on one post, comment, check-in on a [trip](./trips.md), or batch of photos added to a [shared album](./photos-and-albums.mdx). Default 10, between 10 and 50. It can't go below 10 because app versions installed before this setting existed always allow 10. Those older versions keep offering at most 10 even after you raise it; updated apps and the web app follow your setting. Raise it if your family often shares bigger batches, for example after holidays. Before this setting, posts made in the web app or through the API could hold up to 20 attachments; they now hold 10 by default, so raise it if your family relied on that. Lowering the setting never locks an existing post or comment: it can still be edited as long as the edit doesn't add attachments beyond what it already has.
  - **Longest video (seconds)**: the longest video members can attach. Default 2 minutes (120 seconds), between 10 seconds and 30 minutes. The apps and web app check it when a video is picked, before uploading; the server doesn't, and app versions installed before this setting keep the 2-minute limit. Longer videos are also bigger files, so raise **Largest upload (MB)** with it.
  - **Largest upload (MB)**: the largest single file the server accepts, in MB. Default 200 MB, between 10 and 2048 MB. The server enforces it for every upload. Long or high-resolution videos reach it first. A reverse proxy in front of Famlin can reject large uploads before they reach the server, whatever you set here: Cloudflare's free plan, including [Cloudflare Tunnel](./cloudflare-tunnel.md), stops at 100 MB per request, and Nginx allows only 1 MB unless you raise `client_max_body_size` (see [your own reverse proxy](./server-setup.md#option-c-your-own-reverse-proxy)). Raising this also needs more temporary disk space while an upload is processed (see [Storage](./storage.md)).
- **Check for new versions** (General → Updates): on by default. Once a day the server checks GitHub for a new Famlin release and shows an "update available" banner in the admin UI; nothing about your instance is sent. Turn it off to stop the check and hide the banner. See [Staying up to date](./maintenance.md#staying-up-to-date).
- **Branding**: family name, color and logo. See [Branding](#branding) below.
- **Allowed email addresses** (Access control): restrict which emails may create an account. Leave empty to allow anyone who reaches the login page.
- **Backups** are on their own admin page: see [Backups](./managing-users-and-content.md#backups).

All of this is stored in the database, so it survives redeploys of the backend image without any env var changes. (Storage is the exception: see [Storage](./storage.md).)

## Integrations

`/admin` → **Integrations** lists every service Famlin connects to, grouped by what it does: **Photos** (Immich, Local folders), **Sign-in** (Single sign-on, Sign in with Apple), **Messages** (Email, Push notifications, ntfy) and **Storage** (Media storage).

![The Integrations page](./img/admin-integrations.png)

Each card shows one status:

- **Connected**: set up, the last connection check passed, and the background jobs that use it succeeded.
- **Needs attention**: it works, but something needs a look, such as an upload that couldn't be mirrored, a failed background job, or email without a [public address](#first-login) for its links.
- **Failing**: the connection check fails (wrong address or password, server down), or media storage fell back to its fallback location.
- **Not set up**: nothing to check yet. An integration that isn't set up never shows warnings.

Connection checks contact other servers, so the page shows the result of the last check and its time. **Check now** runs them again; saving an integration's settings also refreshes its status.

Open a card to configure it. Every integration page has the same tabs:

- **Connection**: the address, keys and switches, with a test button. Saved passwords and keys are never shown again (see [Saved secrets](#saved-secrets)). Save with the save bar at the bottom.
- **Families** (Immich, Local folders): every family and the albums it can pick photos from, plus, for Immich, where its uploads are mirrored. **Edit** on a row opens that family's album and mirror settings.
- **People** (Immich): [mapping recognized people](#mapping-people-in-albums).
- **Activity**: the background jobs that use the integration, and for push the delivery numbers.

What each integration covers:

- **Single sign-on**: see [OIDC / SSO login](#oidc--sso-login) below. Optional; email/password login always works.
- **Sign in with Apple**: works without setup; see [Sign in with Apple](#sign-in-with-apple).
- **Email**: the SMTP **host**, **port**, **username**, **password** and **sender address**, and **Enable email notifications** to turn notification emails on or off for the whole server. Invites and [system alert emails](./managing-users-and-content.md#system-status) to admins are sent whenever SMTP is set up, even with email notifications off. **Check connection** tests the saved settings, so save first. Famlin sends notification emails over at most three SMTP connections at a time, which stays within the connection limits of common mail providers (Gmail, Fastmail, Amazon SES and others) even in large families.
- **Push notifications**: turn push notifications on or off for the whole server. Members choose per event type in their own profile. The Activity tab shows delivered and failed sends and links to the [push notification log](./managing-users-and-content.md#push-notification-log).
- **ntfy**: an alternative to push notifications that doesn't depend on Expo, Google or Apple. Off by default; see [ntfy notifications](#ntfy-notifications) below.
- **Immich** and **Local folders**: see [Media integrations](#media-integrations) below.
- **Media storage**: where uploaded photos and videos are stored (a Docker volume, a NAS folder or an S3 bucket). It's configured with environment variables, not here; see [Storage](./storage.md). The page shows the storage location and any migration in progress.

## OIDC / SSO login

Famlin supports login via any standards-compliant OpenID Connect provider (Google, Microsoft Entra ID, Authentik, Keycloak, Auth0, ...) alongside email/password, configured entirely from `/admin` — no rebuild or client-side env vars required.

Setup differs slightly depending on whether your provider supports a secretless public/native client:

### Self-hosted providers (Authentik, Keycloak, Auth0, ...)

1. Register Famlin as a **public/native client** (no client secret), with **PKCE** enabled.
2. Add redirect URIs:
   - Mobile app: `famlin://` (the app's URL scheme; see `mobile/app.config.js`)
   - Web app: `https://famlin.yourdomain.com/`
   - Admin UI: `https://famlin.yourdomain.com/admin/`
3. In `/admin` → Integrations → **Single sign-on**, fill in **Issuer URL**, **Client ID**, **Scopes** (defaults to `openid email profile`), and **Display name** (shown on the login button). Leave **Client secret** blank.

Famlin links an SSO login to an existing account by email, so it refuses any login whose ID token marks the email as unverified (`email_verified: false`). Keep email verification enabled at your provider if it allows self-registration or user-editable email addresses; providers that don't send the claim at all (such as Microsoft Entra ID) keep working.

### Google

Google's OAuth clients always require a client secret for the token exchange, and its native "iOS"/"Android" client types force the mobile redirect onto a Google-generated scheme Famlin's shared, pre-built Android app can't have baked in ahead of time (every self-hosted deployment registers its own separate Google client). So instead, register one ordinary **Web application** client:

1. In [Google Cloud Console](https://console.cloud.google.com/auth/clients) → **Create OAuth client** → **Web application**.
2. Add three **Authorized redirect URIs**:
   - `https://famlin.yourdomain.com/` (web app)
   - `https://famlin.yourdomain.com/admin/` (admin UI)
   - `https://famlin.yourdomain.com/api/auth/oidc/mobile-callback` (mobile app)
3. Copy the **Client ID** and **Client secret** Google generates.
4. In `/admin` → Integrations → **Single sign-on**, fill in:
   - **Issuer URL**: `https://accounts.google.com`
   - **Client ID** and **Client secret** (Google is the main reason this field exists — most other providers don't need it)
   - **Scopes**: `openid email profile`
   - **Display name**: e.g. `Google`

Setting a **Client secret** makes Famlin do the authorization code exchange on the backend instead of in the browser/app, which is what lets a normal Web application client work for the web app, the admin UI, and the mobile app — see [Backend reference: OIDC / client-secret providers](/docs/developers/backend-reference#oidc--client-secret-providers) for how that works under the hood.

### Sign in with Apple

Nothing to configure. The mobile app offers **Sign in with Apple** on iOS in addition to whatever else you've enabled, and the server verifies Apple's identity tokens directly against Apple's published keys — there's no client ID, secret, or issuer to fill in, and it works the same on every self-hosted deployment.

It follows the same access rules as any other login: an account is only created for a new person if their email is on the allow-list (see below), or if they came in through a valid invite link. Note that Apple lets people hide their real address behind a `@privaterelay.appleid.com` relay address, which you can't put on an allow-list ahead of time — so in practice family members using Sign in with Apple should join through an invite link.

The one setting that exists, **Extra Apple bundle IDs** (`/admin` → Integrations → **Sign in with Apple**), is only for self-hosters who build and distribute their *own* iOS app instead of installing the official one: put your build's bundle identifier there (comma-separated for several) so this server accepts sign-ins issued to it. The official app's bundle ID is always accepted, so leave the field empty otherwise.

### Access control

Optionally restrict sign-ups with **Allowed email addresses** (`/admin` → Server settings → **Access control**). New accounts are only auto-provisioned via OIDC or Sign in with Apple if the email is allowed (empty allow-list = allow all). An unlisted email will be rejected even with a valid login — unless it arrives through a valid invite link, which is its own authorization and deliberately bypasses the allow-list.

### AI assistants

**Allow AI assistants** (`/admin` → Server settings → **Access control**, off by default) lets members connect an AI assistant to this server over MCP, each with their own API token. The assistant can read the posts, comments and photos that member can see, but no gift lists, chats or private messages, and that content goes to the company behind the assistant. Turn it on only if your family is fine with that. The switch covers the whole server; it can't be set per family. See [Connect an AI assistant](./ai-assistants.md).

**Let assistants post and react** (right below it, off by default) decides whether an assistant may also write. While it is off, assistants are only offered reading. The switch decides what assistants are offered, not what a token can do: a token that isn't read-only can always write through the ordinary API, so a member who wants an assistant that can never write should give it a read-only token. While it is on, a member's assistant can comment, react, vote in polls, answer events, save favorites and write text posts, polls and events in that member's name, but only with an API token that isn't read-only. Its posts and comments are labelled "via" and the token's public name. It can't upload photos, post in a circle, or edit or delete anything. It does nothing while **Allow AI assistants** is off. Leave it off unless your family wants this: a post can contain text that misleads an assistant, and with writing allowed a misled assistant could post or answer in a member's name. See [Let it post and react](./ai-assistants.md#let-it-post-and-react).

### Passkeys

**Server settings → Access control → Passkeys → Allow passkeys** lets members sign in with their fingerprint, face, screen lock or a security key instead of their password. It is **off by default**, and switching it on changes nothing for a member until they add a passkey themselves (see [Passkeys](./security.md#passkeys)).

![The Passkeys card in server settings, switched on, with the notes about the address, opting in, the mobile app and switching off](./img/admin-passkeys.png)

Before you switch it on:

- **Set the public address first** (General → Public address) to the `https://` address your family uses, with a domain name. Passkeys do not work over plain `http` or on an IP address such as `192.168.1.10`; the switch stays disabled, with a notice saying why, until the address is suitable.
- **Every passkey is tied to that address.** Famlin asks you to confirm this when you switch passkeys on, and afterwards refuses to change or clear the public address while they are on. To move the server, switch passkeys off, change the address, and switch them back on: all existing passkeys then stop working and members add new ones. Their passwords keep working throughout.
- **Open Famlin at that address.** A member who opens the web app at another address (a LAN address, for example) does not see the passkey button, because the browser would refuse every passkey there.

Switching passkeys off hides them everywhere at once. Members' passkeys are kept and work again when you switch it back on.

## Saved secrets

Five settings are credentials for other systems: the OIDC **Client secret**, the **SMTP password**, the Immich **API key**, the optional Immich **Upload key** and the optional ntfy **Access token**. Famlin stores them but never shows them again, not in the admin UI and not through the API. A stolen admin session therefore does not also hand over your mail account, your sign-in provider or your photo library.

![A saved SMTP password shown as "Saved. Type to replace it" with a "Remove saved value" link](./img/admin-saved-secret.png)

- A saved secret shows as **Saved. Type to replace it**. Leave the field empty to keep it.
- **Remove saved value** deletes it when you save.
- Changing the address a secret belongs to (the OIDC issuer URL, the SMTP host, the Immich server URL or the ntfy server) removes the saved secret unless you enter it again in the same save. Otherwise someone with admin access could point Famlin at a server of their own and collect the secret there. Changing the Immich server URL also deletes all [members' own Immich keys](#members-own-immich-accounts).
- **Test connection** and **Test upload key** for Immich use the saved key only against the saved server URL. To test a different address, type the key.

## ntfy notifications

Push notifications in the Famlin app go through Expo's push service, and from there through Google's and Apple's push services, using the credentials of the official app. A self-hosted server can't replace those. [ntfy](https://ntfy.sh) is an alternative that you can run yourself: Famlin publishes every notification a member would get as a push to that member's own **topic** on an ntfy server, and the member reads it in the free ntfy app (Android, iOS) or the ntfy web app. It also works for members who use only the web app.

To turn it on, open **Integrations → ntfy**:

![The ntfy integration page with the switch, server address and access token](./img/admin-integrations-ntfy.png)

- **Offer ntfy notifications**: off by default. While it's off, members don't see ntfy at all.
- **ntfy server**: the address of your ntfy server, for example `https://ntfy.example.com` or `http://192.168.1.10:8080`. Leave it empty to use the public `https://ntfy.sh`.
- **Access token** (optional): only for a server that requires authentication to publish. Create a token with write access in ntfy (`ntfy token add <user>`) and paste the `tk_…` value. It's a [saved secret](#saved-secrets).

The page also shows how many members have chosen a topic. Famlin can't test the server on its own, because publishing needs a topic: once ntfy is on, set up your own topic in your profile and use **Send a test** there.

Members then set it up under **Profile → Notifications → ntfy notifications** (see [Notifications and profile](./notifications-and-profile.mdx#ntfy-notifications)). ntfy follows each member's push preferences, so it reaches them for the same events a push would, and works next to push or instead of it. It's independent of the **Push notifications** switch: you can turn push off and offer only ntfy. The admin's **Resend push notification** action resends the push only.

When the server's [public address](#first-login) is set, tapping an ntfy notification opens the post in the web app.

Privacy:

- The notification text (who did what, and the first words of a post or comment) passes through the ntfy server. On the public `ntfy.sh`, anyone who knows a topic name can read its messages. Famlin suggests a long random topic name, but for full privacy run your own ntfy server, ideally with [access control](https://docs.ntfy.sh/config/#access-control) so only your access token can publish and members subscribe with their own ntfy account.
- Famlin only ever sends to the server you configure here. Members choose a topic, never a server, and changing a topic needs a signed-in session (an API token can't redirect someone's notifications).
- The public `ntfy.sh` limits how many messages one address may publish for free, and Famlin sends one message per member. With an active family that limit can be reached within a day, after which messages are dropped (the server log shows `ntfy publish failed (ntfyRejected 429)`). For more than a few members, run your own server or use an ntfy.sh account's access token.
- The iOS ntfy app gets instant notifications only from `ntfy.sh`, or from a self-hosted server that sets `upstream-base-url: "https://ntfy.sh"` (only a hash of the topic is forwarded, never the message). Android needs nothing extra.

## Media integrations

Famlin can let members pick photos from external sources when composing a post, without copying anything into Famlin's own storage. Famlin only reads these sources (the one exception is the opt-in [Immich upload mirror](#mirroring-uploads-to-immich)), and they're not where Famlin keeps the photos members upload (that's [Storage](./storage.md)). Each source is configured once for the whole server (`/admin` → Integrations → **Immich** or **Local folders** → **Connection**); which albums each family can see is then set on that integration's **Families** tab. A family can have multiple linked albums across different sources.

![The Immich integration, Connection tab](./img/admin-integrations-immich.png)

### Immich

If your family already runs [Immich](https://immich.app) for photo storage:

**Recommended setup:** Create a dedicated Famlin user in Immich, then have family members share their albums with that user. This way, Famlin can list all relevant albums in one place without you manually linking each one.

1. In Immich (as an admin), create a user account for Famlin (e.g. `famlin@home.local`).
2. Have each family member share their albums with this Famlin user (in Immich, right-click an album → Share → add the Famlin user).
3. Create an API key for the Famlin account (log in as the Famlin user, Account settings → API Keys). A key scoped to just `album.read`, `asset.read`, `asset.view`, and `asset.download` is enough — Famlin only reads with this key. (The optional [upload mirror](#mirroring-uploads-to-immich) uses a second key.)
4. In `/admin` → Integrations → **Immich** → **Connection**, enter your Immich server URL (e.g. `https://immich.example.com`) and the API key, then click **Test connection** to confirm Famlin can reach it.
5. Save settings.
6. Open the **Families** tab and click **Set up** (or **Edit**) on a family: under **Linked albums** the dropdown now shows both the Famlin account's own albums and any shared with it. Pick the ones you want this group to see.

For linked albums, members never see an Immich login, token, or API key — the underlying image is streamed live from your Immich server through Famlin's own authenticated proxy. Members with their own Immich account can also [connect it themselves](#members-own-immich-accounts).

**Videos:** Famlin plays the browser-friendly version of a video that Immich has already made (H.264/AAC mp4), not the original file. A 4K HEVC clip from an iPhone therefore plays in every browser and on every phone, and uses far less data. Keep video transcoding enabled in Immich (Administration → Settings → Video Transcoding) and make sure the API key has the `asset.view` permission. If Immich has no converted version, or the key may not use it, Famlin streams the original file as before.

**Smart photo search:** members can search a family's photos by what's in them ("beach", "birthday cake") from the Photos view. Famlin uses Immich's own smart search for this, so it only works when Immich's machine learning is running with **Smart Search** enabled (Administration → Settings → Machine Learning) and the Smart Search job has processed your photos (Administration → Jobs). Photos Immich hasn't processed yet won't show up. Results are always restricted to the albums linked to that family, even though the Famlin account in Immich can see more. The read key's `asset.read` permission covers search. Photos uploaded directly to Famlin and albums from Local folders aren't searched.

Search needs **Immich 1.135 or newer**; on an older Immich the search box tells members search isn't available. **Immich 3.2 or newer is recommended**: on Immich 1.135 to 3.1, Immich's search only covers photos *owned* by the Immich user whose API key Famlin uses, so photos other Immich users added to a shared album you linked aren't found (they still appear in the Photos timeline). From 3.2 on, every photo in the linked albums is searched, all of a family's albums in one go. If Smart Search is turned off in Immich, members see a message saying so instead of results.

### Members' own Immich accounts

Off by default. When you switch it on, members who have their own account on your Immich server can connect it with a read-only API key, browse their own library in Famlin and share from it. See [My Immich](./my-immich.md) for the member side.

1. Open `/admin` → Integrations → **Immich** → **Connection**.
2. Enter the Immich server URL, if you haven't already.
3. Turn on **Members can connect their own Immich account** and save.

![My Immich option](./img/immich-personal-option.png)

It needs only the server URL. The read API key above and linked family albums are not required. Members never enter an address: their keys are only ever sent to the URL you set. It needs Immich 1.135 or newer.

You can see how many members are connected, never their keys or their libraries.

#### Connect with SSO

If your members sign in to Immich through an identity provider, they can connect with one button instead of creating an API key. This is optional and off by default. Set it up once:

1. In `/admin` → Integrations → **Immich** → **Connection**, turn on **Members can connect their own Immich account**, then turn on **Members can connect with SSO**.
2. Copy the redirect URL shown there: `https://<your Famlin address>/api/personal-immich/sso/callback`.
3. At your identity provider, add that URL to the redirect URIs of the client **that Immich uses**, not the one Famlin uses to sign members in. Keep Immich's own redirect URIs.
4. Save the settings in Famlin.

The redirect URL uses your [public address](#first-login). If that isn't set, it uses the address you opened the admin UI with. Set the public address and have members use that same address, or connecting with SSO can fail.

Where to add it:

- **Authentik:** open the OAuth2/OpenID provider that Immich uses and add the URL under **Redirect URIs**.
- **Keycloak:** open the client that Immich uses and add the URL under **Valid redirect URIs**.
- **Google:** in the Google Cloud console, open **APIs & Services → Credentials**, open the OAuth client that Immich uses and add the URL under **Authorized redirect URIs**.

Immich needs OAuth turned on (Administration → Settings → Authentication Settings). If your Immich creates accounts for new SSO users automatically, a member without an Immich account gets one when they connect.

Members can always use an API key instead.

A member who shares something makes it visible to its audience in Famlin, including the original file with any GPS location in it. See [Security](./security.md#personal-immich-accounts).

| You | What happens |
| --- | --- |
| Switch the option off | Nobody can connect, browse or share. Saved keys stay, so already shared originals and videos keep working. Members can still disconnect. |
| Change or clear the Immich server URL | **All members' keys are deleted.** Already shared photos stay visible at reduced size; originals and videos stop working. Members have to connect again. |

### Mirroring uploads to Immich

Photos and videos that members post directly in Famlin normally live only in Famlin. If your family uses Immich as its photo archive, you can have Famlin **copy** them into an Immich album, one album per family. This is off by default and changes nothing until you turn it on for a family.

It is a mirror, not a storage location. Famlin keeps its own files and keeps deciding who may see them. Deleting something in Immich never affects Famlin.

**What gets mirrored:** the original photos and videos (full quality, not the resized copy Famlin shows) of posts shared with the **whole family**, including photos added to shared albums and trip check-ins. A Live Photo is uploaded with its video. Immich reads the capture date from the file, so photos land at the right place on its timeline.

**What is never mirrored:** media in [Family Circle](./managing-users-and-content.md) posts, gift lists and stories. A photo used in a circle post as well as a family-wide post stays out too. Also skipped: photos attached to ordinary comments, chat photos, wiki images, and photos that came from a linked album in the first place.

**Setting it up:**

1. In Immich, create a second API key for the Famlin user with these permissions: `asset.upload`, `asset.read`, `album.create`, `album.read`, `albumAsset.create`, `albumAsset.delete` and `person.read`. Keep the first key read-only. (`person.read` lets Famlin read Immich's face recognition on mirrored photos, see [faces on uploaded photos](#faces-on-uploaded-photos); without it mirroring still works, just without face tags.)
2. In `/admin` → Integrations → **Immich** → **Connection**, paste it into **Upload key (optional)** and click **Test upload key**. The test lists any permission the key is missing. Save settings.
3. Open the **Families** tab, click **Edit** on the family, and find **Mirror uploads to Immich**. Choose **Create a new album "Famlin – &lt;family name&gt;"** or an existing album. Optionally pick a **Mirror posts since** date to also copy older posts (empty = from now on). Click **Turn on mirroring** and confirm.

![The Families tab of the Immich integration, with each family's linked albums and upload mirror](./img/admin-integrations-families.png)

A background job runs every 10 minutes. The Families tab shows each family's mirror album and how many uploads are mirrored or failed; **Edit** shows the last error of each failed upload. **Sync now** starts a run straight away and retries failed uploads. A post is never held up by Immich: if Immich is down, the job fails, shows up on the Immich **Activity** tab (and under System status → Background jobs), and catches up on its next run.

**When a post is deleted or a photo is edited out**, Famlin removes it from the album. It never deletes the photo from Immich itself, and it only removes photos it added. If the album already held the same photo (because a phone backup put it there, say), Famlin leaves it alone.

**Pause** stops adding new photos. Famlin still takes photos of deleted posts back out of the album while paused. **Resume** picks up where it stopped. If a family is switched to another album (through the admin API), Famlin takes the photos it added out of the old album.

Removing a photo from the album never deletes it from Immich: it stays in the library of the Immich user the upload key belongs to. A mirrored photo that someone removes from the album by hand in Immich is added back on the next sync while its post exists.

An album that is linked to a **different** family under **Linked albums** can't be chosen as a mirror album, and another family's mirror album can't be linked: either way, one family's photos would show up in the other's Photos tab. Two families can share one mirror album; a photo posted to both is uploaded once.

:::warning Who can see the album is decided in Immich
Anyone the Immich album is shared with sees every mirrored photo, whether or not they are in the family in Famlin. Someone removed from the family keeps access to what was already mirrored until you change the album's sharing in Immich. Famlin does not manage Immich sharing.
:::

If you also link the mirror album to the same family as a linked album, Famlin recognizes its own mirrored photos: they don't show up twice in the Photos tab, and [new asset detection](#new-asset-detection) doesn't turn them into new posts.

### Local folders

Serve photos straight from a directory on the server — handy when your photos already live on the NAS Famlin runs on and are synced there by another tool (Syncthing, rsync, a phone upload app).

1. Make the directory visible inside the Famlin container: add a bind mount to the `famlin-backend` service in your `docker-compose.yml`, e.g. `- /volume1/photos/famlin:/media/photos:ro` (read-only is enough — Famlin never writes to it).
2. In `/admin` → Integrations → **Local folders** → **Connection**, enter the *container-side* path (e.g. `/media/photos`) and click **Check path**.
3. Save settings.
4. Every immediate subdirectory of that path is now a linkable album: open the **Families** tab, click **Set up** (or **Edit**) on a family, and pick a folder under **Linked albums**.

Only image files (`jpg`, `jpeg`, `png`, `gif`, `webp`, `avif`) directly inside the folder are listed — subfolders of an album and video files are ignored for now. Thumbnails are generated on the fly and cached inside the container.

### New asset detection

Each linked album can be configured to surface newly-added assets to your family automatically:

- **OFF** (default) — never notify about new assets. The album appears in Famlin but doesn't send alerts or create posts.
- **MANUAL** — send a notification when new assets appear. Members get a notification (as if a new post arrived) but Famlin doesn't auto-create a post — good for albums you want to stay aware of without flooding the feed.
- **AUTO** — automatically create a post in the group with new assets. An hourly job checks linked albums; when it finds new photos/videos, it creates a real post (authored by an admin, preferring a group-member admin if one exists) that flows through Famlin's normal post pipeline with notifications — good for auto-import workflows (e.g., a Synology camera folder that fills hourly, a cloud-synced photo album).

To set this, open the integration's **Families** tab, click **Edit** on the family, and choose a mode next to the album.

The hourly job runs at minute 15 of every hour (check the server logs to confirm it's running). On the first run for an album, it only initializes the watermark — it doesn't retroactively notify about pre-existing assets, only new ones added after that point.

### Mapping people in albums

For Immich albums with face recognition data, you can map recognized people to display names and optionally link them to Famlin users. This lets members filter album views by person when composing a post (e.g., "show me photos of Alice") and keeps face data private — only admin-mapped people are visible to family.

1. Go to `/admin` → Integrations → **Immich** → **People**. The recognized people come from Immich's face recognition.
2. Under **Unmapped people**, search or browse the grid of recognized faces and click a person. The catalog includes people detected across your linked albums, including those in albums shared by other Immich users — these may not have thumbnails available if they're only recognized in shared albums you don't directly own.
3. Fill in the **Display name** (a human-readable name shown to family, e.g. "Alice" or "Grandpa") and optionally a **Family member** (pick a Famlin user if this person is someone in the family; leave blank otherwise), then click **Save**. Mapped people now appear in member UI when they're picking photos for a post, scoped to each group's linked albums.

**Merging people with the same label:** When you map two provider-side persons (e.g., the same child recognized separately in two parents' Immich libraries) to the same display name, Famlin treats them as one person for your family. The people picker shows a single entry, photo filters match all photos tagged with that label, and posts show one chip instead of duplicates. This is handy when the same person appears in multiple photo sources — just give them the same label and they merge automatically. The admin UI's **Display name** input suggests existing labels to make this easy; reusing a label is how merging happens.

Mapped people also appear as tags on posts in the family feed, showing who's in each photo — when a person is linked to a Famlin user, their profile avatar appears on the tag.

To remove a mapping, click the × next to it under **Mapped people**.

#### Faces on uploaded photos

Photos members upload straight into Famlin have no face data of their own. Once the [upload mirror](#mirroring-uploads-to-immich) has copied them into a family's Immich album, Immich runs its face recognition on them like on any other photo, and Famlin reads the result back with the upload key. Mapped people then show up on those posts too: as tags in the feed (including photos added to shared albums and trip check-ins), and in the **Photos** tab's person filter.

- There's nothing extra to turn on: it works for every family with mirroring on, as long as the upload key has the `person.read` permission. **Test upload key** lists it when it's missing.
- People recognized in the mirror albums appear in the **People** tab's catalog, so you can map them like everyone else. If the upload key belongs to a different Immich user than the read key, Immich keeps separate face entries for each user: map both under the same display name and Famlin merges them.
- Immich needs a few minutes after an upload to detect faces, and Famlin refreshes what it knows about each album every 10 minutes, so new tags can take a while to appear.
- Only photos that are actually mirrored get tags. Circle posts, gift lists and stories are never mirrored, so they never get face tags this way. Photos posted before the family's **Mirror posts since** date only get them if you backfill.

## Branding

You can give your Famlin server your family's own look: a **family name** ("The Janssens"), a **color**, and a **logo**. It's set once for the whole server, in `/admin` → Server settings → **Branding**, and applies in the mobile app and the web app. With nothing set, Famlin looks exactly as it always has.

![Server settings, Branding section](./img/admin-settings-branding.png)

- **Family name** (up to 40 characters) appears in the app header and on the login screen, and becomes the title of push notifications and the subject of notification emails ("New activity in The Janssens"). Leave it empty to keep "Famlin".
- **Color** — pick one of the curated presets, or choose **Custom** and enter any hex color. The live preview shows the result:
  - If your color is too light for white text to stay readable on buttons, Famlin automatically darkens it until it meets the WCAG AA contrast ratio (4.5:1), and the settings page tells you which color it will actually use. Your original choice is what's saved, so you can always come back to it.
  - Circle, milestone and trip posts each have their own color (coral, gold and blue). If your brand color is close to one of them, that post color automatically moves to a different hue, so a circle post can never be mistaken for a normal family post. The preview lists which ones changed.
- **Logo** — PNG, JPEG or WebP, up to 5 MB (SVG isn't accepted). Famlin re-encodes it, resizes it to at most 512 px, and also uses it as the web app's browser icon. A square image works best.

The login screen gets a soft gradient background derived from your color. It deliberately never shows a photo: everything before login is visible to anyone.

:::caution[Public by design]
The logo and family name are visible to anyone who opens your server's address — the login page has to show them before anyone has signed in. Don't put anything in them you wouldn't put on a doorbell.
:::

**When it shows up:** the web app picks up a change on the next page load. The mobile app applies the brand right after someone connects to your server, and picks up a later change the next time the app is started from scratch — it never changes colors while someone is using it. The app icon and store name can't change; they belong to the shared Famlin app. Mobile branding needs an app version with branding support; older installed apps keep the default look, but the push-notification title uses the family name on every version.

The invite page that invite links open also shows the family name, logo and colors. Branding is included in the [data export](./managing-users-and-content.md) and comes back with a restore.

## Themes

**Themes** change how the Famlin web and mobile apps look for your members; members pick one in **Profile → Appearance** (see [Appearance and themes](./notifications-and-profile.mdx#appearance-and-themes)). Open **Themes** in the admin sidebar (`/admin/themes`). The page has two tabs: **On this server**, where you choose which themes members can pick and the default, and **Catalogs**, where you install themes (the tab shows how many updates are waiting). The admin interface itself is never themed.

![The Themes admin page](./img/admin-themes.png)

- **Available themes** lists every theme on your server with a checkbox: tick the ones members may choose. With many themes, use the search field (name, description, tags or author) and the filter (offered, not offered, community, built in); the list shows the first 12 until you click **Show all**, and **Offer all shown** / **Offer none shown** tick or untick everything the search and filter show at once. The standard **Famlin** theme is always offered and can't be unticked. If only Famlin is offered, members don't see an Appearance section at all.
- **Default theme** is what members see until they pick one, and on the sign-in page. Only an offered theme can be the default. If you untick the theme that is currently the default, the default goes back to Famlin.
- Press **Save** to apply. The web app picks changes up on the next page load; the mobile app on its next start from scratch.
- Famlin has one built-in theme, **Famlin**; every other theme (Social, Classic 95, Glass, Glossy '07, ...) comes from a [catalog](#community-themes-catalogs). An installed theme is never offered until you tick it here.
- A member's own choice is never changed by you changing what is offered: if a theme they picked stops being offered, they simply see the server default instead, and their choice comes back if you offer it again.
- A family's [brand colour](#branding) stays the accent colour in every theme.
- The choice is part of the [data export](./managing-users-and-content.md) and comes back with a restore.

For scripts, `GET /api/admin/themes` shows the themes available, the ones offered and the default, and `PUT /api/admin/themes` with `{"offered": [...], "default": "..."}` changes them (signed-in admin; an unknown theme or a default that isn't offered is rejected).

### Community themes (catalogs)

Apart from the standard Famlin theme, all themes are **community themes**, installed from a **catalog**: a GitHub repository whose **latest release** lists themes. A theme only carries colours, shapes, shadows and fonts and picks one of the built-in looks; it never contains code, so installing one can't run anything on your server or your members' devices. (Want to make one? See [Creating themes](./creating-themes.md).)

![The Catalogs section of the Themes admin page](./img/admin-theme-catalogs.png)

**The official catalog.** While the official Famlin catalog (the public GitHub repository `TimVanOnckelen/famlin-themes`, with the Social, Classic 95, Glass and Glossy '07 themes) isn't linked yet, **Catalogs** shows an **Add the official Famlin catalog** button. Famlin contacts GitHub only after you click it; nothing is fetched before. Once linked, the button disappears.

**Link another catalog.** In **Catalogs**, type the repository as `owner/repo` (or paste its GitHub URL) and click **Add catalog**. Famlin reads the repository's latest release once to check it; if that fails you see why (repository or release not found, access refused, not a valid catalog, GitHub unreachable).

- **Public repository:** nothing else is needed.
- **Private repository:** add an **access token**: a GitHub *fine-grained personal access token* limited to **that one repository** with read-only **Contents** permission (nothing else). The token is only ever sent to `api.github.com`. It is write-only: after saving, Famlin shows **Token saved** with **Replace token** and **Remove token**, and never displays it again. It is dropped if you change the catalog's repository, and it is **not** part of the data export: enter it again after a restore.

**Screenshots.** Under each theme the overview shows up to three preview images supplied by the theme's author; click one to enlarge it and step through the others. Once you install a theme and offer it, members see the same screenshots in the theme store (of the version you installed, also while an update is waiting). Famlin downloads them with the catalog (checking their checksum and re-encoding them as small WebP images), keeps them on the server, and removes them with the catalog. A screenshot that cannot be fetched or read is simply left out; it never makes the catalog report a problem, and they are not part of the data export (a refresh fetches them again).

**Install, update, remove.** Each catalog shows how many themes it has, how many are installed and how many have an update. Click **Show themes** to open its list (it starts open when you have a single catalog), then search it and filter it to installed themes, themes with an update or themes not installed yet; once you have a catalog, the form to link another one folds away behind **Add a catalog**. Each catalog lists its themes, with who made each one ("by *name*", linked to their GitHub page when they gave a login). **Install** adds a theme to your server; installing does **not** offer it to members, so tick it under **Available themes** on the **On this server** tab (it shows a **Community** badge) and save, like a built-in theme. Famlin checks every catalog **once a day** and when you click **Check now**; when a newer version exists the button reads **Update to x.y.z**. Updates are never installed automatically: an admin clicks it. **Remove** deletes an installed theme, and members who were using it go back to the default theme. Removing a catalog does not remove the themes already installed from it.

**What members see.** An installed theme appears in the theme store like any other, with a small **Community** label, who made it, a small drawing of its look in its own colours and its screenshots. On the web it applies at once; the mobile apps draw it from the next time they start. Apps that are too old to draw community themes simply don't list them.

For scripts, the catalogs live under `/api/admin/theme-catalogs` and the installed themes under `/api/admin/installed-themes` (signed-in admin only; an API token is refused).

## Navigation links

**Navigation links** put your family's other services, such as webmail, a family tree, shared documents or an account portal, one click away inside Famlin. Open **Navigation links** in the admin sidebar (`/admin/nav-links`).

![The Navigation links admin page](./img/admin-nav-links.png)

- **Add link** adds a link. Give it a **Name** (up to 40 characters), an **Address** starting with `https://` or `http://`, and an **Icon**. Other kinds of address, such as `javascript:`, are refused.
- **Opens in** decides where the link opens. **New tab** opens a new browser tab on the web and the phone's own browser in the mobile app. **Same tab** replaces Famlin in the current tab on the web, and opens a browser sheet on top of the mobile app, so members come straight back to Famlin when they close it.
- **Visible to** limits a link to members of some families. Leave every family unticked to show the link to everyone. Members never receive links they aren't allowed to see. If you delete every family a link was limited to, the link stays hidden until you change it.
- Use the arrows to change the order and the bin to remove a link. You can add up to 12 links. Press **Save** to apply.

Members see the links in the web app's sidebar and under **Family links** on their profile in the web and mobile apps (see [Family links](./notifications-and-profile.mdx#family-links)). The links are part of the [data export](./managing-users-and-content.md) and come back with a restore.

For scripts, `GET /api/admin/nav-links` returns every link and `PUT /api/admin/nav-links` with `{"links": [...]}` replaces the list (signed-in admin; see the API reference).

## Maps

A post can carry a location. By default, the mobile app shows it on a small map and members pick the place on a map, with tiles from OpenStreetMap. Choose how maps work under **Server settings → Maps** (`/admin/settings?section=maps`).

![The Maps section of Server settings](./img/admin-maps.png)

**Map tiles** offers three choices:

- **OpenStreetMap** (default). The apps load map images from `tile.openstreetmap.org` and look up place names at `nominatim.openstreetmap.org`. The web app links a post's place to openstreetmap.org. Nothing to set up.
- **Own tile server.** The apps load map images from a server you run or pay for, and nothing is sent to OpenStreetMap. Fill in:
  - **Tile URL**: an `https://` address with `{z}`, `{x}` and `{y}` in it, for example `https://tiles.example.com/{z}/{x}/{y}.png`. `{s}` (subdomain) and `{r}` (`@2x` on sharp screens) also work. Only signed-in members receive this address, so it may contain an API key.
  - **Attribution**: the credit shown in the corner of the map, as your tile provider's licence requires, for example `© OpenStreetMap contributors`. Plain text, up to 200 characters.
  - **Place name lookup** (optional): the `https://` address of a [Nominatim](https://nominatim.org)-compatible server. When a member picks a place, the app asks it for a name such as a street or town. Leave it empty and members type the name themselves.
  - **Tile coordinate system** and **Place name coordinate system**: the coordinate system your tile server and place-name lookup expect — **WGS-84** (default), **GCJ-02** (AMap/Tencent) or **BD-09** (Baidu). Posts always store WGS-84; the mobile app converts coordinates on the device only for custom maps, only when **GCJ-02** or **BD-09** is explicitly selected, and only in the region where these providers shift coordinates, so points outside it (and any unrecognized setting) are sent unchanged. Switching back to OpenStreetMap or Off ignores these settings.
    - How the mobile app decides where to convert: a plain bounding box on the device (`longitude` 73.5–135, `latitude` 18–54 in WGS-84) approximates the region where these providers apply coordinate offsets, purely as a geometric approximation for conversion.
    - Baidu's own native tiles use a separate BD-09MC projection and won't work through the `{z}/{x}/{y}` template; these choices only select the coordinate system for a compatible XYZ tile server.
- **Off.** No map is drawn and nothing is looked up. Members can still add their current location by GPS and give it a name, and it shows as text under the post.

Press **Save**. Apps pick up the change the next time they open. With **Own tile server** chosen but no tile URL saved, the apps treat maps as off and never fall back to OpenStreetMap. Mobile apps connected to a server older than this setting keep using OpenStreetMap. What each choice sends where is under [Maps and places](./security.md#maps-and-places).

## Next steps

Once your admin account and login method are set up, [invite family members](./inviting-family.md) to start using Famlin.
