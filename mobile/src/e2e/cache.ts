import type { E2eMessageContentV1 } from '@famlin/api-client'

// Decrypted messages by message id, so scrolling a conversation never decrypts
// the same message twice and reply quotes can be resolved from what is already
// open. Memory only: plaintext is never written to disk (attachments are the
// one exception, see attachments.ts, and they go to the cache directory).
//
// An entry only answers for the exact conversation and author it was verified
// for (and, when given, the same signature): the message id comes from the
// server, so a bare id lookup would let it re-attach verified plaintext to a
// different conversation or author without any signature check.

export interface CachedContentContext {
  conversationId: string
  authorId: string
  /** The payload's signature; omit only where the payload isn't at hand (reply quotes). */
  sig?: string
}

interface Entry {
  conversationId: string
  authorId: string
  sig: string
  content: E2eMessageContentV1
}

const contents = new Map<string, Entry>()

export function getCachedContent(messageId: string, context: CachedContentContext): E2eMessageContentV1 | undefined {
  const entry = contents.get(messageId)
  if (!entry) return undefined
  if (entry.conversationId !== context.conversationId || entry.authorId !== context.authorId) return undefined
  if (context.sig !== undefined && entry.sig !== context.sig) return undefined
  return entry.content
}

export function setCachedContent(
  messageId: string,
  context: Required<CachedContentContext>,
  content: E2eMessageContentV1
) {
  contents.set(messageId, { ...context, content })
}

export function clearE2eCache() {
  contents.clear()
}
