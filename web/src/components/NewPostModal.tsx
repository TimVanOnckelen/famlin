import { useStore } from 'zustand'
import { randomUUID } from '@/utils/uuid'
import {
  getPostDraft,
  postDraftStorageKey,
  type DraftAttachment,
  type PostDraftController,
  type PostDraftState,
} from '@/stores/postDraft'
import { groupLivePhotoFiles } from '@/utils/livePhotos'
import { ComposerUploadPreview } from './ComposerUploadPreview'
import { TripComposerFields, validTripDate } from './TripComposerFields'
import { EventComposerFields, validEventDraft } from './EventComposerFields'
import { localInputToIso } from '@/utils/event'
import { useGroupMembersIntersection } from '@/hooks/useGroupMembersIntersection'
import { useMediaLimits } from '@/hooks/useMediaLimits'
import { CustomSelect } from './CustomSelect'
import { Switch } from './Switch'
import { FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addAlbumPhotos,
  uploadFiles,
  uploadFilesInSession,
  uploadKey,
  UploadSessionMedia,
  createPost,
  fetchMyCircles,
  getGroupMediaAlbums,
  getUploadUrl,
  Group,
  PhotoItem,
  PersonalImmichShare,
} from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { MediaPickerModal } from '@/components/MediaPickerModal'
import { GiftListParticipantPicker } from '@/components/GiftListParticipantPicker'
import { useAuthStore } from '@/stores/authStore'
import { ShimmerImage } from '@/components/ShimmerImage'
import { useModalFocus } from '@/hooks/useModalFocus'
import { sharedFile } from '@/hooks/usePersonalImmich'
import { MyImmichPickerButton } from '@/components/PersonalImmichPicker'
import './NewPostModal.css'

// The post types this composer knows how to build, in chip order.
const COMPOSER_TYPES = ['UPDATE', 'MILESTONE', 'POLL', 'EVENT', 'TRIP', 'ALBUM', 'GIFT_LIST'] as const
type Attachment = DraftAttachment

// Attaches what still fits and returns how many didn't.
function addSharedFiles(controller: PostDraftController, shares: PersonalImmichShare[], max: number): number {
  const { files, mediaAssets } = controller.store.getState()
  const present = new Set(files.map((item) => item.assetId))
  const fresh = shares.filter((share) => !present.has(share.assetId))
  const room = Math.max(0, max - groupLivePhotoFiles(files.map((item) => item.file)).length - mediaAssets.length)
  const added = fresh.slice(0, room).map((share) => ({
    id: controller.allocateAttachmentId(),
    file: sharedFile(share),
    previewUrl: '',
    url: share.url,
    shared: true,
    assetId: share.assetId,
  }))
  if (added.length) controller.setField('files', (previous) => [...previous, ...added])
  return fresh.length - added.length
}

export function NewPostModal({
  groups,
  defaultGroupId,
  onClose,
  initialAsset,
  initialType,
  initialShares,
}: {
  groups: Group[]
  defaultGroupId: string | null
  onClose: () => void
  initialAsset?: PhotoItem | null
  // Opens with this post type selected (the Social composer card's shortcuts).
  initialType?: (typeof COMPOSER_TYPES)[number]
  // Already shared from My Immich (the Photos tab), attached on open.
  initialShares?: PersonalImmichShare[]
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const userId = useAuthStore((state) => state.user?.id)
  const initialGroupId = groups.find((group) => group.id === defaultGroupId)?.id ?? groups[0]?.id ?? ''
  const limits = useMediaLimits()
  const [{ draftController, droppedShares }] = useState(() => {
    let droppedShares = 0
    const controller = getPostDraft(postDraftStorageKey(userId), {
      selectedGroupIds: initialGroupId ? [initialGroupId] : [],
      selectedCircleId: null,
      type: 'UPDATE',
      content: '',
      pollOptions: ['', ''],
      event: { startsAt: '', endsAt: '', location: '', rsvpDeadline: '' },
      albumTitle: '',
      trip: { title: '', destination: '', startDate: '', endDate: '', cover: null, travelerIds: [] },
      giftTitle: '',
      giftDate: '',
      giftParticipants: [],
      giftDrawEnabled: false,
      giftBudget: '',
      files: [],
      uploadSessionId: randomUUID(),
      sessionMedia: [],
      mediaAssets:
        initialAsset?.source === 'album'
          ? [
              {
                assetId: initialAsset.assetId || initialAsset.id,
                type: initialAsset.type,
                width: initialAsset.width,
                height: initialAsset.height,
                thumbnailUrl: initialAsset.thumbnailUrl,
                previewUrl: initialAsset.previewUrl,
                originalUrl: initialAsset.originalUrl,
              },
            ]
          : [],
      excludedKeys: new Set(),
      removedAttachments: new Set(),
      pendingRequests: 0,
      uploadError: false,
      publishing: false,
    })
    if (initialType) controller.setField('type', initialType)
    if (initialShares && !controller.store.getState().publishing) {
      // Neither of these types has attachments.
      if (['TRIP', 'GIFT_LIST'].includes(controller.store.getState().type)) controller.setField('type', 'UPDATE')
      droppedShares = addSharedFiles(controller, initialShares, limits.maxAttachments)
    }
    return { draftController: controller, droppedShares }
  })
  const draft = useStore(draftController.store)
  const {
    selectedGroupIds,
    selectedCircleId,
    type,
    content,
    pollOptions,
    event,
    albumTitle,
    trip,
    giftTitle,
    giftDate,
    giftParticipants,
    giftDrawEnabled,
    giftBudget,
    files,
    uploadSessionId,
    sessionMedia,
    pendingRequests,
    uploadError,
    mediaAssets,
    publishing,
  } = draft
  const field =
    <K extends keyof PostDraftState>(key: K) =>
    (value: PostDraftState[K] | ((previous: PostDraftState[K]) => PostDraftState[K])) =>
      draftController.setField(key, value)
  const setSelectedGroupIds = field('selectedGroupIds')
  const setSelectedCircleId = field('selectedCircleId')
  const setType = field('type')
  const setContent = field('content')
  const setPollOptions = field('pollOptions')
  const setEvent = field('event')
  const setAlbumTitle = field('albumTitle')
  const setTrip = field('trip')
  const setGiftTitle = field('giftTitle')
  const setGiftDate = field('giftDate')
  const setGiftParticipants = field('giftParticipants')
  const setGiftDrawEnabled = field('giftDrawEnabled')
  const setGiftBudget = field('giftBudget')
  const selfId = userId ?? ''
  const setFiles = field('files')
  const setSessionMedia = field('sessionMedia')
  const setPendingRequests = field('pendingRequests')
  const setUploadError = field('uploadError')
  const setMediaAssets = field('mediaAssets')
  const removedAttachments = { current: draft.removedAttachments }
  const excludedKeys = { current: draft.excludedKeys }
  const uploading = pendingRequests > 0 || files.some((file) => !file.url)
  const candidates = groupLivePhotoFiles(files.map((item) => item.file))
  const displayFiles = files.flatMap((item): Attachment[] => {
    const linked = sessionMedia.find((media) => media.kind === 'livePhoto' && media.url === item.url)
    if (linked) {
      const candidate = candidates.find((pair) => pair.file === item.file)
      const motion =
        files.find((file) => file.url === linked.videoUrl) ?? files.find((file) => file.file === candidate?.motionFile)
      return [{ ...item, motionFile: motion?.file, motionId: motion?.id, pending: !!motion && !motion.url }]
    }
    if (
      sessionMedia.some(
        (media) =>
          media.kind === 'livePhoto' && media.videoUrl === item.url && files.some((file) => file.url === media.url)
      )
    )
      return []
    const candidate = candidates.find((pair) => pair.file === item.file || pair.motionFile === item.file)
    if (candidate?.motionFile) {
      const photo = files.find((file) => file.file === candidate.file)!
      const motion = files.find((file) => file.file === candidate.motionFile)!
      if (!photo.url || !motion.url)
        return item.id === photo.id ? [{ ...photo, motionFile: motion.file, motionId: motion.id, pending: true }] : []
    }
    return [item]
  })
  const attachmentCount = displayFiles.length + mediaAssets.length
  useEffect(() => {
    if (droppedShares) limits.setError(limits.tooMany())
    // Only reports what didn't fit when the composer opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  // Esc closes the composer and focus is trapped/restored, matching every
  // other modal's expected keyboard behavior. The media picker rendered
  // below is a DOM sibling (not a descendant) of this form, each with its
  // own keydown listener attached directly to its own container — so while
  // the picker is open and holds focus, its Esc/Tab handling fires instead
  // of this one's, with no explicit coordination needed between the two.
  useModalFocus(formRef, onClose)

  // The linked-album picker targets a single group; when cross-posting to
  // several, drive it off the first one picked — the server copies
  // linked-album photos so every group ends up able to see them.
  const primaryGroupId = selectedGroupIds[0] ?? ''
  const travelers = useGroupMembersIntersection(selectedGroupIds, type === 'TRIP')
  const memberIds = travelers.members
    .map((member) => member.id)
    .sort()
    .join(',')
  useEffect(() => {
    if (type !== 'TRIP' || !travelers.loaded || travelers.isError) return
    setTrip((previous) => {
      const travelerIds = previous.travelerIds.filter(
        (id) => id !== selfId && travelers.members.some((member) => member.id === id)
      )
      return travelerIds.length === previous.travelerIds.length ? previous : { ...previous, travelerIds }
    })
    // The membership key changes only when the intersection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, travelers.loaded, travelers.isError, memberIds, selfId])

  // The audience picker offers only circles the author is in — which is all
  // the server will ever return, and all they're allowed to post to. Offered
  // only for a single-family post: cross-posting to several families can't be
  // narrowed to a circle.
  const canChooseCircle = selectedGroupIds.length === 1
  const circlesQuery = useQuery({
    queryKey: ['circles', primaryGroupId],
    queryFn: () => fetchMyCircles(primaryGroupId),
    enabled: !!primaryGroupId && canChooseCircle,
  })
  const circles = canChooseCircle ? (circlesQuery.data ?? []) : []

  const unavailableAudience =
    selectedGroupIds.some((id) => !groups.some((group) => group.id === id)) ||
    (!!selectedCircleId &&
      (selectedGroupIds.length !== 1 ||
        (circlesQuery.isSuccess && !circles.some((circle) => circle.id === selectedCircleId)) ||
        circlesQuery.isError))

  // "Choose from albums" only appears when the primary group actually has
  // linked albums (from any media source) — same behavior as the mobile
  // composer.
  const mediaAlbumsQuery = useQuery({
    queryKey: ['media-albums', primaryGroupId],
    queryFn: () => getGroupMediaAlbums(primaryGroupId),
    enabled: !!primaryGroupId,
  })
  const hasLinkedAlbums = (mediaAlbumsQuery.data?.length ?? 0) > 0

  // Admins can restrict which post types a group allows. The server sends the
  // resolved effective list as Group.allowedPostTypes; a missing field (older
  // server or cached data from before the feature) means "all allowed". With
  // several target groups selected, only the INTERSECTION of their lists is
  // offered — every target group must accept the type, since cross-posting
  // creates one post per group.
  const offeredTypes = COMPOSER_TYPES.filter(
    (candidate) =>
      // A gift list's participants come from one family — never cross-posted.
      (candidate !== 'GIFT_LIST' || selectedGroupIds.length === 1) &&
      selectedGroupIds.every((id) => {
        const allowed = groups.find((g) => g.id === id)?.allowedPostTypes
        return !allowed || allowed.includes(candidate)
      })
  )

  // When the group selection changes and the current type is no longer
  // offered, fall back to the first type that still is (if any is left).
  useEffect(() => {
    if (!offeredTypes.includes(type) && offeredTypes.length > 0) {
      setType(offeredTypes[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offeredTypes.join(','), type])

  // Blank rows in the editor don't count as real options.
  const nonEmptyPollOptions = pollOptions.map((o) => o.trim()).filter((o) => o.length > 0)

  const submitMutation = useMutation({
    mutationFn: async () => {
      const uploadedUrls = displayFiles.flatMap((file) => (file.url ? [file.url] : []))
      if (type === 'TRIP') {
        const uploadedCover = trip.cover ? await uploadFiles([trip.cover]) : []
        if (trip.cover && !uploadedCover[0]) throw new Error('Trip cover upload failed')
        return createPost({
          groupId: primaryGroupId,
          groupIds: selectedGroupIds.length > 1 ? selectedGroupIds : undefined,
          circleId: selectedCircleId ?? undefined,
          type: 'TRIP',
          typeData: {
            title: trip.title.trim(),
            destination: trip.destination.trim() || undefined,
            startDate: trip.startDate,
            endDate: trip.endDate || undefined,
            coverPhotoUrl: uploadedCover[0],
            travelerUserIds: trip.travelerIds.length ? trip.travelerIds : undefined,
          },
          uploadedAssetUrls: [],
        })
      }

      // ALBUM: create an empty album (title in typeData, first uploaded photo
      // as the cover), then seed the uploaded photos as the author's first
      // contribution via the addPhotos interaction — album photos are stored
      // as contribution comments, not on Post.uploadedAssetUrls. Linked-album
      // assets can't seed a contribution (the interaction only accepts
      // /uploads/ paths), so the album composer is file-upload only.
      if (type === 'ALBUM') {
        const post = await createPost({
          groupId: primaryGroupId,
          groupIds: selectedGroupIds.length > 1 ? selectedGroupIds : undefined,
          // Omitted entirely for a whole-family post, so older servers that
          // don't know about circles behave identically.
          circleId: selectedCircleId ?? undefined,
          content: content.trim() || undefined,
          type,
          typeData: { title: albumTitle.trim(), ...(uploadedUrls[0] ? { coverPhotoUrl: uploadedUrls[0] } : {}) },
          uploadedAssetUrls: [],
        })
        if (uploadedUrls.length > 0) {
          await addAlbumPhotos(post.id, { photoUrls: uploadedUrls })
        }
        return post
      }

      if (type === 'GIFT_LIST') {
        return createPost({
          groupId: primaryGroupId,
          content: content.trim() || undefined,
          type,
          typeData: {
            title: giftTitle.trim(),
            occasionDate: giftDate || null,
            participantUserIds: giftParticipants,
            drawEnabled: giftDrawEnabled,
            budget: giftBudget.trim() || null,
          },
          uploadedAssetUrls: [],
        })
      }

      // previewUrl is a JPEG still even for a video, so videos attach their
      // original rendition instead (mirrors mobile's MediaPickerModal).
      const mediaUrls = mediaAssets.map((a) => (a.type === 'VIDEO' ? a.originalUrl : a.previewUrl))
      return createPost({
        groupId: primaryGroupId,
        // Omit groupIds entirely for a single group so older servers that
        // don't know about cross-posting behave identically.
        groupIds: selectedGroupIds.length > 1 ? selectedGroupIds : undefined,
        // Omitted entirely for a whole-family post, so older servers that
        // don't know about circles behave identically.
        circleId: selectedCircleId ?? undefined,
        content: content.trim() || undefined,
        type,
        // Poll options only — no closesAt UI in v1 (API-only, backend default).
        typeData:
          type === 'POLL'
            ? { options: nonEmptyPollOptions.map((text) => ({ text })) }
            : type === 'EVENT'
              ? {
                  startsAt: localInputToIso(event.startsAt),
                  endsAt: event.endsAt ? localInputToIso(event.endsAt) : undefined,
                  location: event.location.trim() || undefined,
                  rsvpDeadline: event.rsvpDeadline ? localInputToIso(event.rsvpDeadline) : undefined,
                }
              : undefined,
        uploadedAssetUrls: [...uploadedUrls, ...mediaUrls],
      })
    },
    onMutate: () => draftController.setField('publishing', true),
    onSettled: () => draftController.setField('publishing', false),
    onSuccess: () => {
      draftController.clear()
      queryClient.invalidateQueries({ queryKey: ['posts'] })
      queryClient.invalidateQueries({ queryKey: ['gift-lists'] })
      onClose()
    },
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (canSubmit) submitMutation.mutate()
  }

  function toggleGroup(id: string) {
    setSelectedGroupIds((prev) =>
      unavailableAudience ? [id] : prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]
    )
    setGiftParticipants([])
    // A circle belongs to one family, so any previous choice stops being
    // valid the moment the family selection moves.
    setSelectedCircleId(null)
  }

  function addShared(shares: PersonalImmichShare[]) {
    limits.setError(addSharedFiles(draftController, shares, limits.maxAttachments) ? limits.tooMany() : null)
  }

  function mergeSessionMedia(incoming: UploadSessionMedia[] = []) {
    setSessionMedia((prev) => {
      const merged = new Map(prev.map((item) => [item.url, item]))
      for (const item of incoming) {
        // A late older response must not downgrade an already confirmed pair.
        if (merged.get(item.url)?.kind === 'livePhoto' && item.kind !== 'livePhoto') continue
        merged.set(item.url, item)
      }
      return [...merged.values()].filter(
        (item) =>
          !excludedKeys.current.has(uploadKey(item.url) ?? '') &&
          !excludedKeys.current.has(uploadKey(item.videoUrl ?? '') ?? '')
      )
    })
  }

  async function removeFromSession(urls: string[]) {
    for (const url of urls) {
      const key = uploadKey(url)
      if (key) excludedKeys.current.add(key)
    }
    if (!excludedKeys.current.size) return
    setPendingRequests((count) => count + 1)
    try {
      const response = await uploadFilesInSession([], uploadSessionId, [...excludedKeys.current])
      mergeSessionMedia(response.sessionMedia)
    } catch {
      setUploadError(true)
    } finally {
      setPendingRequests((count) => count - 1)
    }
  }

  async function addFiles(list: FileList | null) {
    if (!list || publishing) return
    const accepted = await limits.screen(Array.from(list), attachmentCount)
    const batch = accepted.map((file) => {
      const previewUrl = URL.createObjectURL(file)
      return { id: draftController.allocateAttachmentId(), file, previewUrl }
    })
    if (!batch.length) return
    setUploadError(false)
    setFiles((prev) => [...prev, ...batch])
    setPendingRequests((count) => count + batch.length)
    await Promise.all(
      batch.map(async (attachment) => {
        try {
          const response = await uploadFilesInSession([attachment.file], uploadSessionId, [...excludedKeys.current])
          const url = response.urls[0]
          if (!url) throw new Error('Incomplete upload response')
          if (removedAttachments.current.has(attachment.id)) {
            await removeFromSession([url])
            return
          }
          mergeSessionMedia(response.sessionMedia)
          setFiles((prev) =>
            prev.map((item) =>
              item.id === attachment.id
                ? { ...item, url, file: { name: item.file.name, type: item.file.type }, previewUrl: '' }
                : item
            )
          )
        } catch {
          setFiles((prev) => prev.filter((item) => item.id !== attachment.id))
          setUploadError(true)
        } finally {
          setPendingRequests((count) => count - 1)
        }
      })
    )
  }

  function removeFile(item: Attachment) {
    const ids = new Set([item.id, ...(item.motionId !== undefined ? [item.motionId] : [])])
    ids.forEach((id) => removedAttachments.current.add(id))
    const removed = files.filter((file) => ids.has(file.id))
    setFiles((prev) => prev.filter((file) => !ids.has(file.id)))
    if (removed.every((file) => file.shared)) return
    void removeFromSession(removed.flatMap((file) => (file.url && !file.shared ? [file.url] : [])))
  }

  function updatePollOption(index: number, value: string) {
    setPollOptions((prev) => prev.map((o, i) => (i === index ? value : o)))
  }

  function addPollOption() {
    setPollOptions((prev) => (prev.length < 10 ? [...prev, ''] : prev))
  }

  function removePollOption(index: number) {
    setPollOptions((prev) => (prev.length > 2 ? prev.filter((_, i) => i !== index) : prev))
  }

  const canSubmit =
    selectedGroupIds.length > 0 &&
    !unavailableAudience &&
    (!selectedCircleId || circlesQuery.isSuccess) &&
    // The chosen type must be allowed by every selected group; an empty
    // intersection therefore blocks submitting entirely.
    offeredTypes.includes(type) &&
    !publishing &&
    (type === 'TRIP'
      ? trip.title.trim().length > 0 &&
        validTripDate(trip.startDate) &&
        (!trip.endDate || (validTripDate(trip.endDate) && trip.endDate >= trip.startDate)) &&
        (trip.travelerIds.length === 0 ||
          (travelers.loaded &&
            !travelers.isError &&
            trip.travelerIds.every((id) => travelers.members.some((member) => member.id === id))))
      : !uploading &&
        (type === 'POLL'
          ? content.trim().length > 0 && nonEmptyPollOptions.length >= 2
          : type === 'EVENT'
            ? content.trim().length > 0 && validEventDraft(event)
            : type === 'ALBUM'
              ? albumTitle.trim().length > 0
              : type === 'GIFT_LIST'
                ? giftTitle.trim().length > 0
                : content.trim().length > 0 || files.length > 0 || mediaAssets.length > 0))

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal>
      <form className="modal-card" ref={formRef} tabIndex={-1} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2 className="modal-title">{t('newPost.title')}</h2>

        {(groups.length > 1 || selectedGroupIds.length !== 1 || unavailableAudience) && (
          <div className="field">
            <span className="field-label">{t('newPost.group')}</span>
            <div className="group-select-chips" role="group" aria-label={t('newPost.group')}>
              {groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  className={`filter-chip${selectedGroupIds.includes(group.id) ? ' filter-chip-active' : ''}`}
                  onClick={() => toggleGroup(group.id)}
                  aria-pressed={selectedGroupIds.includes(group.id)}
                >
                  {group.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {unavailableAudience && (
          <div className="modal-error" role="alert">
            {t('newPost.draftAudienceChanged')}
          </div>
        )}

        {circles.length > 0 && type !== 'GIFT_LIST' && (
          <div className="field">
            <span className="field-label">{t('newPost.audience')}</span>
            <span className="field-hint">{t('newPost.audienceHint')}</span>
            <div className="group-select-chips" role="radiogroup" aria-label={t('newPost.audience')}>
              <button
                type="button"
                role="radio"
                aria-checked={selectedCircleId === null}
                className={`filter-chip${selectedCircleId === null ? ' filter-chip-active' : ''}`}
                onClick={() => setSelectedCircleId(null)}
              >
                {t('newPost.audienceEveryone')}
              </button>
              {circles.map((circle) => (
                <button
                  key={circle.id}
                  type="button"
                  role="radio"
                  aria-checked={selectedCircleId === circle.id}
                  className={`filter-chip filter-chip-circle${
                    selectedCircleId === circle.id ? ' filter-chip-active' : ''
                  }`}
                  onClick={() => setSelectedCircleId(circle.id)}
                >
                  <Icon name="users" size={13} strokeWidth={2} />
                  {circle.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {offeredTypes.length > 0 ? (
          <CustomSelect
            label={t('newPost.typeLabel')}
            value={type}
            onChange={setType}
            options={offeredTypes.map((value) => ({
              value,
              label: t(
                `newPost.type${{ UPDATE: 'Update', MILESTONE: 'Milestone', POLL: 'Poll', EVENT: 'Event', TRIP: 'Trip', ALBUM: 'Album', GIFT_LIST: 'GiftList' }[value]}`
              ),
              description: t(`newPost.typeDescriptions.${value}`),
              icon: (
                <Icon
                  name={
                    (
                      {
                        UPDATE: 'edit-3',
                        MILESTONE: 'gift',
                        POLL: 'bar-chart-2',
                        EVENT: 'calendar',
                        TRIP: 'briefcase',
                        ALBUM: 'image',
                        GIFT_LIST: 'gift',
                      } as const
                    )[value]
                  }
                  size={20}
                />
              ),
              iconStyle: {
                color:
                  value === 'UPDATE'
                    ? 'var(--fam-accent)'
                    : value === 'MILESTONE'
                      ? 'var(--fam-milestone-text)'
                      : value === 'TRIP'
                        ? 'var(--fam-trip-dark)'
                        : 'var(--fam-primary)',
                background:
                  value === 'UPDATE'
                    ? 'var(--fam-update-bg)'
                    : value === 'MILESTONE'
                      ? 'var(--fam-milestone-bg)'
                      : value === 'TRIP'
                        ? 'var(--fam-trip-tint)'
                        : 'var(--fam-primary-tint)',
              },
            }))}
          />
        ) : (
          <div className="modal-error">{t('newPost.noAllowedTypes')}</div>
        )}

        {type === 'TRIP' && (
          <TripComposerFields
            trip={trip}
            setTrip={setTrip}
            members={travelers.members}
            loaded={travelers.loaded}
            isError={travelers.isError}
            retry={travelers.retry}
            selfId={selfId}
          />
        )}

        {type === 'ALBUM' && offeredTypes.includes('ALBUM') && (
          <input
            className="field-input album-title-input"
            type="text"
            value={albumTitle}
            onChange={(e) => setAlbumTitle(e.target.value)}
            placeholder={t('newPost.albumTitlePlaceholder')}
            maxLength={120}
            autoFocus
          />
        )}

        {type === 'GIFT_LIST' && offeredTypes.includes('GIFT_LIST') && (
          <>
            <input
              className="field-input album-title-input"
              type="text"
              value={giftTitle}
              onChange={(e) => setGiftTitle(e.target.value)}
              placeholder={t('newPost.giftListTitlePlaceholder')}
              maxLength={120}
              autoFocus
            />
            <label className="field">
              <span className="field-label">{t('giftList.occasionDate')}</span>
              <input
                className="field-input"
                type="date"
                value={giftDate}
                onChange={(e) => setGiftDate(e.target.value)}
              />
            </label>
            <div className="field">
              <span className="field-label">{t('giftList.participants')}</span>
              <span className="field-hint">{t('newPost.giftListParticipantsHint')}</span>
              <GiftListParticipantPicker
                groupId={primaryGroupId}
                selfId={selfId}
                selected={giftParticipants}
                onChange={setGiftParticipants}
              />
            </div>
            <label className="gift-draw-toggle">
              <span className="field-label">{t('giftList.drawEnabled')}</span>
              <Switch checked={giftDrawEnabled} onCheckedChange={setGiftDrawEnabled} />
            </label>
            {giftDrawEnabled && (
              <label className="field">
                <span className="field-label">{t('giftList.budget')}</span>
                <input
                  className="field-input"
                  value={giftBudget}
                  onChange={(e) => setGiftBudget(e.target.value)}
                  placeholder={t('giftList.budgetPlaceholder')}
                  maxLength={40}
                />
              </label>
            )}
          </>
        )}

        {type !== 'TRIP' && (
          <textarea
            className="modal-textarea"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={
              type === 'MILESTONE'
                ? t('newPost.milestonePlaceholder')
                : type === 'POLL'
                  ? t('newPost.pollPlaceholder')
                  : type === 'EVENT'
                    ? t('newPost.eventPlaceholder')
                    : type === 'ALBUM'
                      ? t('newPost.albumDescriptionPlaceholder')
                      : type === 'GIFT_LIST'
                        ? t('newPost.giftListDescriptionPlaceholder')
                        : t('newPost.placeholder')
            }
            rows={type === 'UPDATE' ? 5 : 2}
            maxLength={5000}
            autoFocus={type !== 'ALBUM' && type !== 'GIFT_LIST'}
          />
        )}

        {type === 'EVENT' && offeredTypes.includes('EVENT') && (
          <EventComposerFields event={event} setEvent={setEvent} />
        )}

        {type === 'POLL' && offeredTypes.includes('POLL') && (
          <div className="poll-options-editor" role="group" aria-label={t('newPost.typePoll')}>
            {pollOptions.map((option, i) => (
              <div key={i} className="poll-option-input-row">
                <input
                  className="field-input poll-option-input"
                  type="text"
                  value={option}
                  onChange={(e) => updatePollOption(i, e.target.value)}
                  placeholder={t('newPost.pollOptionPlaceholder', { number: i + 1 })}
                  maxLength={100}
                />
                {pollOptions.length > 2 && (
                  <button
                    type="button"
                    className="poll-option-remove"
                    onClick={() => removePollOption(i)}
                    aria-label={t('newPost.removeOption')}
                  >
                    <Icon name="x" size={16} strokeWidth={2.5} />
                  </button>
                )}
              </div>
            ))}
            {pollOptions.length < 10 && (
              <button type="button" className="btn btn-secondary poll-add-option" onClick={addPollOption}>
                {t('newPost.addOption')}
              </button>
            )}
          </div>
        )}

        {type !== 'TRIP' && (files.length > 0 || mediaAssets.length > 0) && (
          <div className="photo-previews">
            {displayFiles.map((attachment) => {
              return (
                <div key={attachment.id} className="photo-preview">
                  <ComposerUploadPreview
                    item={attachment}
                    livePhoto={
                      !!attachment.motionFile ||
                      sessionMedia.some((media) => media.kind === 'livePhoto' && media.url === attachment.url)
                    }
                    pending={attachment.pending}
                  />
                  <button
                    type="button"
                    className="photo-preview-remove"
                    onClick={() => removeFile(attachment)}
                    disabled={publishing}
                    aria-label={t('newPost.removePhoto')}
                  >
                    <Icon name="x" size={14} strokeWidth={2.5} />
                  </button>
                </div>
              )
            })}
            {mediaAssets.map((asset) => (
              <div key={asset.assetId} className="photo-preview">
                <ShimmerImage src={getUploadUrl(asset.thumbnailUrl)} />
                {asset.type === 'VIDEO' && (
                  <span className="photo-preview-kind" aria-label={t('media.video')}>
                    <Icon name="play" size={15} />
                  </span>
                )}
                <button
                  type="button"
                  className="photo-preview-remove"
                  onClick={() => setMediaAssets(mediaAssets.filter((a) => a.assetId !== asset.assetId))}
                  aria-label={t('newPost.removePhoto')}
                >
                  <Icon name="x" size={14} strokeWidth={2.5} />
                </button>
              </div>
            ))}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/mp4,video/quicktime,video/webm"
          multiple
          hidden
          onChange={(e) => addFiles(e.target.files)}
        />
        {type !== 'GIFT_LIST' && type !== 'TRIP' && (
          <div className="attach-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={publishing || attachmentCount >= limits.maxAttachments}
              onClick={() => {
                // Clear before opening the picker, so the same file can be
                // re-picked after removal. Clearing in the change handler
                // instead races Chromium's input+change event pair: the first
                // handler run wipes the value (which resets the FileList) and
                // the second run reads an empty list, silently dropping the
                // picked photos. Firefox only fires one event, which is why
                // the old code worked there.
                if (fileInputRef.current) fileInputRef.current.value = ''
                fileInputRef.current?.click()
              }}
            >
              <Icon name="image" size={18} />
              {t('newPost.addPhotos')}
            </button>
            <MyImmichPickerButton
              max={limits.maxAttachments - attachmentCount}
              disabled={publishing}
              attached={files.flatMap((file) => (file.assetId ? [file.assetId] : []))}
              onShared={addShared}
            />
            {hasLinkedAlbums && type !== 'ALBUM' && (
              <button type="button" className="btn btn-secondary" onClick={() => setMediaPickerOpen(true)}>
                <Icon name="disc" size={18} />
                {t('newPost.addFromAlbums')}
              </button>
            )}
          </div>
        )}

        {limits.error && (
          <div className="modal-error" role="alert">
            {limits.error}
          </div>
        )}

        {uploadError && (
          <div className="modal-error" role="alert">
            {t('newPost.uploadFailed')}
          </div>
        )}

        {submitMutation.isError && <div className="modal-error">{t('newPost.failed')}</div>}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            {publishing ? t('common.loading') : t('newPost.submit')}
          </button>
        </div>
      </form>

      {mediaPickerOpen && (
        <MediaPickerModal
          groupId={primaryGroupId}
          onConfirm={(assets) => {
            // Merge without duplicating an asset that was already picked.
            const added = assets.filter((a) => !mediaAssets.some((p) => p.assetId === a.assetId))
            const room = Math.max(0, limits.maxAttachments - attachmentCount)
            limits.setError(added.length > room ? limits.tooMany() : null)
            setMediaAssets([...mediaAssets, ...added.slice(0, room)])
            setMediaPickerOpen(false)
          }}
          onClose={() => setMediaPickerOpen(false)}
        />
      )}
    </div>
  )
}
