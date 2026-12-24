---
sidebar_position: 12
---

# My Immich

If you have your own account on your family's [Immich](https://immich.app) server, you can connect it to Famlin. You can then browse your own library inside Famlin and share photos and videos from it, without downloading and uploading them again.

Famlin only reads your library. It never changes, adds or deletes photos or albums in Immich. The one thing it creates is an API key, if you [connect with SSO](#with-sso).

My Immich works in the web app and the mobile app. Your administrator has to [switch it on](./admin-configuration.md#members-own-immich-accounts) first. If you don't see a **My Immich** section on your profile, it's off. Your server also needs Immich 1.135 or newer.

## Before you connect

:::warning
Whoever can see a photo you share can also open the original, including the location stored in it.
:::

This counts for everyone who can see the post, comment, album, trip, chat or story. Don't share a photo if the place where it was taken should stay private. Stories are the exception: they upload a copy (see [Stories](#stories)).

## Connect

Open **Profile** and find **My Immich**. There are two ways to connect. Use SSO if you can.

### With SSO

Use this if you sign in to Immich through your family's sign-in service (Authentik, Keycloak, Google and so on).

1. Tap **Connect with SSO**.
2. Sign in there as you do for Immich. If you are already signed in, you may not see a sign-in screen.
3. You return to Famlin, connected.

Check the name and email address shown, so you know it's the right Immich account. If you cancel at the sign-in service, nothing happens and you can try again.

Famlin makes an API key named **Famlin** in your Immich account for this, with only the five read permissions listed below. You can see it in Immich under **Account Settings → API Keys**.

If you don't see **Connect with SSO**, your administrator hasn't set it up. Use an API key.

:::note
If your Immich creates accounts for new SSO users automatically, connecting can create an Immich account for you if you don't have one yet.
:::

### With an API key

Tap **Use an API key instead** if you see it.

1. Sign in to Immich with **your own** account.
2. Click your profile picture, open **Account Settings**, then **API Keys**.
3. Create a new key and name it, for example, `Famlin`.
4. Select exactly these five permissions:
   - `user.read`
   - `asset.read`
   - `asset.view`
   - `asset.download`
   - `album.read`
5. Copy the key. Immich shows it only once.
6. In Famlin, paste the key and tap **Test**. Famlin tells you if the server can't be reached, if the key is wrong, or which permissions are missing.
7. Tap **Connect**.

All five permissions are needed. They only allow reading.

### After connecting

You never enter a server address. Famlin uses the one your administrator set. The section shows your Immich name and email address and the last four characters of the key.

Famlin stores the key encrypted and never shows it again. Nobody else can browse your library through Famlin, administrators included. See [Security](./security.md#personal-immich-accounts).

## Browse your library

The **Photos** tab gets a **Family / My Immich** switch. **My Immich** has:

- **Timeline:** your own photos and videos, newest first.
- **Albums:** your albums and albums others shared with you in Immich.
- **Favorites:** what you marked as a favorite in Immich.

The timeline and favorites leave out archived, trashed and locked items, and your partner's photos. An album shows what is in it, except trashed and locked items.

## Share

Select one or more items in **Photos → My Immich** and choose **Share** to start a new post with them. You can also pick **My Immich** as a source when you:

- write a new post, including to a circle or to several families
- add photos to a shared album
- add a trip check-in
- write a comment
- send a family chat or direct message
- create a story (mobile app only)

The usual limits apply: the number of attachments per post or comment, one attachment per chat message, and the longest video length your server allows. Preparing the items can take a moment. If one item can't be shared, none of them are.

In an album that someone else shared with you, you can also share their photos, since you can already see them.

Photos shared from My Immich are not copied to the family's [upload mirror](./admin-configuration.md#mirroring-uploads-to-immich), because they are already in Immich.

### What others get

Only the people who can see what you shared get access, and only to those items. They never see the rest of your library, and they don't need an Immich account.

- **Photos:** Famlin keeps a reduced copy (at most 1920 pixels). **Open original** shows the full file, straight from your Immich. The original contains the location and other details your camera stored.
- **Videos:** they play straight from your Immich. Famlin only keeps a still image of them.
- **Live Photos:** shared as a still photo.

Edits you make in Immich after sharing don't change the reduced copy.

### Stories

A story uploads a copy of the photo, the same way as a photo from your phone. It doesn't stay linked to Immich.

## If something is missing later

| What happens | What others see |
| --- | --- |
| You delete the item in Immich, or move it to the trash or the locked folder | Photos stay visible at reduced size, without the original. Videos show their still image and "This video isn't available right now". |
| Immich is offline | The same, until it's back. |
| You delete the key in Immich | The same, until you connect again. Famlin asks you to reconnect, with SSO or a new key. |
| Your administrator changes the Immich server address | The same. All saved keys are deleted, so connect again. |
| Your server is restored from a backup | The same. Connect again. |

Reconnecting only brings the originals and videos back if you connect the **same Immich user**. To switch to another Immich account, disconnect first.

Your administrator can switch My Immich off. You can then no longer browse or share, but what you already shared keeps working, and you can still disconnect.

## Disconnect

Open **Profile → My Immich** and choose **Disconnect**. If you have shared items, choose what happens to them. Items you prepared but never posted are deleted either way.

- **Keep:** Famlin copies the originals and videos into its own storage, so they keep working without Immich. This can take a while and runs in the background. Famlin deletes your key when the copying succeeds. If some items can't be copied, you are told how many. You can try again, finish without them (only the reduced copy stays), or remove the shared items instead.
- **Remove:** Famlin withdraws your shared photos and videos from posts, comments, albums, check-ins and chats, and deletes the reduced copies. If you tried **Keep** first and it didn't finish, the items it already copied are removed too. Posts stay. A comment or chat message that held nothing else is usually deleted. This can't be undone.

In both cases your photos and albums in Immich don't change. Famlin doesn't delete the key in Immich. To delete it, go to **Account Settings → API Keys** in Immich and delete the key named `Famlin` (or the name you gave it). If you connected more than once, there can be several.

If your Famlin account is deleted, your key and your shared items are deleted with your posts.
