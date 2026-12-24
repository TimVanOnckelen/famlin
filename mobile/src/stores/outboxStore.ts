import { create } from 'zustand'
import { isAxiosError } from 'axios'
import { Directory, File, Paths } from 'expo-file-system'
import { createPost, getCurrentServerUrl, type CreatePostBody } from '@famlin/api-client'
import { cancelBackgroundUploads } from '@/api/backgroundUpload'
import { systemFinishesUploads, uploadMedia } from '@/api/uploads'
import { queryClient } from '@/utils/queryClient'
import { getToken } from '@/utils/storage'

// Posts that can't be created right away. Instead of making the author wait
// or fail, the composer hands the post to this outbox, which keeps it (and
// copies of its not-yet-uploaded photos/videos) on the device and shares it
// as soon as it can: right after it's queued, when the app comes to the
// foreground, and every minute while it's open. Posts go out in the order
// they were made. Two ways in:
//  - offline: no connection when posting, or a photo whose upload hit a
//    network error;
//  - in the background: the author tapped Post while photos were still
//    uploading. Those running uploads are handed over with the post (see
//    `enqueue`'s `upload`), so nothing is sent twice, and the post is only
//    created once every photo is in (family members never see half a post).
// Outside the app, iOS finishes uploads that already started
// (api/backgroundUpload.ts) and on both platforms a background task sends
// what is left when the system allows it (utils/outboxBackgroundTask.ts).
//
// Only post types created by one POST /api/posts call with their media in
// `uploadedAssetUrls` are queued (see canQueuePostType). An entry belongs to
// the account and server it was written on, never sent anywhere else, and is
// deleted with its files on sign-out.
//
// Every entry carries an `idempotencyKey`, so a post the server accepted but
// whose response never arrived isn't created twice on a server with the
// `postIdempotency` feature. An older server ignores the key; there a lost
// response can still mean a duplicate.

export interface OutboxFile {
  /** A copy in the app's own document directory (the picker's files live in
   * a cache the OS may clear before we're back online). */
  uri: string
  name: string
  type: string
  /** Set once uploaded, so a retry after a partial failure skips it. */
  uploadedUrl?: string
  /** The server refused this file (too large, unsupported, ...): the entry
   * is failed and the author may share the post without it. */
  failed?: boolean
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

/** This post can't go out right now, through no fault of its own. */
class NotNowError extends Error {}

// Everything that keeps a post waiting instead of failing it. A 401 means the
// session ended: the post goes out once its author signs in again.
function isRetryLater(err: unknown): boolean {
  return err instanceof NotNowError || isNetworkError(err) || (isAxiosError(err) && err.response?.status === 401)
}

// Without a readable token a request would go out signed out and be refused,
// failing a perfectly good post. Happens when a background run finds the
// phone locked (iOS keychain) or the session gone: just try again later.
async function readSession(): Promise<string> {
  const token = await getToken().catch(() => null)
  if (!token) throw new NotNowError('No readable session')
  return token
}

// The shared client can point at another server than the author's: an invite
// link names its own, and anyone can make one. Call right before a request.
function assertOwnServer(entry: OutboxEntry): void {
  const normalize = (url: string) => url.trim().replace(/\/+$/, '')
  const current = getCurrentServerUrl()
  if (!current || normalize(current) !== normalize(entry.serverUrl)) {
    throw new NotNowError('The app is connected to another server')
  }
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

/** The key the server uses to recognise a retry of the same post. */
function idempotencyKeyFor(entry: Pick<OutboxEntry, 'id'>): string {
  return `outbox-${entry.id}`
}

// Uploads the composer had already started when the author tapped Post,
// keyed by entry id and file index. Not persisted: after a restart the
// outbox simply uploads its own copy.
const runningUploads = new Map<string, Promise<string | undefined>>()
const uploadKeyOf = (entryId: string, index: number) => `${entryId}:${index}`

export interface OutboxUploadProgress {
  done: number
  total: number
}

/** How many of an entry's photos/videos are in. */
export function entryUploadProgress(entry: OutboxEntry): OutboxUploadProgress {
  return { done: entry.files.filter((file) => file.uploadedUrl).length, total: entry.files.length }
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
    /** `upload`: the file's upload, already running in the composer. The
     * outbox waits for it instead of uploading the file again, and only
     * uploads its own copy when that one fails. */
    files: { uri: string; name: string; type: string; upload?: Promise<string> }[]
  }) => Promise<void>
  /** Removes an entry, refused or still waiting (cancelling it). */
  discard: (id: string) => void
  /** Puts a refused entry back in line (the author fixed something server
   * side, e.g. was re-added to the family). */
  retry: (id: string) => void
  /** Puts a refused entry back in line without the files the server
   * refused. */
  retryWithoutFailedFiles: (id: string) => void
  /** Shares every pending entry of this account, oldest first. Stops at the
   * first connection problem; returns how many were posted. */
  drain: (account: { serverUrl: string; userId: string }) => Promise<number>
  /** Whether this account has posts waiting that would be sent by `drain`. */
  hasPending: (account: { serverUrl: string; userId: string }) => boolean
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
  const updateFile = (id: string, index: number, patch: Partial<OutboxFile>) => {
    const entry = get().entries.find((candidate) => candidate.id === id)
    if (!entry?.files[index]) return
    update(id, { files: entry.files.map((file, i) => (i === index ? { ...file, ...patch } : file)) })
  }
  const setUploadedUrl = (id: string, index: number, url: string) => updateFile(id, index, { uploadedUrl: url })
  const current = (id: string) => get().entries.find((candidate) => candidate.id === id)

  /** Makes sure one of an entry's files is on the server. */
  const sendFile = async (id: string, index: number) => {
    // Uploaded already, or the entry was cancelled meanwhile.
    const entry = current(id)
    const file = entry?.files[index]
    if (!entry || !file || file.uploadedUrl) return
    assertOwnServer(entry)
    try {
      const [url] = await uploadMedia([{ uri: file.uri, name: file.name, type: file.type }], undefined, {
        background: true,
      })
      if (!url) throw new Error('Upload returned no URL')
      setUploadedUrl(id, index, url)
    } catch (err) {
      if (!isRetryLater(err)) updateFile(id, index, { failed: true })
      throw err
    }
  }

  const sendFiles = async (entry: OutboxEntry) => {
    const { id } = entry
    // The composer's own uploads first; a failed one is sent again below.
    await Promise.all(entry.files.map((_file, index) => runningUploads.get(uploadKeyOf(id, index))))
    if (!systemFinishesUploads()) {
      // One by one, so each finished file is kept: together they could all
      // run into the upload timeout (or the end of a background run) on a
      // slow connection, and start from zero every time.
      for (const index of entry.files.keys()) await sendFile(id, index)
      return
    }
    // All at once: whatever has started when the author leaves the app, iOS
    // finishes on its own (api/backgroundUpload.ts).
    const results = await Promise.allSettled(entry.files.map((_file, index) => sendFile(id, index)))
    const errors = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
    // A refusal needs the author, so it wins over a lost connection.
    if (errors.length > 0) throw errors.find((err) => !isRetryLater(err)) ?? errors[0]
  }

  let loading: Promise<void> | null = null
  // Asked to send while already sending, e.g. on returning to the app while
  // the request that was suspended with it is about to fail.
  let drainAgain = false

  return {
    entries: [],
    loaded: false,
    sending: false,

    load: async () => {
      if (get().loaded) return
      // Shared: a second, slower read would undo changes made since the first.
      loading ??= readEntries()
        .then((entries) => {
          if (!get().loaded) set({ entries, loaded: true })
        })
        .finally(() => {
          loading = null
        })
      await loading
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
          payload: { ...payload, idempotencyKey: payload.idempotencyKey ?? idempotencyKeyFor({ id }) },
          files: copies,
          status: 'pending',
        },
      ])
      files.forEach((source, index) => {
        if (!source.upload) return
        const key = uploadKeyOf(id, index)
        // A failed handed-over upload resolves to undefined: drain then
        // uploads the outbox's own copy and reports what went wrong.
        const running = source.upload.then(
          (url) => {
            setUploadedUrl(id, index, url)
            return url
          },
          () => undefined
        )
        runningUploads.set(key, running)
        void running.finally(() => runningUploads.delete(key))
      })
    },

    discard: (id) => {
      const entry = get().entries.find((candidate) => candidate.id === id)
      if (entry) deleteFiles(entry)
      save(get().entries.filter((candidate) => candidate.id !== id))
    },

    retry: (id) => {
      const entry = current(id)
      if (!entry) return
      update(id, {
        status: 'pending',
        error: undefined,
        files: entry.files.map(({ failed: _failed, ...file }) => file),
      })
    },

    retryWithoutFailedFiles: (id) => {
      const entry = current(id)
      if (!entry) return
      for (const file of entry.files.filter((candidate) => candidate.failed)) {
        try {
          const copy = new File(file.uri)
          if (copy.exists) copy.delete()
        } catch {
          // Already gone.
        }
      }
      update(id, { status: 'pending', error: undefined, files: entry.files.filter((file) => !file.failed) })
    },

    drain: async ({ serverUrl, userId }) => {
      await get().load()
      if (get().sending) {
        drainAgain = true
        return 0
      }
      drainAgain = false
      set({ sending: true })
      let posted = 0
      // Entries queued while this run is busy are picked up before it ends.
      const attempted = new Set<string>()
      const nextEntry = () =>
        get().entries.find(
          (entry) =>
            !attempted.has(entry.id) &&
            entry.status === 'pending' &&
            entry.serverUrl === serverUrl &&
            entry.userId === userId
        )
      try {
        for (let entry = nextEntry(); entry; entry = nextEntry()) {
          attempted.add(entry.id)
          const id = entry.id
          try {
            const token = await readSession()
            await sendFiles(entry)
            // The uploads can take a while: the phone may be locked by now,
            // or someone else signed in.
            if ((await readSession()) !== token) throw new NotNowError('The session changed')
            const ready = current(id)
            // Discarded by the author while its photos were uploading.
            if (!ready) continue
            assertOwnServer(ready)
            await createPost({
              ...ready.payload,
              idempotencyKey: ready.payload.idempotencyKey ?? idempotencyKeyFor(ready),
              uploadedAssetUrls: [
                ...ready.payload.uploadedAssetUrls,
                ...ready.files.map((file) => file.uploadedUrl).filter((url): url is string => !!url),
              ],
            })
            const done = current(id)
            if (done) deleteFiles(done)
            save(get().entries.filter((candidate) => candidate.id !== id))
            posted++
          } catch (err) {
            if (isRetryLater(err)) {
              if (!drainAgain) break
              drainAgain = false
              attempted.clear()
              continue
            }
            if (current(id)) update(id, { status: 'failed', error: errorMessage(err) })
          }
        }
      } finally {
        set({ sending: false })
      }
      if (posted > 0) queryClient.invalidateQueries({ queryKey: ['posts'] })
      return posted
    },

    hasPending: ({ serverUrl, userId }) =>
      get().entries.some(
        (entry) => entry.status === 'pending' && entry.serverUrl === serverUrl && entry.userId === userId
      ),

    clear: () => {
      for (const entry of get().entries) deleteFiles(entry)
      try {
        const directory = outboxDirectory()
        if (directory.exists) directory.delete()
      } catch {
        // Nothing to remove.
      }
      cancelBackgroundUploads()
      set({ entries: [], loaded: true })
    },
  }
})
