import { createStore, type StoreApi } from 'zustand/vanilla'
import { randomUUID } from '@/utils/uuid'
import type { MediaAsset, UploadSessionMedia } from '@famlin/api-client'

export type PostDraftType = 'UPDATE' | 'MILESTONE' | 'POLL' | 'EVENT' | 'TRIP' | 'ALBUM' | 'GIFT_LIST'
export interface DraftTrip {
  title: string
  destination: string
  startDate: string
  endDate: string
  cover: File | null
  travelerIds: string[]
}
// Times are <input type="datetime-local"> values, in the browser's local time.
export interface DraftEvent {
  startsAt: string
  endsAt: string
  location: string
  rsvpDeadline: string
}
export interface DraftAttachment {
  id: number
  file: Pick<File, 'name' | 'type'>
  previewUrl: string
  url?: string
  motionFile?: Pick<File, 'name' | 'type'>
  motionId?: number
  pending?: boolean
  // Shared from My Immich: not part of the upload session.
  shared?: boolean
  // The Immich item behind a share, so it isn't attached twice.
  assetId?: string
}
export interface PostDraftState {
  selectedGroupIds: string[]
  selectedCircleId: string | null
  type: PostDraftType
  content: string
  pollOptions: string[]
  event: DraftEvent
  albumTitle: string
  trip: DraftTrip
  giftTitle: string
  giftDate: string
  giftParticipants: string[]
  giftDrawEnabled: boolean
  giftBudget: string
  files: DraftAttachment[]
  uploadSessionId: string
  sessionMedia: UploadSessionMedia[]
  mediaAssets: MediaAsset[]
  excludedKeys: Set<string>
  removedAttachments: Set<number>
  pendingRequests: number
  uploadError: boolean
  publishing: boolean
}
export interface PostDraftController {
  store: StoreApi<PostDraftState>
  setField: <K extends keyof PostDraftState>(
    field: K,
    value: PostDraftState[K] | ((previous: PostDraftState[K]) => PostDraftState[K])
  ) => void
  allocateAttachmentId: () => number
  clear: () => void
}
const drafts = new Map<string, PostDraftController>()

// Test-only escape hatch: draft controllers live for the whole session, so
// tests must evict them between cases to see a fresh composer.
export function clearAllPostDrafts() {
  drafts.clear()
}
const draftTypes = ['UPDATE', 'MILESTONE', 'POLL', 'EVENT', 'TRIP', 'ALBUM', 'GIFT_LIST']
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uploadUrl = (value: unknown): value is string => typeof value === 'string' && /^\/uploads\/[^/?#]+$/.test(value)
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

export function postDraftStorageKey(userId?: string): string | null {
  return userId ? `famlin:post-draft:v1:${userId}` : null
}

function restore(key: string | null, initial: PostDraftState): PostDraftState {
  if (!key) return initial
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      !record(saved) ||
      saved.version !== 1 ||
      typeof saved.uploadSessionId !== 'string' ||
      !uuid.test(saved.uploadSessionId)
    )
      return initial
    const files = Array.isArray(saved.files)
      ? saved.files
          .filter(
            (item): item is { id: number; name: string; type: string; url: string } =>
              record(item) &&
              typeof item.id === 'number' &&
              Number.isInteger(item.id) &&
              item.id >= 0 &&
              typeof item.name === 'string' &&
              typeof item.type === 'string' &&
              uploadUrl(item.url)
          )
          .map((item) => ({
            id: item.id,
            file: { name: item.name, type: item.type },
            url: item.url,
            previewUrl: '',
            ...((item as { shared?: unknown }).shared === true ? { shared: true } : {}),
            ...(typeof (item as { assetId?: unknown }).assetId === 'string'
              ? { assetId: (item as unknown as { assetId: string }).assetId }
              : {}),
          }))
      : []
    const mediaAssets = Array.isArray(saved.mediaAssets)
      ? saved.mediaAssets.filter(
          (item): item is MediaAsset =>
            record(item) &&
            typeof item.assetId === 'string' &&
            ['IMAGE', 'VIDEO'].includes(String(item.type)) &&
            ['thumbnailUrl', 'previewUrl', 'originalUrl'].every(
              (field) => typeof item[field] === 'string' && String(item[field]).startsWith('/')
            )
        )
      : []
    const sessionMedia = Array.isArray(saved.sessionMedia)
      ? saved.sessionMedia.filter(
          (item): item is UploadSessionMedia =>
            record(item) &&
            uploadUrl(item.url) &&
            ['queued', 'processing', 'ready', 'failed'].includes(String(item.status)) &&
            (item.thumbnailUrl === null || uploadUrl(item.thumbnailUrl)) &&
            (item.videoUrl == null || uploadUrl(item.videoUrl)) &&
            (item.kind == null || ['image', 'video', 'livePhoto'].includes(String(item.kind)))
        )
      : []
    return {
      ...initial,
      uploadSessionId: saved.uploadSessionId,
      selectedGroupIds: strings(saved.selectedGroupIds) ? saved.selectedGroupIds : initial.selectedGroupIds,
      selectedCircleId: typeof saved.selectedCircleId === 'string' ? saved.selectedCircleId : null,
      type: draftTypes.includes(String(saved.type)) ? (saved.type as PostDraftType) : initial.type,
      content: typeof saved.content === 'string' ? saved.content.slice(0, 5000) : '',
      albumTitle: typeof saved.albumTitle === 'string' ? saved.albumTitle.slice(0, 120) : '',
      trip: {
        ...initial.trip,
        title: typeof saved.tripTitle === 'string' ? saved.tripTitle.slice(0, 120) : initial.trip.title,
        destination:
          typeof saved.tripDestination === 'string' ? saved.tripDestination.slice(0, 160) : initial.trip.destination,
        startDate: typeof saved.tripStartDate === 'string' ? saved.tripStartDate.slice(0, 10) : '',
        endDate: typeof saved.tripEndDate === 'string' ? saved.tripEndDate.slice(0, 10) : '',
        travelerIds: strings(saved.tripTravelerIds) ? saved.tripTravelerIds : [],
      },
      event: {
        startsAt: typeof saved.eventStartsAt === 'string' ? saved.eventStartsAt.slice(0, 16) : '',
        endsAt: typeof saved.eventEndsAt === 'string' ? saved.eventEndsAt.slice(0, 16) : '',
        location: typeof saved.eventLocation === 'string' ? saved.eventLocation.slice(0, 200) : '',
        rsvpDeadline: typeof saved.eventRsvpDeadline === 'string' ? saved.eventRsvpDeadline.slice(0, 16) : '',
      },
      giftTitle: typeof saved.giftTitle === 'string' ? saved.giftTitle.slice(0, 120) : '',
      giftDate: typeof saved.giftDate === 'string' ? saved.giftDate.slice(0, 10) : '',
      giftParticipants: strings(saved.giftParticipants) ? saved.giftParticipants : [],
      giftDrawEnabled: saved.giftDrawEnabled === true,
      giftBudget: typeof saved.giftBudget === 'string' ? saved.giftBudget.slice(0, 40) : '',
      pollOptions:
        strings(saved.pollOptions) && saved.pollOptions.length >= 2
          ? saved.pollOptions.slice(0, 10).map((item) => item.slice(0, 100))
          : initial.pollOptions,
      files,
      mediaAssets,
      sessionMedia,
      excludedKeys: new Set(strings(saved.excludedKeys) ? saved.excludedKeys.filter((item) => uuid.test(item)) : []),
    }
  } catch {
    return initial
  }
}

// The My Immich items the saved draft already holds.
export function draftAssetIds(key: string | null): string[] {
  const files =
    (key ? drafts.get(key)?.store.getState().files : undefined) ??
    restore(key, { files: [], trip: {} } as unknown as PostDraftState).files
  return files.flatMap((item) => (item.assetId ? [item.assetId] : []))
}

// The controller survives modal unmounts, so in-flight uploads finish into the
// same draft and update a reopened editor. Only completed URLs go to storage.
export function getPostDraft(key: string | null, initial: PostDraftState): PostDraftController {
  const existing = key ? drafts.get(key) : undefined
  if (existing) {
    const current = existing.store.getState()
    const additions = initial.mediaAssets.filter(
      (asset) => !current.mediaAssets.some((saved) => saved.assetId === asset.assetId)
    )
    if (additions.length && !current.publishing)
      existing.setField('mediaAssets', [...current.mediaAssets, ...additions])
    return existing
  }
  const restored = restore(key, initial)
  const state = {
    ...restored,
    mediaAssets: [
      ...restored.mediaAssets,
      ...initial.mediaAssets.filter((asset) => !restored.mediaAssets.some((saved) => saved.assetId === asset.assetId)),
    ],
  }
  const store = createStore<PostDraftState>(() => state)
  let nextAttachmentId = Math.max(-1, ...state.files.map((item) => item.id)) + 1
  let clearing = false
  const persist = (draft: PostDraftState) => {
    if (!key || clearing) return
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          selectedGroupIds: draft.selectedGroupIds,
          selectedCircleId: draft.selectedCircleId,
          type: draft.type,
          content: draft.content,
          pollOptions: draft.pollOptions,
          eventStartsAt: draft.event.startsAt,
          eventEndsAt: draft.event.endsAt,
          eventLocation: draft.event.location,
          eventRsvpDeadline: draft.event.rsvpDeadline,
          albumTitle: draft.albumTitle,
          tripTitle: draft.trip.title,
          tripDestination: draft.trip.destination,
          tripStartDate: draft.trip.startDate,
          tripEndDate: draft.trip.endDate,
          tripTravelerIds: draft.trip.travelerIds,
          giftTitle: draft.giftTitle,
          giftDate: draft.giftDate,
          giftParticipants: draft.giftParticipants,
          giftDrawEnabled: draft.giftDrawEnabled,
          giftBudget: draft.giftBudget,
          uploadSessionId: draft.uploadSessionId,
          sessionMedia: draft.sessionMedia,
          mediaAssets: draft.mediaAssets,
          excludedKeys: [...draft.excludedKeys],
          files: draft.files
            .filter((item) => !!item.url)
            .map((item) => ({
              id: item.id,
              name: item.file.name,
              type: item.file.type,
              url: item.url,
              shared: item.shared,
              assetId: item.assetId,
            })),
        })
      )
    } catch {
      /* An unavailable/full localStorage must not break posting. */
    }
  }
  store.subscribe((next, previous) => {
    const retained = new Set(next.files.map((item) => item.previewUrl))
    for (const file of previous.files)
      if (file.previewUrl && !retained.has(file.previewUrl)) URL.revokeObjectURL(file.previewUrl)
    persist(next)
  })
  const controller: PostDraftController = {
    store,
    setField: (field, value) =>
      store.setState((previous) => {
        const next =
          typeof value === 'function'
            ? (value as (current: (typeof previous)[typeof field]) => (typeof previous)[typeof field])(previous[field])
            : value
        return Object.is(previous[field], next) ? previous : { ...previous, [field]: next }
      }),
    allocateAttachmentId: () => nextAttachmentId++,
    clear: () => {
      clearing = true
      store.setState({
        ...initial,
        uploadSessionId: randomUUID(),
        files: [],
        sessionMedia: [],
        mediaAssets: [],
        excludedKeys: new Set(),
        removedAttachments: new Set(),
        pendingRequests: 0,
        uploadError: false,
        publishing: false,
      })
      if (key) {
        drafts.delete(key)
        try {
          localStorage.removeItem(key)
        } catch {
          /* unavailable storage */
        }
      }
    },
  }
  if (key) drafts.set(key, controller)
  if (
    state.content ||
    state.files.length ||
    state.mediaAssets.length ||
    state.albumTitle ||
    state.giftTitle ||
    state.event.startsAt ||
    state.event.location ||
    state.pollOptions.some(Boolean)
  )
    persist(state)
  return controller
}
