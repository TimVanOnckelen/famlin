import { Prisma } from '@prisma/client'
import { prisma } from '../../db.js'
import { invalidateUploadCache } from '../uploads.js'

// Takes one upload out of everything that shows it, for a "remove"
// disconnect. The list of places is the one in uploadScopeBackfill.ts
// (collectUploadReferences): a place added there belongs here too.

type Tx = Prisma.TransactionClient

// Only a value that IS the upload's path (any rendition), never text that
// merely mentions it.
const pathRe = (assetKey: string) => new RegExp(`^/uploads/${assetKey}(-thumbnail)?\\.[a-z0-9]+$`, 'i')

function stripJson(value: unknown, matches: (url: string) => boolean): unknown {
  if (typeof value === 'string') return matches(value) ? null : value
  if (Array.isArray(value)) {
    return value.filter((v) => !(typeof v === 'string' && matches(v))).map((v) => stripJson(v, matches))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripJson(v, matches)]))
  }
  return value
}

async function lockedIds(tx: Tx, query: Prisma.Sql): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>(query)
  return rows.map((row) => row.id)
}

// `guard` runs first inside the transaction and throws to call it off.
export async function removeUploadReferences(assetKey: string, guard?: (tx: Tx) => Promise<void>): Promise<void> {
  const like = `%/uploads/${assetKey}%`
  const re = pathRe(assetKey)
  const is = (url: string | null): boolean => !!url && re.test(url)

  await prisma.$transaction(
    async (tx) => {
      await guard?.(tx)
      const posts = await lockedIds(
        tx,
        Prisma.sql`SELECT id FROM "Post" WHERE array_to_string("uploadedAssetUrls", ' ') ILIKE ${like}
          OR "typeData"::text ILIKE ${like} FOR UPDATE`
      )
      for (const post of await tx.post.findMany({ where: { id: { in: posts } } })) {
        await tx.post.update({
          where: { id: post.id },
          data: {
            uploadedAssetUrls: post.uploadedAssetUrls.filter((url) => !is(url)),
            ...(post.typeData === null ? {} : { typeData: stripJson(post.typeData, is) as Prisma.InputJsonValue }),
          },
        })
      }

      const comments = await lockedIds(
        tx,
        Prisma.sql`SELECT id FROM "Comment" WHERE "attachmentUrl" ILIKE ${like}
          OR array_to_string("attachmentUrls", ' ') ILIKE ${like} OR "assetUrl" ILIKE ${like}
          OR "metadata"::text ILIKE ${like} FOR UPDATE`
      )
      // Newest first, so a reply that empties goes before its parent is judged.
      for (const comment of await tx.comment.findMany({
        where: { id: { in: comments } },
        orderBy: { createdAt: 'desc' },
      })) {
        const attachmentUrls = comment.attachmentUrls.filter((url) => !is(url))
        const attachmentUrl = is(comment.attachmentUrl) ? (attachmentUrls[0] ?? null) : comment.attachmentUrl
        const metadata = stripJson(comment.metadata, is) as { kind?: string; photoUrls?: string[] } | null
        const hadMedia =
          comment.attachmentUrls.some(is) ||
          is(comment.attachmentUrl) ||
          JSON.stringify(comment.metadata) !== JSON.stringify(metadata)
        const empty =
          !comment.content.trim() && !attachmentUrl && !attachmentUrls.length && !metadata?.photoUrls?.length
        if (hadMedia && empty && metadata?.kind !== 'trip_checkin') {
          if (!(await tx.comment.count({ where: { parentId: comment.id } }))) {
            await tx.comment.delete({ where: { id: comment.id } })
            continue
          }
        }
        await tx.comment.update({
          where: { id: comment.id },
          data: {
            attachmentUrl,
            attachmentUrls,
            assetUrl: is(comment.assetUrl) ? null : comment.assetUrl,
            ...(metadata === null ? {} : { metadata: metadata as Prisma.InputJsonValue }),
          },
        })
      }

      const messages = await lockedIds(
        tx,
        Prisma.sql`SELECT id FROM "ChatMessage" WHERE "attachmentUrl" ILIKE ${like} FOR UPDATE`
      )
      for (const message of await tx.chatMessage.findMany({ where: { id: { in: messages } } })) {
        if (!is(message.attachmentUrl)) continue
        if (message.content?.trim() || message.encryptedPayload !== null) {
          await tx.chatMessage.update({ where: { id: message.id }, data: { attachmentUrl: null } })
        } else {
          await tx.chatMessage.delete({ where: { id: message.id } })
        }
      }

      // A story is nothing but its photo.
      const stories = await tx.story.findMany({ where: { imageUrl: { contains: assetKey, mode: 'insensitive' } } })
      await tx.story.deleteMany({ where: { id: { in: stories.filter((s) => is(s.imageUrl)).map((s) => s.id) } } })

      const contains = { contains: `/uploads/${assetKey}`, mode: 'insensitive' as const }
      await tx.giftListItem.updateMany({ where: { photoUrl: contains }, data: { photoUrl: null } })
      await tx.user.updateMany({ where: { avatarUrl: contains }, data: { avatarUrl: null } })
      await tx.circle.updateMany({ where: { avatarUrl: contains }, data: { avatarUrl: null } })

      // Markdown: drop the image or link around the path, then any bare one.
      const target = `/uploads/${assetKey}(?:-thumbnail)?\\.[a-z0-9]+`
      const markdown = new RegExp(`!?\\[[^\\]]*\\]\\(\\s*${target}(?:\\s+"[^"]*")?\\s*\\)|${target}`, 'gi')
      const pages = await lockedIds(tx, Prisma.sql`SELECT id FROM "WikiPage" WHERE content ILIKE ${like} FOR UPDATE`)
      for (const page of await tx.wikiPage.findMany({ where: { id: { in: pages } } })) {
        await tx.wikiPage.update({ where: { id: page.id }, data: { content: page.content.replace(markdown, '') } })
      }
    },
    { timeout: 60_000 }
  )
  invalidateUploadCache([assetKey])
}
