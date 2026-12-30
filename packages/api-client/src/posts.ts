import { api } from './client'
import {
  AlbumTypeData,
  EventCreateData,
  GiftListTypeData,
  Post,
  PollCreateData,
  PostReactor,
  PostType,
  ReactionType,
  RsvpResponse,
  TripTypeData,
} from './types'

export interface FetchPostsParams {
  // Subset of the user's groups to show; omit (or pass empty) for all of them.
  groupIds?: string[]
  cursor?: string
  // Narrows the same list to one post type — what the Photos tab's albums
  // section asks for ('ALBUM'). Omit for the ordinary mixed feed. A server
  // that predates the filter ignores it and returns every type, so callers
  // that must not show other types should still filter defensively.
  type?: PostType
  // Narrows to specific Circles — what the feed's circle filter chips send.
  // Selecting circles shows ONLY those circles' posts, excluding whole-family
  // ones, so the chip is a real filter rather than a no-op. Requesting a
  // circle you're not in is a 403, never a silently empty page.
  circleIds?: string[]
}

export interface PostsPage {
  items: Post[]
  nextCursor: string | null
}

export async function fetchPosts(params: FetchPostsParams = {}): Promise<PostsPage> {
  const response = await api.get<PostsPage>('/posts', {
    params: {
      groupIds: params.groupIds && params.groupIds.length > 0 ? params.groupIds.join(',') : undefined,
      circleIds: params.circleIds && params.circleIds.length > 0 ? params.circleIds.join(',') : undefined,
      cursor: params.cursor,
      type: params.type,
    },
  })
  return response.data
}

// The albums shown in the Photos tab: every ALBUM post in the given groups,
// newest first. Kept here (rather than each client hand-rolling the
// `type: 'ALBUM'` call) so web and mobile share the older-server fallback —
// see FetchPostsParams.type.
export async function fetchAlbumPosts(params: { groupIds?: string[]; cursor?: string } = {}): Promise<PostsPage> {
  const page = await fetchPosts({ ...params, type: 'ALBUM' })
  return { ...page, items: page.items.filter((post) => post.type === 'ALBUM') }
}

export async function fetchPost(postId: string): Promise<Post> {
  const response = await api.get<Post>(`/posts/${postId}`)
  return response.data
}

export async function fetchOnThisDay(groupId: string): Promise<Post[]> {
  const response = await api.get<{ items: Post[] }>('/posts/on-this-day', { params: { groupId } })
  return response.data.items
}

export interface SearchPostsParams {
  // One family. Leave both this and `groupIds` out to search every family the
  // member belongs to — only on a server advertising `searchAllFamilies`
  // (an older one answers 400 without `groupId`).
  groupId?: string
  // Several families, sent comma-separated; same feature as above.
  groupIds?: string[]
  q: string
  cursor?: string
}

export async function searchPosts(params: SearchPostsParams): Promise<PostsPage> {
  const { groupIds, ...rest } = params
  const response = await api.get<PostsPage>('/posts/search', {
    params: { ...rest, ...(groupIds?.length ? { groupIds: groupIds.join(',') } : {}) },
  })
  return response.data
}

export async function fetchFavorites(cursor?: string): Promise<PostsPage> {
  const response = await api.get<PostsPage>('/favorites', { params: { cursor } })
  return response.data
}

export interface CreatePostBody {
  groupId: string
  // Cross-post targets: when set (2+ groups), the server creates one post per
  // group that behaves as a single post for the author (shared edit/delete),
  // while comments and reactions stay scoped to each group. groupId is still
  // required for older servers that don't know groupIds.
  groupIds?: string[]
  content?: string
  type: PostType
  // Handler-owned config for custom post types, e.g. poll options
  // ({ options: [{ text }], closesAt? }), a trip's title/destination/dates, or
  // an album's { title, coverPhotoUrl? }; absent/undefined for
  // UPDATE/MILESTONE. TRIP posts cross-post like every other type (groupIds
  // 1–20), with each travelerUserId required to be a member of every target
  // group.
  typeData?:
    PollCreateData | EventCreateData | TripTypeData | AlbumTypeData | GiftListTypeData | Record<string, unknown>
  milestoneTag?: string
  uploadedAssetUrls: string[]
  // Narrows the audience from the whole group to one Circle within it.
  // Mutually exclusive with cross-posting (a Circle belongs to exactly one
  // group, so the server rejects circleId alongside a multi-group groupIds).
  // Omit for "Everyone", which is what every pre-Circles client sends.
  circleId?: string | null
  // A random key (8-100 chars of A-Z a-z 0-9 _ -) so a retried create
  // returns the post it already made instead of a duplicate (server feature
  // `postIdempotency`). Older servers ignore it.
  idempotencyKey?: string
  latitude?: number
  longitude?: number
  locationName?: string
}

export async function createPost(data: CreatePostBody): Promise<Post> {
  const response = await api.post<Post>('/posts', data)
  return response.data
}

export interface UpdatePostBody {
  content?: string
  milestoneTag?: string
  // The post's complete photo/video list after the edit — send it to add or
  // remove photos (it replaces the stored list wholesale), omit it to leave
  // them untouched. Paths are the same shape createPost takes: /uploads/
  // paths from POST /api/uploads, or media-proxy paths from a linked album.
  uploadedAssetUrls?: string[]
  latitude?: number | null
  longitude?: number | null
  locationName?: string | null
}

export async function updatePost(postId: string, data: UpdatePostBody): Promise<Post> {
  const response = await api.patch<Post>(`/posts/${postId}`, data)
  return response.data
}

export async function deletePost(postId: string): Promise<void> {
  await api.delete(`/posts/${postId}`)
}

// What the reaction endpoints actually return — not the full Post/Comment.
// Callers keep list caches fresh via optimistic patches + invalidation
// (see patchPostInCaches) rather than merging this result in.
export interface ReactionResult {
  myReaction: ReactionType | null
  counts: Partial<Record<ReactionType, number>>
}

export async function reactToPost(postId: string, type: ReactionType): Promise<ReactionResult> {
  const response = await api.post<ReactionResult>(`/posts/${postId}/like`, { type })
  return response.data
}

// Every reactor and which emoji they left, newest first — used by the "who
// reacted with what" view, as opposed to Post.recentReactors (top 3, no type).
export async function fetchPostReactions(postId: string): Promise<PostReactor[]> {
  const response = await api.get<{ items: PostReactor[] }>(`/posts/${postId}/reactions`)
  return response.data.items
}

export async function toggleFavoritePost(postId: string): Promise<{ favorited: boolean }> {
  const response = await api.post<{ favorited: boolean }>(`/posts/${postId}/favorite`)
  return response.data
}

// Generic per-post-type interaction endpoint (e.g. poll voting). Returns the
// full shaped + enriched post so callers can refresh their cache in one round
// trip — see votePoll() below for the poll-specific convenience wrapper.
export async function interactWithPost(postId: string, key: string, value?: unknown): Promise<Post> {
  const response = await api.post<Post>(`/posts/${postId}/interactions`, { key, value })
  return response.data
}

// Voting the same option again unvotes; voting a different option switches —
// mirrors reaction semantics. See PostTypeHandler.interact on the backend.
export async function votePoll(postId: string, optionId: string): Promise<Post> {
  return interactWithPost(postId, 'vote', { optionId })
}

// Answering the same again clears the RSVP, a different answer switches it —
// same toggle semantics as votePoll. Server errors: errors.eventClosed once the
// deadline (or, without one, the start) has passed.
export async function rsvpEvent(postId: string, response: RsvpResponse): Promise<Post> {
  return interactWithPost(postId, 'rsvp', response)
}

export interface CheckInTripBody {
  place: string
  text?: string
  // Already-uploaded paths (POST /api/uploads first, same flow as post
  // photos) — not raw files, this endpoint doesn't accept multipart data.
  photoUrls?: string[]
}

// Adds a check-in to an active trip. Allowed for the post author or any
// designated co-traveler (see setTripTravelers below); the server rejects
// anyone else (errors.tripNotTraveler) and closed trips (errors.tripClosed).
// Returns the full shaped + enriched post, same contract as votePoll — the
// check-in itself is persisted as a Comment with
// `metadata: { kind: 'trip_checkin', ... }` (see fetchComments), so callers
// should also refresh the post's comments after this resolves.
export async function checkInTrip(postId: string, data: CheckInTripBody): Promise<Post> {
  return interactWithPost(postId, 'checkin', data)
}

// Closes a trip (author only, irreversible): flips `trip.closed`, and the
// timeline reverses to oldest-first client-side. Returns the full shaped +
// enriched post.
export async function closeTrip(postId: string): Promise<Post> {
  return interactWithPost(postId, 'close')
}

// Replaces the trip's co-traveler list (author only, active trips only) —
// userIds are group members, max 20, and must NOT include the author (who is
// implicitly a traveler). Server errors: errors.tripNotAuthor,
// errors.tripTravelerNotMember, errors.tripClosed. Returns the full shaped +
// enriched post (its trip.travelers reflecting the new list).
export async function setTripTravelers(postId: string, userIds: string[]): Promise<Post> {
  return interactWithPost(postId, 'setTravelers', { userIds })
}

export interface AddAlbumPhotosBody {
  // Already-uploaded paths (POST /api/uploads first, same flow as post photos)
  // — not raw files, this endpoint doesn't accept multipart data. 1–10 per
  // contribution.
  photoUrls: string[]
  caption?: string
}

// Adds photos to an ALBUM post. Allowed for ANY member of the post's group
// (not just the author — the whole point of the type); the server rejects a
// non-member (403) and a closed album (errors.albumClosed). Returns the full
// shaped + enriched post, same contract as votePoll/checkInTrip — the
// contribution itself is persisted as a Comment with
// `metadata: { kind: 'album_photo', ... }` (see fetchComments), so callers
// should also refresh the post's comments after this resolves.
export async function addAlbumPhotos(postId: string, data: AddAlbumPhotosBody): Promise<Post> {
  return interactWithPost(postId, 'addPhotos', data)
}

// Closes an album (author only, irreversible): flips `album.closed` so no more
// photos can be added. Server errors: errors.albumNotAuthor,
// errors.albumClosed. Returns the full shaped + enriched post.
export async function closeAlbum(postId: string): Promise<Post> {
  return interactWithPost(postId, 'close')
}
