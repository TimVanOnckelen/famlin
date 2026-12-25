import type { z } from 'zod'
import type { Prisma } from '@prisma/client'
import type { IntegrationLabel } from '../integrationLabel.js'

// Thrown for expected, user-facing post-type validation/interaction failures
// so routes can map them to a translated message instead of leaking
// internals via err.message (same pattern as MediaProviderError in
// services/media/types.ts). `code` is an i18n error key suffix — e.g.
// 'pollClosed' -> t('errors.pollClosed') — and always maps to HTTP 400.
export class PostTypeError extends Error {
  constructor(
    public code: string,
    message?: string
  ) {
    super(message ?? code)
    this.name = 'PostTypeError'
  }
}

// One post type's behavior — UPDATE, MILESTONE, POLL, TRIP, ALBUM, GIFT_LIST,
// EVENT, ... One file per type in this directory, registered in ./registry.ts
// (mirrors services/media/'s MediaProvider contract/registry pattern).
//
// Contract notes:
// - `content` stays the universal human-readable field for every type (a
//   poll's question, for instance) — a type's own config lives in typeData
//   instead, so search/notifications/old clients never need to know about it.
// - typeDataSchema validates only the CLIENT-SENT shape at create time; a
//   type with no schema must never receive typeData (see routes/posts.ts).
// - transformCreate/validateCreate only ever run once, at creation — type
//   and typeData are immutable afterward (updatePostBodySchema doesn't
//   accept either).
export interface PostTypeHandler {
  /** Stable persisted id — 'UPDATE' | 'MILESTONE' | 'POLL' | ... Never rename once deployed. */
  id: string
  /** Zod schema for the CLIENT-SENT typeData at create time. Absent = typeData must be null/undefined. */
  typeDataSchema?: z.ZodTypeAny
  /**
   * Semantic validation beyond zod (e.g. poll requires non-empty content).
   * Throw PostTypeError. `targetGroupIds` are the groups this create call is
   * fanning out to (one for a normal post, 2+ for a cross-post) — lets a
   * handler that can't support cross-posting (trip.ts) reject it, or one
   * whose typeData references other users (trip.ts's travelerUserIds)
   * validate them against the target group's membership. `authorId` is the
   * creating user.
   */
  validateCreate?(args: {
    content: string | null | undefined
    typeData: unknown
    authorId: string
    targetGroupIds: string[]
  }): void | Promise<void>
  /**
   * Transform client typeData into the persisted form (e.g. assign option
   * ids). Returns what gets stored. `ctx.authorId` is the creating user —
   * trip.ts strips the author from travelerUserIds (the author is implicitly
   * a traveler); handlers that don't need it just ignore the second arg.
   */
  transformCreate?(typeData: unknown, ctx: { authorId: string }): unknown
  /**
   * Handle POST /api/posts/:postId/interactions for a post of this type.
   * Throw PostTypeError for bad key/value/state. `post` carries authorId/
   * groupId/groupName too (not just id/typeData) — poll's vote doesn't need
   * them, but a handler whose interaction is author-gated (trip.ts's
   * checkin/close) or that emits a domain event scoped to the post's group
   * (trip.ts's checkin -> comment.created) does.
   */
  interact?(args: {
    // crossPostId lets a handler fan an interaction's effects out to the
    // post's cross-post siblings (trip.ts's checkin/close/setTravelers) —
    // it is internal plumbing and must NEVER be serialized into a response
    // (same privacy rule as shapePost's destructuring, see services/posts.ts).
    // circleId is the post's audience (null = whole group). A handler that
    // creates media as part of an interaction (trip check-in photos, album
    // contributions) MUST bind those uploads to it — see bindAssetsToScope
    // in services/uploads.ts — or the photo stays readable family-wide while
    // the post carrying it is circle-private.
    post: {
      id: string
      typeData: unknown
      authorId: string
      groupId: string
      groupName: string
      crossPostId: string | null
      circleId: string | null
    }
    userId: string
    // Set when an API token made the request. A handler that creates comments
    // stores it on them with integrationColumns().
    via: IntegrationLabel | null
    key: string
    value: unknown
  }): Promise<void>
  /**
   * Every /uploads/ path this type's persisted typeData references (a trip's
   * or album's coverPhotoUrl today). routes/posts.ts calls it so those assets
   * get bound to the post's audience alongside uploadedAssetUrls — without
   * it, a Circle post's cover photo would stay readable family-wide while
   * the post itself was private. A handler whose typeData holds no media
   * (UPDATE, MILESTONE, POLL) simply omits this.
   *
   * Assets a handler attaches LATER, through its own interact() (a trip
   * check-in's photoUrls, an album contribution's), are bound by that
   * handler at the point it writes them — this hook only covers create-time
   * typeData.
   */
  collectAssets?(typeData: unknown): string[]
  /**
   * A type whose audience is its own hidden, system-managed Circle (GIFT_LIST
   * today, see services/giftLists.ts) creates that circle here, inside the
   * same transaction as the post, and returns its id — routes/posts.ts then
   * stores the post with that circleId. Such a type can't be combined with a
   * client-sent circleId or cross-posting. `typeData` is the validated
   * CLIENT-SENT typeData (before transformCreate).
   */
  createAudience?(args: {
    tx: Prisma.TransactionClient
    groupId: string
    authorId: string
    typeData: unknown
  }): Promise<string>
  /** Batch-attach computed fields to already-shaped posts of this type (mutate in place). ONE query per page, no N+1. */
  enrichPosts?(
    posts: Array<Record<string, unknown> & { id: string; typeData?: unknown }>,
    viewerId: string
  ): Promise<void>
}
