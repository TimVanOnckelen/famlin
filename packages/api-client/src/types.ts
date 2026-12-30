import type { UploadProcessing } from './uploads'

export const REACTION_TYPES = ['LIKE', 'LOVE', 'HAHA', 'WOW', 'SAD', 'CARE'] as const
export type ReactionType = (typeof REACTION_TYPES)[number]

// One reactor's identity plus which reaction they left — the full list a
// post's reactions can be broken down into, as opposed to Post.recentReactors
// (top 3, no type) below.
export interface PostReactor {
  id: string
  name: string
  avatarUrl?: string | null
  type: ReactionType
}

export interface PostPerson {
  id: string
  provider: string
  label: string
  userId: string | null
  userName: string | null
  userAvatarUrl: string | null
}

// An open string discriminator — 'UPDATE'/'MILESTONE'/'POLL'/'EVENT'/… are the
// types the server ships today, but the `(string & {})` branch keeps this
// widen-able (custom types added server-side) without TS narrowing string
// literals away.
export type PostType = 'UPDATE' | 'MILESTONE' | 'POLL' | 'TRIP' | 'ALBUM' | 'GIFT_LIST' | 'EVENT' | (string & {})

export interface PollOptionResult {
  id: string
  text: string
  voteCount: number
  voters: { id: string; name: string; avatarUrl?: string | null }[]
}

export interface PostPoll {
  options: PollOptionResult[]
  totalVotes: number
  myVoteOptionId: string | null
  closesAt: string | null
  closed: boolean
}

// The shape a client sends as `typeData` when creating a POLL post.
export interface PollCreateData {
  options: { text: string }[]
  closesAt?: string
}

export const RSVP_RESPONSES = ['yes', 'maybe', 'no'] as const
export type RsvpResponse = (typeof RSVP_RESPONSES)[number]

// The shape a client sends as `typeData` when creating an EVENT post. The
// event's title goes in the post's `content`, not here. Datetimes are ISO 8601
// with an offset (the server stores them in UTC); the RSVP deadline, when set,
// must not be after the start.
export interface EventCreateData {
  startsAt: string
  endsAt?: string
  location?: string
  rsvpDeadline?: string
}

// The aggregated, per-viewer event view. RSVPs close at the deadline, or when
// the event starts if there is none (`closed`). `responses` lists who answered
// what, oldest answer first; on a cross-posted event it only includes people
// this viewer is allowed to see, so counts can differ between families.
export interface PostEvent {
  startsAt: string
  endsAt: string | null
  location: string | null
  rsvpDeadline: string | null
  closed: boolean
  myRsvp: RsvpResponse | null
  counts: Record<RsvpResponse, number>
  responses: Record<RsvpResponse, { id: string; name: string; avatarUrl: string | null }[]>
}

// The shape a client sends as `typeData` when creating a TRIP post. Dates are
// plain 'YYYY-MM-DD' strings (no time component) — see `dayNumber`/
// `durationDays` on TripEnrichment for the derived-day-count view of them.
export interface TripTypeData {
  title: string
  destination?: string
  startDate: string
  endDate?: string
  coverPhotoUrl?: string
  // Co-travelers: group members (max 20) who may also check in on this trip.
  // The author is implicitly a traveler and must NOT be included here. When
  // the trip is cross-posted, every id must be a member of EVERY target
  // group (server rejects with errors.tripTravelerNotMember otherwise).
  travelerUserIds?: string[]
}

// A co-traveler on a trip, as enriched into TripEnrichment.travelers.
export interface TripTraveler {
  id: string
  name: string
  avatarUrl: string | null
}

// The most recent check-in on an active trip, surfaced on the feed card
// ("Last stop: Bologna · 14:20") without fetching the whole comment list.
export interface TripLatestCheckin {
  commentId: string
  place: string
  createdAt: string
}

// Present only when type === 'TRIP' — the read-time-enriched, per-post view
// computed from the trip's typeData plus its check-in comments (see
// Comment.metadata below for how a check-in is represented as a comment).
export interface TripEnrichment {
  title: string
  destination: string | null
  startDate: string
  endDate: string | null
  coverPhotoUrl: string | null
  closed: boolean
  closedAt: string | null
  // Set only while the trip is active (1-based, derived from startDate).
  dayNumber: number | null
  // Set only once the trip is closed.
  durationDays: number | null
  stopCount: number
  photoCount: number
  latestCheckin: TripLatestCheckin | null
  // Up to 3 photo URLs, newest first — the closed-trip feed card's collage.
  collagePhotoUrls: string[]
  // Co-travelers the author designated (author excluded) — they may check in
  // too; check-in permission is author OR listed here. See setTripTravelers.
  travelers: TripTraveler[]
}

// A trip check-in is a Comment whose `metadata.kind` is 'trip_checkin' (see
// Comment.metadata below) — this is the shape of that metadata, not a
// standalone entity with its own fetch/create endpoints.
export interface TripCheckinMetadata {
  kind: 'trip_checkin'
  place: string
  photoUrls: string[]
  // Stable id shared across the sibling copies a cross-posted trip's
  // check-in fans out to (one Comment per target group) — lets clients
  // correlate the same check-in across groups.
  checkinId: string
}

// The shape a client sends as `typeData` when creating an ALBUM post — a
// collaborative photo album any group member can add photos to. The album's
// identity is its title (plus an optional cover); the human-readable `content`
// stays an optional free-text description, same as a TRIP.
export interface AlbumTypeData {
  title: string
  coverPhotoUrl?: string
}

// One contributor on an album, as enriched into AlbumEnrichment.contributors.
export interface AlbumContributor {
  id: string
  name: string
  avatarUrl: string | null
}

// The most recent contribution on an album, surfaced on the feed card without
// fetching the whole comment list.
export interface AlbumLatestContribution {
  commentId: string
  contributorName: string
  createdAt: string
}

// Present only when type === 'ALBUM' — the read-time-enriched, per-post view
// computed from the album's typeData plus its photo-contribution comments (see
// AlbumPhotoMetadata below for how a contribution is represented as a
// comment). The full photo set lives on those comments' metadata.photoUrls
// (fetch the post's comments); this carries just the feed-card summary.
export interface AlbumEnrichment {
  title: string
  coverPhotoUrl: string | null
  closed: boolean
  closedAt: string | null
  photoCount: number
  contributorCount: number
  // Up to 8 contributors, newest first — for the feed card's avatar stack.
  contributors: AlbumContributor[]
  // Up to 6 photo URLs, newest first — the feed card's collage.
  collagePhotoUrls: string[]
  latestContribution: AlbumLatestContribution | null
}

// An album photo contribution is a Comment whose `metadata.kind` is
// 'album_photo' (see Comment.metadata below) — this is the shape of that
// metadata. The optional caption rides on Comment.content (like a TRIP
// check-in's text), not here.
export interface AlbumPhotoMetadata {
  kind: 'album_photo'
  photoUrls: string[]
  // Stable id shared across the sibling copies a cross-posted album's
  // contribution fans out to (one Comment per target group) — lets clients
  // correlate the same contribution across groups.
  contributionId: string
}

// The shape a client sends as `typeData` when creating a GIFT_LIST post (issue
// #307). participantUserIds are the OTHER participants — the creator is always
// one. All of them must be members of the (single) target group.
export interface GiftListTypeData {
  title: string
  occasionDate?: string | null
  participantUserIds?: string[]
  drawEnabled?: boolean
  budget?: string | null
  exclusions?: Array<[string, string]>
}

export interface GiftListParticipant {
  id: string
  name: string
  avatarUrl: string | null
  itemCount: number
}

// A wishlist on a gift list for someone without an account (a young child,
// say), kept up by one participant (`managedById`). Never part of the draw.
export interface GiftListGuest {
  id: string
  name: string
  managedById: string
  itemCount: number
}

// Present only when type === 'GIFT_LIST' — participants, wishlist counts and
// the viewer's OWN Secret Santa recipient. The server never sends anyone
// else's pairing.
export interface GiftListEnrichment {
  title: string
  occasionDate: string | null
  drawEnabled: boolean
  budget: string | null
  drawn: boolean
  drawnAt: string | null
  managerId: string
  isManager: boolean
  participants: GiftListParticipant[]
  // Missing on servers without the giftListGuests feature.
  guests?: GiftListGuest[]
  itemCount: number
  // Only for the starter; null for everyone else.
  exclusions: Array<[string, string]> | null
  myRecipient: { id: string; name: string; avatarUrl: string | null } | null
}

export interface GiftListItem {
  id: string
  postId: string
  ownerId: string
  title: string
  note: string | null
  url: string | null
  photoUrl: string | null
  position: number
  // Set when the wish is on a guest's wishlist; ownerId is then the guest's
  // manager. Missing (= own wishlist) on older servers.
  guestId?: string | null
  createdAt: string
  updatedAt: string
}

export interface User {
  id: string
  email: string
  name: string
  avatarUrl?: string | null
  isAdmin: boolean
  // False for SSO-only accounts (no local password to change).
  hasPassword: boolean
  emailOnNewPost: boolean
  emailOnNewComment: boolean
  emailOnNewLike: boolean
  pushOnNewPost: boolean
  pushOnNewComment: boolean
  pushOnNewLike: boolean
  // Family-chat push preference. Missing = older server.
  pushOnChitchat?: boolean
  // Opt-in push for other members' new stories. Missing = older server.
  pushOnStory?: boolean
  // Push for gift lists (added, draw, recipient's new wishes). Missing = older server.
  pushOnGiftList?: boolean
  // The member's chosen theme id (issue #542); null = the server default.
  // Missing = older server. Draw with resolveUiTheme() (./themes), never as-is.
  uiTheme?: string | null
  // The member's ntfy topic (feature `ntfyNotifications`); null = not
  // subscribed. Missing = older server.
  ntfyTopic?: string | null
  // The language the member's notifications are written in (feature
  // `notificationLanguage`); null = the server's default. Missing = older
  // server.
  language?: string | null
}

export interface Group {
  id: string
  name: string
  description?: string | null
  createdAt: string
  joinedAt?: string
  // Effective list of post type ids members may create in this group,
  // already resolved by the server (never an "empty means all" sentinel).
  // Missing = older server that predates the setting → all types allowed.
  allowedPostTypes?: string[]
  // Whether chat is enabled for this group.
  chitchatEnabled: boolean
  // Whether members may post stories here. Missing = an older server with
  // no stories at all — clients treat that as off.
  storiesEnabled?: boolean
  // Your role in this group; 'ADMIN' = family admin. Missing = older server
  // without the `familyAdmins` feature.
  myRole?: GroupMemberRole
}

export type GroupMemberRole = 'MEMBER' | 'ADMIN'

/**
 * Set on a post or comment created with an API token (an integration or AI
 * assistant) rather than by the signed-in member. `name` is the token's public
 * name, or null when it has none: show a generic label then.
 */
export interface IntegrationLabel {
  name: string | null
}

export interface Post {
  id: string
  authorId: string
  author: {
    id: string
    name: string
    avatarUrl?: string | null
  }
  groupId: string
  group?: {
    id: string
    name: string
  } | null
  content?: string | null
  type: PostType
  // Handler-owned config for custom post types (e.g. poll options); null/absent
  // for UPDATE/MILESTONE. Raw stored form — see `poll` below for the enriched
  // per-viewer view of it.
  typeData?: unknown
  // Present only when type === 'POLL' (or another future poll-like type the
  // server enriches this way); the aggregated, per-viewer poll view.
  poll?: PostPoll
  // Present only when type === 'TRIP' — see TripEnrichment.
  trip?: TripEnrichment
  // Present only when type === 'EVENT' — see PostEvent.
  event?: PostEvent
  // Present only when type === 'ALBUM' — see AlbumEnrichment.
  album?: AlbumEnrichment
  // Present only when type === 'GIFT_LIST' — see GiftListEnrichment.
  giftList?: GiftListEnrichment
  // The Circle this post was shared with, or null/absent for a whole-family
  // post. Only ever present on a post you're allowed to see, so it's safe to
  // render as the "shared in <Circle>" badge.
  circleId?: string | null
  circle?: { id: string; name: string } | null
  milestoneTag?: string | null
  uploadedAssetUrls: string[]
  createdAt: string
  // Keyed by upload UUID. Optional for compatibility with older servers.
  uploadProcessing?: Record<string, UploadProcessing>
  editedAt?: string | null
  // Null/absent when the member wrote it themselves (or on an older server).
  via?: IntegrationLabel | null
  latitude?: number | null
  longitude?: number | null
  locationName?: string | null
  commentCount: number
  likeCount: number
  likedByMe: boolean
  myReaction: ReactionType | null
  reactions: Partial<Record<ReactionType, number>>
  // The three most recent reactors (newest first) so clients can show who
  // reacted, not just a count. Optional: older servers don't send it.
  recentReactors?: { id: string; name: string; avatarUrl?: string | null }[]
  favoritedByMe: boolean
  people?: PostPerson[]
  // Only present when the viewer is the post's author and the post was
  // cross-posted to several groups: every group it was shared with (including
  // this one). Other members never learn a post was cross-posted.
  sharedWithGroups?: { id: string; name: string }[]
  // Search results only (GET /posts/search, feature `searchAllFamilies`): set
  // when the post was found through a comment on it rather than its own text.
  searchMatch?: { commentId: string; excerpt: string; author: { id: string; name: string } }
}

export interface Comment {
  id: string
  postId: string
  authorId: string
  author: {
    id: string
    name: string
    avatarUrl?: string | null
  }
  content: string
  createdAt: string
  editedAt?: string | null
  // See Post.via.
  via?: IntegrationLabel | null
  parentId?: string | null
  // Set when the comment is pinned to one photo/video in the post rather
  // than the post as a whole — matches an entry in Post.uploadedAssetUrls.
  assetUrl?: string | null
  // Photos/videos the commenter uploaded as part of this comment itself —
  // distinct from assetUrl above, which instead points at an existing asset
  // on the post. attachmentUrl is the legacy single-attachment field, kept in
  // sync with attachmentUrls[0] by the server; read them via
  // commentAttachments() rather than either field directly, so a response
  // from an older server (no attachmentUrls) still resolves.
  attachmentUrl?: string | null
  attachmentUrls?: string[] | null
  // Set when this comment was authored by a post-type handler rather than the
  // plain comment route — a TRIP check-in (kind 'trip_checkin') or an ALBUM
  // photo contribution (kind 'album_photo') — null/absent for every ordinary
  // comment. Clients split a post's comment list on this field to build the
  // trip timeline / album photo grid vs. the ordinary-comments section.
  metadata?: TripCheckinMetadata | AlbumPhotoMetadata | null
  likeCount: number
  likedByMe: boolean
  myReaction: ReactionType | null
  reactions: Partial<Record<ReactionType, number>>
}

export interface Notification {
  id: string
  type: string
  relatedPostId?: string | null
  // Set instead of relatedPostId for new_story/story_reply/story_reaction.
  // Null again once the story has expired and been deleted.
  relatedStoryId?: string | null
  // Set for a direct-message notification; null or absent for other types.
  relatedChatConversationId?: string | null
  message: string
  readAt?: string | null
  createdAt: string
  post?: {
    id: string
    groupId: string
  } | null
  story?: {
    id: string
    groupId: string
  } | null
}

// A smaller, reusable audience inside one Group ("Grandparents", "Cousins").
// A Circle narrows group membership, it never widens it: every circle member
// is already a member of the group. Only circles you belong to are ever
// returned to you.
export interface Circle {
  id: string
  groupId: string
  name: string
  description?: string | null
  avatarUrl?: string | null
  memberCount: number
  createdAt: string
}

export interface CircleMember {
  id: string
  name: string
  avatarUrl?: string | null
  joinedAt: string
}
