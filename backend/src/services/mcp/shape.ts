import { parseMediaAssetPath } from '../../types.js'

// What an assistant gets to see of a post, comment or notification. Every
// field is picked by hand: a new field on the REST response stays out until
// someone adds it here. Left out on purpose: email addresses, avatars and GPS
// coordinates.

// The post types MCP exposes. An allow-list, so a new type stays hidden until
// it is added here. GIFT_LIST must never be: a wishlist read out or summarized
// by an assistant spoils the surprise (tests/mcp.test.ts pins both).
export const MCP_POST_TYPES = ['UPDATE', 'MILESTONE', 'POLL', 'TRIP', 'ALBUM', 'EVENT'] as const

export function isMcpPostType(type: unknown): boolean {
  return (MCP_POST_TYPES as readonly unknown[]).includes(type)
}

interface Person {
  id: string
  name: string
}

export interface RestPost {
  id: string
  type: string
  author: Person
  group: Person
  circle: { id: string; name: string } | null
  circleId: string | null
  // Only on the author's own cross-posts.
  sharedWithGroups?: Person[]
  content: string | null
  milestoneTag: string | null
  locationName: string | null
  uploadedAssetUrls: string[]
  createdAt: string
  editedAt?: string | null
  via: { name: string | null } | null
  commentCount: number
  reactions: Record<string, number>
  myReaction: string | null
  favoritedByMe: boolean
  people?: { label: string }[]
  poll?: {
    options: { id: string; text: string; voteCount: number; voters: Person[] }[]
    totalVotes: number
    myVoteOptionId: string | null
    closesAt: string | null
    closed: boolean
  }
  trip?: {
    title: string
    destination: string | null
    startDate: string
    endDate: string | null
    coverPhotoUrl: string | null
    travelers: Person[]
    closed: boolean
    dayNumber: number | null
    durationDays: number | null
    stopCount: number
    photoCount: number
    latestCheckin: { place: string; createdAt: string } | null
  }
  album?: {
    title: string
    coverPhotoUrl: string | null
    closed: boolean
    photoCount: number
    contributors: Person[]
  }
  event?: {
    startsAt: string
    endsAt: string | null
    location: string | null
    rsvpDeadline: string | null
    closed: boolean
    myRsvp: string | null
    counts: Record<string, number>
    responses: Record<string, Person[]>
  }
}

export interface RestComment {
  id: string
  parentId: string | null
  author: Person
  content: string | null
  // The one photo of the post this comment is about, if any.
  assetUrl: string | null
  attachmentUrls: string[]
  metadata: { kind?: string; place?: string; photoUrls?: string[] } | null
  createdAt: string
  via: { name: string | null } | null
  reactions: Record<string, number>
  myReaction: string | null
}

const VIDEO_PATH = /\.(mp4|mov|m4v|webm)$/i

export const isVideoPath = (path: string) => VIDEO_PATH.test(path)

const media = (paths: string[]) => paths.map((url) => ({ url, kind: isVideoPath(url) ? 'video' : 'photo' }))
const person = ({ id, name }: Person) => ({ id, name })

// Where to fetch a photo from: a linked album's `original` may be any format
// or size, its preview is always a reasonable JPEG.
export function viewablePath(path: string): string {
  return parseMediaAssetPath(path) ? path.replace(/[^/]+$/, 'preview.jpg') : path
}

// Every media path that belongs to the post itself, and to a comment on it.
export const postMediaPaths = (post: RestPost): string[] => [
  ...new Set(
    [...post.uploadedAssetUrls, post.trip?.coverPhotoUrl, post.album?.coverPhotoUrl].filter(
      (url): url is string => !!url
    )
  ),
]
export const commentMediaPaths = (comment: RestComment): string[] => [
  ...new Set([...comment.attachmentUrls, ...(comment.metadata?.photoUrls ?? [])]),
]

// Who can see it. A circle post says so in words, because the assistant is
// what decides whether to repeat it somewhere else.
export function audience(group: Person, circleId: string | null, circle: { name: string } | null) {
  if (!circleId) return { family: person(group), circleOnly: false }
  return {
    family: person(group),
    circleOnly: true,
    circle: circle?.name ?? null,
    note: 'Only shared with this circle. Do not repeat it to the rest of the family.',
  }
}

// A whole page of long posts can be more than an assistant accepts in one
// answer, so lists shorten them; get_post has the full text.
const LIST_TEXT_LENGTH = 1500

export function shapePostForMcp(post: RestPost, publicUrl: string, { full = false } = {}) {
  const { poll, trip, album, event } = post
  const shorten = !full && (post.content?.length ?? 0) > LIST_TEXT_LENGTH
  return {
    id: post.id,
    type: post.type,
    author: person(post.author),
    audience: audience(post.group, post.circleId, post.circle),
    ...(post.sharedWithGroups && { sharedWithFamilies: post.sharedWithGroups.map(person) }),
    createdAt: post.createdAt,
    editedAt: post.editedAt ?? null,
    postedByIntegration: post.via,
    text: shorten ? `${post.content!.slice(0, LIST_TEXT_LENGTH)}…` : post.content,
    ...(shorten && { textTruncated: true }),
    milestone: post.milestoneTag,
    location: post.locationName,
    media: media(postMediaPaths(post)),
    peopleInPhotos: (post.people ?? []).map((p) => p.label),
    reactions: post.reactions,
    myReaction: post.myReaction,
    favorite: post.favoritedByMe,
    commentCount: post.commentCount,
    ...(poll && {
      poll: {
        closed: poll.closed,
        closesAt: poll.closesAt,
        totalVotes: poll.totalVotes,
        myVoteOptionId: poll.myVoteOptionId,
        options: poll.options.map((o) => ({
          id: o.id,
          text: o.text,
          voteCount: o.voteCount,
          voters: o.voters.map((v) => v.name),
        })),
      },
    }),
    ...(trip && {
      trip: {
        title: trip.title,
        destination: trip.destination,
        startDate: trip.startDate,
        endDate: trip.endDate,
        // REST lists the companions only; the author travels along.
        travelers: [post.author.name, ...trip.travelers.map((p) => p.name)],
        closed: trip.closed,
        dayNumber: trip.dayNumber,
        durationDays: trip.durationDays,
        stopCount: trip.stopCount,
        photoCount: trip.photoCount,
        latestCheckin: trip.latestCheckin && {
          place: trip.latestCheckin.place,
          createdAt: trip.latestCheckin.createdAt,
        },
      },
    }),
    ...(album && {
      album: {
        title: album.title,
        closed: album.closed,
        photoCount: album.photoCount,
        contributors: album.contributors.map((p) => p.name),
      },
    }),
    ...(event && {
      event: {
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        location: event.location,
        rsvpDeadline: event.rsvpDeadline,
        closed: event.closed,
        myRsvp: event.myRsvp,
        counts: event.counts,
        responses: Object.fromEntries(
          Object.entries(event.responses).map(([answer, people]) => [answer, people.map((p) => p.name)])
        ),
      },
    }),
    ...(publicUrl && { link: `${publicUrl.replace(/\/+$/, '')}/posts/${post.id}` }),
  }
}

export function shapeComment(comment: RestComment) {
  return {
    id: comment.id,
    author: person(comment.author),
    createdAt: comment.createdAt,
    postedByIntegration: comment.via,
    ...(comment.metadata?.kind === 'trip_checkin' && { tripCheckin: comment.metadata.place ?? null }),
    ...(comment.metadata?.kind === 'album_photo' && { albumPhotos: true }),
    text: comment.content,
    ...(comment.assetUrl && { aboutPhoto: comment.assetUrl }),
    media: media(commentMediaPaths(comment)),
    reactions: comment.reactions,
    myReaction: comment.myReaction,
  }
}

// Threads newest first (the page's own order), each with its replies oldest
// first.
export function shapeThreads(comments: RestComment[]) {
  const ids = new Set(comments.map((c) => c.id))
  const isReply = (c: RestComment) => c.parentId !== null && ids.has(c.parentId)
  return comments
    .filter((c) => !isReply(c))
    .map((root) => ({
      ...shapeComment(root),
      replies: comments
        .filter((c) => c.parentId === root.id)
        .reverse()
        .map(shapeComment),
    }))
}
