import type { ServerSettings } from '../settings.js'

// The closed set of notification event types — Notification.type in the DB is
// a plain string, so this union is its single source of truth.
export type NotifyType =
  | 'new_post'
  | 'new_comment'
  | 'new_like_post'
  | 'new_like_comment'
  | 'mention'
  | 'on_this_day'
  // A MANUAL-mode MediaAlbumLink picked up new assets (src/jobs/newAssets.ts)
  // — not tied to any Post, unlike every other type here.
  | 'new_media_assets'
  // A USER chat message in a group's chitchat (routes/chat.ts) — push-only,
  // see pushOnChitchat below (deliberately no email preference, chat is
  // chattier than posts/comments).
  | 'new_chat_message'
  | 'new_direct_message'
  // A TRIP post check-in (services/postTypes/trip.ts's `checkin` interaction)
  // — push-only, reuses pushOnNewPost (see PUSH_PREF_FIELD in push.ts). Fires
  // instead of new_comment for a check-in comment (Comment.metadata.kind ===
  // 'trip_checkin'), see src/subscribers/notifications.ts.
  | 'trip_checkin'
  // A photo contribution to an ALBUM post (services/postTypes/album.ts's
  // `addPhotos` interaction) — push-only, reuses pushOnNewPost. Fires instead
  // of new_comment for a contribution comment (Comment.metadata.kind ===
  // 'album_photo'), same precedent as trip_checkin above.
  | 'album_photo'
  // A new Story (routes/stories.ts) — push-only and OPT-IN via pushOnStory
  // (default off), at most one per author per group per day (see the
  // story.created handler in src/subscribers/notifications.ts). Tied to a
  // story (relatedStoryId), never a post, like the two below.
  | 'new_story'
  // A private reply to the recipient's story — push-only, reuses
  // pushOnNewComment.
  | 'story_reply'
  // A reaction on the recipient's story — push-only, reuses pushOnNewLike.
  | 'story_reaction'
  // Gift lists (issue #307) — push-only, all on pushOnGiftList. Every one
  // concerns a GIFT_LIST post whose audience is its hidden circle, so
  // notify()'s circle filter keeps them to participants.
  // You were added as a participant (at creation or later).
  | 'gift_list_invite'
  // The Secret Santa draw happened or was redone. Its text must NEVER name
  // the recipient — pushes render on the lock screen.
  | 'gift_draw'
  // The person you're buying for added a wish; same-day additions bundle.
  | 'gift_list_updated'

// The recipient shape notify() loads once and hands to every channel — each
// channel picks the preference columns it cares about via wants().
export interface Recipient {
  id: string
  email: string
  emailOnNewPost: boolean
  emailOnNewComment: boolean
  emailOnNewLike: boolean
  pushOnNewPost: boolean
  pushOnNewComment: boolean
  pushOnNewLike: boolean
  pushOnChitchat: boolean
  pushOnStory: boolean
  pushOnGiftList: boolean
  // The member's ntfy topic, null = not subscribed (see ntfy.ts).
  ntfyTopic: string | null
  // The language notifications are written in; null/absent = the server's
  // defaultLanguage.
  language?: string | null
}

export interface ChannelSendArgs {
  type: NotifyType
  // Already narrowed to the recipients whose preferences opted into this
  // channel for this type (see wants()) — send() delivers to all of them.
  recipients: Recipient[]
  message: string
  // The language `message` is written in, for the channel's own text (push
  // title, email subject). Omitted = the server's defaultLanguage.
  language?: string
  settings: ServerSettings
  // null for event types with no associated post (currently only
  // new_media_assets, which is scoped to an album/group instead).
  postId: string | null
  // Set instead of postId for story notifications — lets the client's
  // notification-tap handler open the story viewer.
  storyId?: string | null
  chatConversationId?: string | null
  // Family chat (new_chat_message) only: the group whose chat the push tap
  // should open. Push data only — never stored on the Notification row, and a
  // separate key from chatConversationId because installed app builds open
  // that one as a direct message.
  chatGroupId?: string | null
  // Set only when an admin triggered this send manually (the "resend push"
  // content-moderation action) — omitted/undefined for every organic,
  // event-triggered send. Only the push channel acts on this (see
  // PushDeliveryLog); other channels ignore it.
  triggeredByAdminId?: string | null
}

// A delivery mechanism for notifications. The in-app Notification row is NOT
// a channel — it's the history feature and is always written by notify();
// channels are the optional ways that history additionally reaches people
// (push, email, and whatever integration comes next). One file per channel in
// this directory, registered in ./index.ts.
export interface NotificationChannel {
  id: string
  // Server-level switch (admin settings) — checked once per notify() call.
  isEnabled(settings: ServerSettings): boolean
  // Per-recipient preference for this event type.
  wants(recipient: Recipient, type: NotifyType): boolean
  // Must not throw for per-recipient failures — log and continue, so one bad
  // address/token never blocks the rest. notify() additionally traps a
  // channel-level throw so one broken channel can't stop the others.
  send(args: ChannelSendArgs): Promise<void>
}
