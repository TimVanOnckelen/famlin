---
sidebar_position: 5
---

# Managing users, groups, and content

Day-to-day admin tasks all live under `/admin`, alongside the initial setup covered in [Admin configuration](./admin-configuration.md) and [Inviting family members](./inviting-family.md).

## Dashboard

`/admin` opens on the **Dashboard**: totals for users, groups, posts, comments and likes, recent activity, the most active groups, and a 14-day trend. Use **Refresh** to reload it at any time; if loading fails, the page offers a retry instead of an endless spinner. Recent activity respects [Family Circles](./security.md#what-administrators-can-see): it only shows posts in circles you belong to, while the totals and the trend count everything. Each activity row is labeled with its post type (update, milestone, poll, trip, album, gift list or event). When a newer Famlin version is available, a banner (shown on every admin page) links to its release notes. Quick links point to the API documentation and the project's [GitHub Discussions](https://github.com/TimVanOnckelen/famlin/discussions). Once your server has 20 or more posts, the dashboard also shows an **Enjoying Famlin?** card inviting you to star the project on GitHub or join the Discussions; it is a pair of plain links (nothing is sent unless you click one), and **Hide** removes it for good in that browser.

![The admin dashboard](./img/admin-dashboard.png)

## Users

The **Users** page lists every account, their group memberships, and whether they're an admin. Accounts are always ordered by ID (ascending), including when loading more rows or refreshing after an edit. Background refreshes keep the table and open management modals visible and preserve previously loaded pages.

The toolbar above the table filters the list on the server: a **search** over name and email (case-insensitive), a **group** dropdown, and a **role** dropdown (**Everyone** or **Admins only**). Combine them freely; **Clear filters** resets everything, and **Load more** pages through the filtered result. Changing a filter starts a fresh result set from the first page.

Confirmations and messages throughout the admin panel use in-app modals. All modals close with **Esc** or a click outside the window, except while a save is in progress. Destructive confirmations focus **Cancel** by default; press **Confirm** to proceed.

- **Add a member** — click **Add member** to open the same modal used from the Groups page (see below). It defaults to **Invite** mode (pick a group, optional email, expiry); switch to **Create with password** to set up an account directly — name, email, password (8+ characters), an admin checkbox, and which groups to add them to — for family members without email/OIDC. Useful for an account that won't sign up itself via OIDC or an invite link.
- **Toggle admin access** — click the shield icon on a user's row. Admins can reach every page under `/admin`, so keep this limited to people you trust. You can't remove admin access from the last remaining admin — Famlin blocks that so you can't accidentally lock everyone out.
- **Reset a password** — click the key icon to open the password modal, enter a new password (8+ characters), and press **Save**. The input is masked, validation and server errors appear inside the modal, and duplicate submissions are blocked while saving. After success, share the password with the user directly. There's no self-service/email-based reset flow yet. Resetting a password immediately signs that account out everywhere else it was logged in.
- **Reset two-step verification** — shown only on the row of a member who switched [two-step verification](./security.md#two-step-verification) on: the circular-arrow icon turns it off after a confirmation, for someone who lost their phone and their recovery codes. Their password alone signs them in until they set it up again, so only do this for someone you know asked. It needs a signed-in admin; an admin API token can't do it.
- **Remove passkeys** — shown only on the row of a member who has [passkeys](./security.md#passkeys): the devices icon removes all of them after a confirmation, for a lost or stolen device. Their password still signs them in and they can add new passkeys. It needs a signed-in admin; an admin API token can't do it.
- **Manage group membership** — click the people icon to open a modal listing every group with add/remove buttons. This is the same membership data as the Groups page, just scoped to one user.
- **Toggle notifications** — the bell and mail icons flip all push/email notification types for that user on or off in one click; per-event-type settings (new post vs. comment vs. like) are only editable by the user themselves, in the app.
- **Delete a user** — permanently removes the account, and everything they created with it: their posts, comments, likes, and favorites are deleted along with them (unlike removing someone from a group, below, which keeps their existing posts/comments visible). This can't be undone. You can't delete your own account this way, and you can't delete the last remaining admin.

Members can also delete their own account without asking you, from **Profile → Delete account** in the web app or **Profile → Account → Delete account** in the mobile app (they have to type `DELETE` to confirm). It's the same permanent removal as the admin action above, so their posts, photos, comments and chat messages go with it and can't be restored. The only account that can't do this is the last remaining admin — if that's you and you want out, make someone else an admin first.

## Mobile devices

The **Devices** page shows the latest mobile diagnostics each member has shared with this server: install ID, platform, OS version, app version/build and push permission. The summary counts devices by app version/platform and shows how many have denied push permission; the list is grouped by member details to help with support questions.

![The admin devices page](./img/admin-devices.png)

This is current state only. There are no timestamps, last-seen values or activity history, and the page receives no data from the web app. Removing a device clears its diagnostics row; its push token remains registered unless the member logs out or Expo reports the token as unregistered.

## Diagnostic reports

Members can measure how smoothly the feed scrolls on their phone and send the result to you (**Profile → About → Advanced → Report scrolling performance** in the mobile app; see [Report a slow feed](./notifications-and-profile.mdx#report-a-slow-feed-mobile)). The **Diagnostics** page (under **Monitoring** in the admin menu) lists those reports, newest first: who sent it and when, the phone and app version, a rating for the screen (UI) and app (JS) threads, and the full report text.

![The admin diagnostics page](./img/admin-diagnostics.png)

The ratings use Apple's hitch-time thresholds: under 5 ms of late frames per second of scrolling is *good*, 5 to 10 is *noticeable*, above 10 is *poor*.

Reports stay on your server: Famlin never forwards them, and they're deleted automatically after 30 days (the **Prune diagnostic reports** job on the System status page). If a report points at a problem in Famlin itself, use **Copy** and paste the text into an issue on [GitHub](https://github.com/TimVanOnckelen/famlin/issues) — that's the only way the developers see it. **Delete** removes a report straight away. Reports are not part of the admin export or a restore; a member's own reports are in their member export, and are deleted with their account.

## Groups

The **Groups** page is a two-pane view: pick a group on the left, manage it on the right. The detail pane shows the group's feature state as chips under its name — chat, stories and allowed post types, each opening the group form when clicked — and below that the **Members**, **Circles** and **Invites** tabs, each with a live count.

![The Groups page](./img/admin-groups.png)

The group form (**New group** or **Edit**) holds the name, description, allowed post types, and the chat and stories switches:

<img src={require('./img/admin-group-edit.png').default} alt="The group form" width="360" />


- **Create / edit / delete a group** — **New group** at the top, or **Edit**/**Delete** on the selected group. A group just has a name and description; deleting one removes its posts and comments along with it (unlike posts/comments, a deleted group can't be restored).
- **Choose which post types the group allows** — the group form's **Allowed post types** section has one checkbox per post type the server supports (plain updates, milestones, polls, events, trip journals, shared albums, [gift lists](./gift-lists.md), and any added later). Leave every box checked (the default) to allow all of them, including types added in a future update — you don't need to come back and re-check anything after an upgrade. Uncheck a type to hide it from that group's post composer; at least one type must stay checked. Existing posts of a type you later uncheck aren't affected — they stay visible, only creating new ones of that type is blocked.
- **Enable or disable group chat** — the group form has a **Chat** toggle (off by default). When enabled, members can send messages in a shared group chat, pin photos/videos to messages, and see which members have read the latest messages. Chat is not end-to-end encrypted. When a milestone post is created in a group with chat on, a system message is automatically posted in the chat to announce it. Members control their own push-notification preference for chat messages from their profile settings.
- **Enable or disable stories** — the group form has an **Enable stories** toggle, **on by default** (including for groups that existed before stories were added — an upgrade turns stories on everywhere, so switch it off for any group that shouldn't have them). Stories are photos members share for 24 hours, decorated with text, stickers and drawings in the mobile app; after 24 hours they're permanently deleted, photo included, unless the author kept the story as one of the group's **Highlights**. Viewers can react and send the author one private reply, and the author can see who viewed it. Turning the toggle off stops new stories and also hides the group's existing stories and Highlights (turning it back on shows the Highlights again). Stories are created in the mobile app only; the web app can view, react and reply. Members opt in to push notifications for new stories from their profile (off by default, at most one per person per group per day). In the mobile story viewer, drag the photo downward to dismiss it: the photo follows your finger and reveals the previous screen. A short drag returns quickly and can be interrupted by another swipe; a longer drag or quick downward flick closes the viewer. The photo lightbox uses the same gesture for photos and videos, including swipe-to-close for videos. Playback pauses during the gesture.
- **Add an existing user to the group** — the **Add an existing user** button on the **Members** tab (the same action as "manage group membership" on the Users page).
- **Add a new member to the group** — click **Add member** on the **Invites** tab to open the same modal as on the Users page, preselected to this group; see [Inviting family members](./inviting-family.md) for the invite flow it defaults to.
- **Add existing users** — click **Add an existing user** on the **Members** tab to open a modal listing every account not already in the group. Each row has an **Add** button. Added users leave the available list, and the modal stays open so you can add several people before closing it.
- **Remove a member** — the ✕ icon that appears when you hover (or keyboard-focus) their row. Removing someone from a group does **not** delete their existing posts/comments in that group — those stay visible to the remaining members (a deliberate choice, not a bug). It **does** remove them from every circle in that group, immediately: a circle is a smaller audience *inside* the family, so it can't keep granting access to someone the family itself no longer includes. Circles in their other families are untouched.
- **Family Circles** — the **Circles** tab in the detail pane. A circle is a smaller audience *inside* the group ("Grandparents", "Cousins", "Adults only"), so a family doesn't have to split into separate groups to share with part of it.
  - **Create a circle** with a name and optional description, then add members from the group's own member list — only people already in the group can be added, since a circle narrows the group rather than granting access to it.
  - **Create and manage circles**: **New circle** opens a modal for its name and description. The pencil button on a circle opens the same form to edit these fields without changing its members or posts. Expand a circle's member list to see the same member cards as the parent group. **Add to circle** opens a modal listing only group members who are not already in that circle; each can be added individually without closing the modal. Removing someone requires confirmation.
  - **Members choose the audience when posting**: the composer offers "Everyone" or any circle they belong to. A circle post is invisible to everyone else in the family — feed, search, photos, comments, notifications, and the photo file itself.
  - **Circles are private, including from you.** Members outside a circle can't see that it exists. And *you* can only read a circle's content if you're a member of it — circle posts don't appear on the Content page unless you're in the circle. This is deliberate: an admin flag shouldn't be a key to every private conversation in the family. The trade-off is that you can't moderate content in a circle you're not in; if you need to, add yourself to the circle — and note that **its members will see you there**, because anyone in a circle can open its member list from a post and see who joined and when. Circle access is something you can take, not something you have silently.
  - **Deleting a circle permanently deletes its posts and its [Family Wiki](./family-wiki.md) pages**, along with their comments, photos and reactions. There is no restore, and no option to move the content back to the whole family — silently widening an audience is exactly what circles exist to prevent. The confirmation tells you how many posts and wiki pages will be destroyed; if you're not in the circle, that count is all you'll be able to see of them.
  - **Members can leave a circle themselves** from the app. Leaving a circle never removes them from the family group — they just stop seeing that circle's content. Only an admin can add them back.
- **Family admins** — a member can be a **family admin** of one family: the member row shows a **Family admin** badge, and **Make admin** / **Demote** appoints or removes the role (the same change a family admin can make from the web and mobile apps). A family admin manages *only their own family* from the apps: its name, chat and stories switches and allowed post types, its invites, its circles (management only, never circle content), and removing ordinary members. They cannot remove server admins or other family admins, link media albums, moderate content, create or delete families, or change anything server-wide. Existing families start with no family admin and behave as before, and you can always appoint or demote as server admin, so a family can't lock itself out — if the last family admin steps down, the family falls back to your management. The **Invites** tab shows who created each invite.

  ![A family's Members tab with two family admins and the Make admin / Demote buttons](./img/admin-group-family-admins.png)

- **Photos**: at the bottom of the detail pane, links to the family's albums on the [Integrations](./admin-configuration.md#integrations) page. Linked albums and the Immich upload mirror are set per family on each photo source's **Families** tab.
- **Invites** — the **Invites** tab (status, copy link, revoke); see [Inviting family members](./inviting-family.md) for that flow.

## Content moderation

The **Content** page gives admins cross-group visibility into posts and comments, without needing to be a member of every group.

- Switch between the **Posts**, **Comments** and **Stories** tabs, and narrow the list with the filter bar: a text search over the content, a group filter, and an author filter (combine them freely; **Clear filters** resets everything).
- The posts tab also shows each post's comment/like counts and marks milestone posts; the comments tab shows a snippet of the post each comment was left on.
- **Delete** (trash icon) removes a post or comment permanently — the same as a member's own delete. This can't be undone.
- **Edit** (pencil icon, posts only) changes a post's text — to fix a typo or take out something that shouldn't be there. The post shows as *edited*; it stays the author's post. Photos can't be changed from here; admins can edit a post's text and photos from the post's detail view in the web or mobile app, the same way authors edit their own. If the post was shared with several families, only that family's copy changes.
- The **Stories** tab lists live stories and Highlights (with a thumbnail, whether it's still live or kept as a Highlight, and its view/reaction counts); it has no text search, since stories are photos. Deleting a story removes it and its photo permanently. **Private replies to stories are never shown to admins** — they're between the viewer and the story's author only.
- **Resend push notification** (bell icon, posts only) re-delivers a post's push notification to the group — useful if a member's device was offline or missed it the first time. It only resends the push itself; it doesn't send another email or add a duplicate entry to anyone's in-app notification history.
- **Content in circles you're not in isn't listed here.** Family Circles are a real privacy boundary that applies to admins too, so posts and stories shared with a circle you don't belong to are excluded from every tab — see the Circles bullet under [Groups](#groups) above.
- **Cross-posted content is moderated per group.** When a member shares a post with several of their groups at once, each group gets its own independent copy. Deleting one group's copy from the Content page only removes that copy — it doesn't touch the copies in the post's other groups.

There's no bulk delete action.

## Push notification log

The **Push notification log** page lists every push-notification send attempt — both automatic (a new post, comment, reaction, ...) and manually resent from the Content page — newest first. Each row shows when it was sent, the notification type, which post it was for (if any), how many people were eligible, how many devices were actually reached, how many failed, and who triggered it ("System" for automatic sends, otherwise the admin who clicked resend).

## Webhooks

**Webhooks** let another system react when something happens in a family: flash a Home Assistant light when a milestone is posted, start an n8n workflow for every new photo post, or run your own script. Each webhook is bound to **one family** and points at one URL; Famlin sends it a small signed JSON message for every event you subscribed to.

![The Webhooks page, with the delivery log of one webhook expanded](./img/admin-webhooks.png)

Webhooks are managed by a signed-in admin only; an API token can't create, change or read them, even with admin access. For the message format, signature checks and examples, see [Webhooks](/developers/api#webhooks) in the developer docs.

**Add a webhook**

1. Open **Webhooks** in the admin menu and press **Add webhook**.
2. Pick the **family**, enter the **URL** (`http://` or `https://`) and tick the **events** to receive: post created, edited or deleted; comment added; reaction added; event RSVP; member joined; story created. At least one is required.
3. Press save. Famlin shows the webhook's **secret** (`whsec_...`) **once**. Copy it into the receiver now; it is used to verify that a message really came from your Famlin server and can't be shown again. If you lose it, use **Rotate secret**: the old one stops working immediately.

The list only shows each webhook's host (for example `192.168.1.20:8123`), never the full URL, because the URL often contains a secret of its own (a Home Assistant webhook id, an n8n path). Editing the URL asks for a new URL and generates a **new secret**, shown once; leave the URL blank to change only the events.

**What a receiver gets.** Only IDs: the event, the family, the post, comment or member involved and who did it, never post text, names or photos. The receiver can look up details through the [API](/developers/api) with its own access token, which keeps Famlin's normal privacy rules in charge. A post cross-posted to several families produces one message per family, to that family's webhooks.

**Which addresses work.** A webhook can point at a device on your home network (`192.168.x.x`, `homeassistant.local`) or on the internet. Famlin refuses addresses that would let a webhook probe the server itself or its cloud environment: loopback (`127.0.0.1`, `localhost`), link-local addresses (including the `169.254.169.254` cloud metadata address), multicast, the Alibaba Cloud metadata address, IPv6 addresses that embed one of these (including 6to4 and Teredo) and the server's own addresses. The check happens again every time a message is sent, and redirects are not followed, so point the URL at the final address.

**Send test** queues a `webhook.test` event (an empty payload) so you can check the receiver and its signature check without waiting for real activity. It is only available while the webhook is enabled, and a failed test isn't retried.

**Delivery log.** **Show delivery log** lists every attempt, newest first: time, event, attempt number, status (pending, delivered, failed or will retry), HTTP status, duration, the error and, for a retry, when it runs next. **Show payload** displays exactly what was sent. Errors are *Timed out* (the receiver didn't answer within 5 seconds), *Could not connect*, *Hostname could not be resolved*, *Address not allowed*, *Redirects are not followed*, and *Receiver returned an error status* (anything other than 2xx). The log is kept for 30 days, then pruned by a daily job.

**Retries and automatic disabling.** A failed message is retried up to five more times, after 30 seconds, 2 minutes, 10 minutes, 1 hour and 6 hours. A message counts as *failed* only once all its retries are used up, about 7.5 hours after the first attempt; any delivered message resets the count, and test messages never count. After **5 failed messages in a row** the webhook is switched off automatically (**Disabled automatically**), its queued retries are dropped, and a red banner on every admin page tells you, with an email to every admin if SMTP is set up (the same [alerts](#system-status) as backups; at most one email per day). Fix the receiver, then press **Re-enable**: the failure counter is reset and delivery starts again. Messages that were dropped are not replayed. Changing a webhook's URL also drops its pending retries, so they aren't sent to the new address. You can also **Disable** or **Delete** a webhook yourself; deleting also deletes its delivery log.

**What is never sent.** Nothing about posts, comments, reactions, RSVPs or stories in a [Family Circle](./security.md#families-and-circles), and nothing about gift lists, ever: even an ID would reveal that the post exists. Chat messages and the wiki don't produce webhook events, and webhooks are not part of data exports or backups (they hold credentials).

## Storage

**Integrations → Media storage** shows where uploaded photos and videos are stored: the driver (local folder or S3 bucket), the folder or bucket, prefix, endpoint and region, how many files and bytes it holds, and whether it's reachable right now.

Storage itself is configured with environment variables, not in the admin UI. While you're [moving media between local and S3](./storage.md#moving-an-existing-installation-between-local-and-s3) (or between two folders), the page also shows the old storage as **Fallback source**, the migration's progress, any conflicts and errors, and the **Clean up source** action.

![The Storage page](./img/admin-storage.png)

## System status

The **System status** page gives you one place to check that the server is healthy:

![The System status page](./img/admin-system-status.png)

- **Backups**: whether [scheduled backups](./maintenance.md#scheduled-backups) are on, the last backup's time, result and size, the next scheduled run, the stored database dumps, and a **Run backup now** button. It warns you when the backups folder isn't a mounted volume, because backups there wouldn't survive the container being recreated.
- **Disk space**: free space on the uploads volume and on the backups volume (shown once if they're the same disk). A volume counts as low below 1 GiB free or below 5% free.
- **Integrations**: only the integrations that need attention or are failing, with the time of the last connection check and a link to the [Integrations](./admin-configuration.md#integrations) page. Push delivery numbers (more than 20% failures over the last day is flagged) are on **Integrations → Push notifications → Activity**, and the [push notification log](#push-notification-log) has the details.
- **Background jobs**: when each scheduled job (On this day notifications, new album photos, story expiry, backups, the alert check, pruning old webhook deliveries) last ran, whether it succeeded, and its error if it didn't.
- **Database migrations**: the latest applied migration, and any that are pending or failed.

**Alerts.** When a backup fails, no backup has succeeded for more than twice the schedule interval, a volume is low on space, or a [webhook](#webhooks) was switched off after repeated failures, a red banner appears at the top of every admin page. Every admin also gets an email about it, at most one per problem per day for as long as it lasts. Emails need SMTP (Integrations → Email); they're sent even if member email notifications are switched off. Backup alerts only apply while scheduled backups are on.

## Backups

The **Backups** page in the admin menu has everything backup-related in one place.

![The Backups page: backups on this server, the schedule, and the data export](./img/admin-backups.png)

- **Backups on this server** lists every backup in the server's backups folder, newest first: date, size, where its photos are, and the Famlin version that made it. Backups marked **Before restore** are safety backups Famlin took automatically right before a restore. Until Famlin 1.0.0 every run also writes a database dump; those are hidden behind **Show database dumps** and can be restored too.
  - **Download** saves the file to your computer (keep a copy off the server).
  - **Delete** removes it from the backups folder for good. The shared copy of the photos stays.
  - **Restore** puts the whole server back to that backup — see below.
- **Back up now** (top right) starts a backup straight away, whatever the schedule.
- **Schedule**: turn scheduled backups on or off, choose daily or weekly, the hour, how many backups to keep, and whether photos are copied too. See [Scheduled backups](./maintenance.md#scheduled-backups).
- **Data export**: download a backup on demand, optionally with every photo inside (see [Data export](#data-export) below).
- **Encryption** turns on [backup encryption](./maintenance.md#encrypting-backups): Famlin generates a key, you download its **emergency kit** and confirm you stored it somewhere other than the server, and from then on backups are encrypted. Encrypted backups show an **Encrypted** badge in the list, or **Needs emergency kit** when this server doesn't have the key they were made with. From here you can download the kit again, **Generate new key** (again download its kit and confirm; older backups keep needing the older key, which the server keeps) or **Turn off** encryption. Only a signed-in admin can manage the key or download the kit, never an API token.

### Restoring a backup on a running server

**Restore** replaces *everything* on the server — every family, post, photo, account, password and setting — with the backup's. Only a signed-in admin can do it, not an API token.

![Restoring a backup: what happens, and typing the family's name to confirm](./img/admin-backups-restore.png)

1. Press **Restore** next to the backup. The dialog lists what will happen.
2. If the backup is encrypted with a key this server doesn't have (it shows **Needs emergency kit**), the dialog asks for the emergency kit it was made with: upload the file or paste its text. The kit's key is kept afterwards, so the same backup can be restored again without it.
3. Type your family's name (as set under [Branding](./admin-configuration.md#branding); **Famlin** if you never set one) and press **Restore and sign everyone out**.
4. Famlin first makes a **safety backup** of the server as it is now (encrypted too, when encryption is on). If that fails, nothing is restored.
5. While it restores, Famlin is unavailable for everyone (the apps show an error for a few moments). This takes seconds for a small family and a few minutes for a large one.
6. Afterwards **everyone is signed out**, you included, and signs in again with the password they had when the backup was made.

Saved credentials (OIDC client secret, SMTP password, Immich API key) are kept, because backups never contain them — unless the backup points that credential at a different server (another SMTP host, say); then enter it again. Changed your mind? Restore the **Before restore** backup the same way.

An older data export without passwords can't be restored here; restore it on a new server's setup screen instead (see [Restoring a backup](./maintenance.md#restoring-a-backup)).

## Data export

The **Backups** page has a **Data export** card with a **Download export** button. It downloads a zip containing:

- All posts, comments, reactions, and favorites, across every group — **including posts shared with circles you're not a member of**. This is the one place circle privacy doesn't apply, because a backup that silently left content out wouldn't be a usable backup. Treat the export file accordingly.
- All chat messages.
- Story **Highlights** (stories their authors kept) and their reactions. Live stories, who viewed them and private story replies are **not** included — a live story is deleted within 24 hours anyway, and replies are private between two people.
- The member list (names, emails, avatars, admin status), group membership, and circles.
- Every uploaded photo and video, including the original, unresized files — except the photos of live (not kept) stories.
- Your [branding](./admin-configuration.md#branding) — family name, color and logo.

**Include media in export** (on by default) decides whether photos and videos go into the zip. Switch it off for a small export of just the content, for example when your media lives in S3 and is backed up there: such an export can only be restored onto a server that already has the same media in its storage. See [Backups and exports with S3](./storage.md#backups-and-exports-with-s3).

It also includes every account's password (as a hash, never readable) and your server settings, so everyone signs in as before after a restore. It deliberately does **not** include the OIDC client secret, the SMTP password, the Immich API key, invite links, push tokens, device diagnostics, or API tokens — enter those secrets again after restoring. Keep the zip as private as the database itself.

It also includes circles and their members, poll votes, chat read positions, linked media albums and people mappings, and which photos belong to which circle — so it can be **restored onto a new, empty server** from that server's first-run setup screen. See [Restoring a backup](./maintenance.md#restoring-a-backup) for the steps and what you'll need to set up again afterwards.

**Passphrase (optional)** encrypts the download: enter at least 10 characters and you get a `.zip.age` instead of a `.zip`. Restoring it on a new server's setup screen asks for the same passphrase. Famlin doesn't store it, so it can't be recovered. See [The data export download](./maintenance.md#the-data-export-download).

The export itself is a manual, on-demand download, and can take a while to generate on a server with a lot of photos/videos. For automatic backups, turn on [scheduled backups](./maintenance.md#scheduled-backups) instead: they write the same zip without photos, plus one incremental copy of the uploads, rather than a full copy of every photo per backup.

### Members can export their own data

Every member — not just admins — can download a copy of their family's content from their own profile, under **Your data → Download my data** (web and mobile app). That export is scoped to what the member can already see in the app: every post in their groups, **including other members' posts**, with the comments, reactions, chat, and photos/videos that go with them, plus their own favorites and latest mobile device diagnostics. It never includes another group's content, posts in circles they're not a member of, other members' favorites or notification settings, or any of the server secrets listed above. Each member can request up to 5 exports per hour.
