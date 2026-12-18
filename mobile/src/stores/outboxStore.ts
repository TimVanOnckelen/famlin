import { create } from 'zustand'
import { isAxiosError } from 'axios'
import { Directory, File, Paths } from 'expo-file-system'
import { createPost, type CreatePostBody } from '@famlin/api-client'
import { uploadMedia } from '@/api/uploads'
import { queryClient } from '@/utils/queryClient'

// Posts written without a connection. Instead of failing, the composer hands
// the post to this outbox, which keeps it (and copies of its not-yet-uploaded
// photos/videos) on the device and shares it once the server is reachable
// again: when the app comes to the foreground, every minute while it's open,
// and right after a post is queued. Posts go out in the order they were made.
//
// Only post types created by one POST /api/posts call with their media in
// `uploadedAssetUrls` are queued (see canQueuePostType). An entry belongs to
// the account and server it was written on, never sent anywhere else, and is
// deleted with its files on sign-out.
//
// A post the server accepted but whose response never arrived would be sent
// twice; that is the accepted trade-off of retrying without server support.

export interface OutboxFile {
  /** A copy in the app's own document directory (the picker's files live in
   * a cache the OS may clear before we're back online). */
  uri: string
  name: string
  type: string
  /** Set once uploaded, so a retry after a partial failure skips it. */
  uploadedUrl?: string
}

export interface OutboxEntry {
  id: string
  serverUrl: string
  userId: string
  createdAt: string
  payload: CreatePostBody
  files: OutboxFile[]
  /** 'failed' = the server refused it (not a connection problem): kept for
   * the author to see and discard, never retried on its own. */
  status: 'pending' | 'failed'
  error?: string
}

const QUEUEABLE_POST_TYPES = new Set(['UPDATE', 'MILESTONE', 'POLL', 'EVENT'])

export function canQueuePostType(type: string): boolean {
  return QUEUEABLE_POST_TYPES.has(type)
}

/** No response at all: offline, DNS failure, timeout, server unreachable. */
export function isNetworkError(err: unknown): boolean {
  return isAxiosError(err) && !err.response
}

function outboxDirectory(): Directory {
  return new Directory(Paths.document, 'outbox')
}

function indexFile(): File {
  return new File(outboxDirectory(), 'outbox.json')
}

async function readEntries(): Promise<OutboxEntry[]> {
  try {
    const file = indexFile()
    if (!file.exists) return []
    const parsed = JSON.parse(await file.text())
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeEntries(entries: OutboxEntry[]): void {
  const directory = outboxDirectory()
  directory.create({ idempotent: true, intermediates: true })
  const file = indexFile()
  if (!file.exists) file.create({ overwrite: true })
  file.write(JSON.stringify(entries))
}

function deleteFiles(entry: OutboxEntry): void {
  for (const outboxFile of entry.files) {
    try {
      const file = new File(outboxFile.uri)
      if (file.exists) file.delete()
    } catch {
      // Already gone.
    }
  }
}

function errorMessage(err: unknown): string {
  if (isAxiosError(err)) {
    const serverError = (err.response?.data as { error?: unknown } | undefined)?.error
    if (typeof serverError === 'string') return serverError
  }
  return err instanceof Error ? err.message : String(err)
}

interface OutboxState {
  entries: OutboxEntry[]
  loaded: boolean
  sending: boolean
  load: () => Promise<void>
  enqueue: (input: {
    serverUrl: string
    userId: string
    payload: CreatePostBody
    files: { uri: string; name: string; type: string }[]
  }) => Promise<void>
  discard: (id: string) => void
  /** Puts a refused entry back in line (the author fixed something server
   * side, e.g. was re-added to the family). */
  retry: (id: string) => void
  /** Shares every pending entry of this account, oldest first. Stops at the
   * first connection problem; returns how many were posted. */
  drain: (account: { serverUrl: string; userId: string }) => Promise<number>
  clear: () => void
}

export const useOutboxStore = create<OutboxState>((set, get) => {
  const save = (entries: OutboxEntry[]) => {
    set({ entries })
    try {
      writeEntries(entries)
    } catch (err) {
      console.warn('Could not save the outbox:', err)
    }
  }
  const update = (id: string, patch: Partial<OutboxEntry>) =>
    save(get().entries.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)))

  return {
    entries: [],
    loaded: false,
    sending: false,

    load: async () => {
      if (get().loaded) return
      set({ entries: await readEntries(), loaded: true })
    },

    enqueue: async ({ serverUrl, userId, payload, files }) => {
      await get().load()
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const directory = outboxDirectory()
      directory.create({ idempotent: true, intermediates: true })
      const copies: OutboxFile[] = []
      for (const [index, source] of files.entries()) {
        const extension = source.name.includes('.') ? source.name.split('.').pop() : 'jpg'
        const destination = new File(directory, `${id}-${index}.${extension}`)
        await new File(source.uri).copy(destination)
        copies.push({ uri: destination.uri, name: source.name, type: source.type })
      }
      save([
        ...get().entries,
        {
          id,
          serverUrl,
          userId,
          createdAt: new Date().toISOString(),
          payload,
          files: copies,
          status: 'pending',
        },
      ])
    },

    discard: (id) => {
      const entry = get().entries.find((candidate) => candidate.id === id)
      if (entry) deleteFiles(entry)
      save(get().entries.filter((candidate) => candidate.id !== id))
    },

    retry: (id) => update(id, { status: 'pending', error: undefined }),

    drain: async ({ serverUrl, userId }) => {
      await get().load()
      if (get().sending) return 0
      set({ sending: true })
      let posted = 0
      try {
        const mine = get().entries.filter(
          (entry) => entry.status === 'pending' && entry.serverUrl === serverUrl && entry.userId === userId
        )
        for (const entry of mine) {
          try {
            const files = [...entry.files]
            for (const [index, file] of files.entries()) {
              if (file.uploadedUrl) continue
              const [url] = await uploadMedia([{ uri: file.uri, name: file.name, type: file.type }])
              if (!url) throw new Error('Upload returned no URL')
              files[index] = { ...file, uploadedUrl: url }
              update(entry.id, { files: [...files] })
            }
            await createPost({
              ...entry.payload,
              uploadedAssetUrls: [
                ...entry.payload.uploadedAssetUrls,
                ...files.map((file) => file.uploadedUrl).filter((url): url is string => !!url),
              ],
            })
            deleteFiles(entry)
            save(get().entries.filter((candidate) => candidate.id !== entry.id))
            posted++
          } catch (err) {
            if (isNetworkError(err)) break
            update(entry.id, { status: 'failed', error: errorMessage(err) })
          }
        }
      } finally {
        set({ sending: false })
      }
      if (posted > 0) queryClient.invalidateQueries({ queryKey: ['posts'] })
      return posted
    },

    clear: () => {
      for (const entry of get().entries) deleteFiles(entry)
      try {
        const directory = outboxDirectory()
        if (directory.exists) directory.delete()
      } catch {
        // Nothing to remove.
      }
      set({ entries: [], loaded: true })
    },
  }
})
