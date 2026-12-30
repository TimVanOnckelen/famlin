import { Prisma } from '@prisma/client'
import { prisma } from '../db.js'
import { visiblePostsWhereFor } from './circles.js'
import { dedupeByCrossPostId, dropLeadingCrossPostSiblings, postInclude } from './posts.js'

// Post search (GET /api/posts/search).
//
// A post matches when the query appears in its own text (`content`,
// `milestoneTag`), in a title-like field of its type data (a trip's title or
// destination, an album's or gift list's title, an event's location), or in a
// comment on it (trip check-ins and their place included).
//
// Those three are run as SEPARATE queries and merged, rather than one query
// with a big OR: each one on its own can be answered from an index (the
// pg_trgm GIN indexes on Post.content / Comment.content from the
// `search_trgm_indexes` migration, the type index for the title-bearing
// types), while an OR mixing an indexed column, a JSON path and a comment
// sub-select forces Postgres to read every post of the family. Every branch
// is ordered and cursor-paged the same way and returns one page of ids, so
// merging them and keeping the newest `take` gives exactly the page the
// single query would.
//
// Every branch is AND-composed with visiblePostsWhereFor() — never drop it
// from one, it is the circle-privacy filter and forgetting it fails open.

const TITLE_PATHS = ['title', 'destination', 'location'] as const
const EXCERPT_LENGTH = 160

type Hit = { id: string; createdAt: Date; crossPostId: string | null }

export interface SearchMatch {
  commentId: string
  excerpt: string
  author: { id: string; name: string }
}

function insensitive(q: string) {
  return { contains: q, mode: 'insensitive' as const }
}

function commentMatches(q: string): Prisma.CommentWhereInput {
  return {
    OR: [{ content: insensitive(q) }, { metadata: { path: ['place'], string_contains: q, mode: 'insensitive' } }],
  }
}

// Up to EXCERPT_LENGTH characters of `text` around the first match of `q`.
export function searchExcerpt(text: string, q: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= EXCERPT_LENGTH) return flat
  const at = Math.max(0, flat.toLowerCase().indexOf(q.toLowerCase()))
  const start = Math.max(0, Math.min(at - 40, flat.length - EXCERPT_LENGTH))
  const slice = flat.slice(start, start + EXCERPT_LENGTH)
  return `${start > 0 ? '…' : ''}${slice}${start + EXCERPT_LENGTH < flat.length ? '…' : ''}`
}

export async function searchVisiblePosts(args: {
  userId: string
  groupIds: string[]
  q: string
  types?: string[]
  cursor?: string
  take: number
}) {
  const { userId, groupIds, q, types, cursor, take } = args
  const visible = await visiblePostsWhereFor(groupIds, userId)
  const typeFilter: Prisma.PostWhereInput[] = types ? [{ type: { in: types } }] : []

  // An explicit keyset on (createdAt, id) rather than Prisma's `cursor`: the
  // cursor post is the last one of the previous MERGED page, so it usually
  // isn't a row of every branch, and `cursor` + `skip: 1` would then skip a
  // real match.
  const cursorPost = cursor
    ? await prisma.post.findUnique({ where: { id: cursor }, select: { createdAt: true, crossPostId: true } })
    : null
  if (cursor && !cursorPost) return { posts: [], nextCursor: null, matches: new Map<string, SearchMatch>() }
  const after: Prisma.PostWhereInput[] = cursorPost
    ? [{ OR: [{ createdAt: { lt: cursorPost.createdAt } }, { createdAt: cursorPost.createdAt, id: { lt: cursor } }] }]
    : []

  const branch = (match: Prisma.PostWhereInput): Promise<Hit[]> =>
    prisma.post.findMany({
      where: { AND: [visible, ...typeFilter, ...after, match] },
      select: { id: true, createdAt: true, crossPostId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
    })

  const [textHits, titleHits, commentHits] = await Promise.all([
    branch({ OR: [{ content: insensitive(q) }, { milestoneTag: insensitive(q) }] }),
    branch({
      typeData: { not: Prisma.DbNull },
      OR: TITLE_PATHS.map((path) => ({
        typeData: { path: [path], string_contains: q, mode: 'insensitive' as const },
      })),
    }),
    branch({ comments: { some: commentMatches(q) } }),
  ])

  const own = new Set([...textHits, ...titleHits].map((hit) => hit.id))
  const byId = new Map<string, Hit>()
  for (const hit of [...textHits, ...titleHits, ...commentHits]) byId.set(hit.id, hit)
  const merged = [...byId.values()].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  )

  const hasMore = merged.length > take
  const pageHits = hasMore ? merged.slice(0, take) : merged
  const nextCursor = hasMore ? pageHits[pageHits.length - 1].id : null

  // Same cross-post handling as the feed: siblings share createdAt, so they
  // can straddle a page boundary and can sit next to each other on a page.
  let kept = pageHits
  if (cursorPost?.crossPostId) kept = dropLeadingCrossPostSiblings(kept, cursorPost.crossPostId)
  kept = dedupeByCrossPostId(kept)

  // Why a post is in the results when its own text doesn't say so: the
  // newest matching comment. Looked up for every sibling on the page, so a
  // cross-post shown once still gets the comment that matched on its copy.
  const needMatch = pageHits.filter((hit) => !own.has(hit.id))
  const comments = needMatch.length
    ? await prisma.comment.findMany({
        where: { AND: [{ postId: { in: needMatch.map((hit) => hit.id) } }, commentMatches(q)] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        distinct: ['postId'],
        select: {
          id: true,
          postId: true,
          content: true,
          metadata: true,
          author: { select: { id: true, name: true } },
        },
      })
    : []
  const matchByPost = new Map<string, SearchMatch>()
  const matchByCrossPost = new Map<string, SearchMatch>()
  const crossPostOf = new Map(pageHits.map((hit) => [hit.id, hit.crossPostId]))
  for (const comment of comments) {
    const place = (comment.metadata as { place?: unknown } | null)?.place
    const text = comment.content?.toLowerCase().includes(q.toLowerCase())
      ? comment.content
      : typeof place === 'string'
        ? place
        : (comment.content ?? '')
    const match = { commentId: comment.id, excerpt: searchExcerpt(text, q), author: comment.author }
    matchByPost.set(comment.postId, match)
    const crossPostId = crossPostOf.get(comment.postId)
    if (crossPostId && !matchByCrossPost.has(crossPostId)) matchByCrossPost.set(crossPostId, match)
  }

  const rows = await prisma.post.findMany({
    where: { AND: [{ id: { in: kept.map((hit) => hit.id) } }, visible] },
    include: postInclude(userId),
  })
  const rowById = new Map(rows.map((row) => [row.id, row]))
  const posts = kept.flatMap((hit) => rowById.get(hit.id) ?? [])

  const matches = new Map<string, SearchMatch>()
  for (const hit of kept) {
    if (own.has(hit.id)) continue
    const match = matchByPost.get(hit.id) ?? (hit.crossPostId ? matchByCrossPost.get(hit.crossPostId) : undefined)
    if (match) matches.set(hit.id, match)
  }

  return { posts, nextCursor, matches }
}
