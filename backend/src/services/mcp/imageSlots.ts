import { McpToolError } from './api.js'

// view_photo holds a whole photo in memory and decodes it on the thread pool
// that also serves /uploads/, so only a few run at once on the server. An
// assistant often asks for several photos together: those wait their turn, up
// to a limit per member so that one can't fill the queue.
const MAX_RUNNING = 2
const MAX_PER_MEMBER = 10
const MAX_WAITING = 40

let running = 0
const waiting: (() => void)[] = []
const perMember = new Map<string, number>()

export async function withImageSlot<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const mine = perMember.get(userId) ?? 0
  if (mine >= MAX_PER_MEMBER || waiting.length >= MAX_WAITING) {
    throw new McpToolError('Too many photos at once. Try again in a moment, with fewer.')
  }
  perMember.set(userId, mine + 1)
  try {
    // A finishing call hands its slot over, so `running` stays as it is.
    if (running >= MAX_RUNNING) await new Promise<void>((resolve) => waiting.push(resolve))
    else running++
    try {
      return await run()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  } finally {
    const left = perMember.get(userId)! - 1
    if (left > 0) perMember.set(userId, left)
    else perMember.delete(userId)
  }
}
