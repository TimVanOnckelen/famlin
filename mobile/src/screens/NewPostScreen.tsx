import React, { useState } from 'react'
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Alert,
  Image,
  ActivityIndicator,
  Switch,
} from 'react-native'
import { KeyboardAwareScrollView } from '@/components/KeyboardAware'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as ImagePicker from 'expo-image-picker'
import { useVideoPlayer, VideoView } from 'expo-video'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Icon, IconName } from '@/components/Icon'
import { DateField } from '@/components/DateField'
import { DateTimeField } from '@/components/DateTimeField'
import { Avatar } from '@/components/Avatar'
import { Group, PostType } from '@/types'
import { fetchGroups, fetchMyCircles, createPost, addAlbumPhotos, getGroupMediaAlbums } from '@famlin/api-client'
import { useAuthStore } from '@/stores/authStore'
import { GiftListParticipantPicker } from '@/components/GiftListParticipantPicker'
import { getUploadUrl } from '@/api/uploads'
import { isVideoUrl } from '@/utils/media'
import { usePickAndUploadMedia } from '@/hooks/usePickAndUploadMedia'
import { UploadProgressOverlay } from '@/components/UploadProgressOverlay'
import { LocationPickerModal, PickedLocation } from '@/components/LocationPickerModal'
import { MediaPickerModal } from '@/components/MediaPickerModal'
import { PersonalImmichSharePicker } from '@/components/PersonalImmichPicker'
import { usePersonalImmich } from '@/hooks/usePersonalImmich'
import { TravelerPickerModal } from '@/components/TravelerPickerModal'
import {
  buildGroupSelectionPayload,
  toggleGroupSelection,
  resolveOfferedPostTypes,
  reconcilePostTypeSelection,
} from '@/utils/newPost'
import { EMPTY_EVENT_DRAFT, EventDraft, buildEventTypeData, validEventDraft, withEventStart } from '@/utils/event'
import { useGroupMembersIntersection } from '@/hooks/useGroupMembersIntersection'
import { useServerFeatureSupport, useServerInfo, useServerLimits } from '@/hooks/useServerInfo'
import { rememberNotFound, retryUnlessNotFound } from '@/utils/serverFeatures'
import { usePendingShareStore, PendingShare } from '@/stores/pendingShareStore'
import { canQueuePostType, isNetworkError, useOutboxStore } from '@/stores/outboxStore'
import type { CreatePostBody } from '@famlin/api-client'
import { fitSharedItems } from '@/utils/sharedMedia'
import { Button } from '@/components/style/Button'

const MILESTONE_TAG_KEYS = ['birthday', 'birth', 'anniversary', 'graduation'] as const
// Feather names, not emoji — same reasoning as POST_TYPE_ICON below. The chip
// label itself is what gets stored as Post.milestoneTag, so it stays plain
// text and the icon is purely the chip's own decoration.
const MILESTONE_TAG_ICON: Record<string, IconName> = {
  birthday: 'gift',
  birth: 'star',
  anniversary: 'heart',
  graduation: 'award',
  custom: 'edit-3',
}
const POST_TYPES = ['UPDATE', 'MILESTONE', 'POLL', 'EVENT', 'TRIP', 'ALBUM', 'GIFT_LIST'] as const
const MIN_POLL_OPTIONS = 2
const MAX_POLL_OPTIONS = 10
// 'YYYY-MM-DD' — matches the backend contract's typeData.startDate/endDate
// shape exactly (no time component).
const TRIP_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

// Icon/accent used by the "what do you want to share?" type-chooser step.
// Feather names, not emoji: an emoji is drawn by the platform's own font, so
// the same chooser looks different on iOS, Android and web — see Icon.tsx.
const POST_TYPE_ICON: Record<string, IconName> = {
  UPDATE: 'edit-3',
  MILESTONE: 'gift',
  POLL: 'bar-chart-2',
  EVENT: 'calendar',
  TRIP: 'briefcase',
  ALBUM: 'image',
  GIFT_LIST: 'gift',
}
const POST_TYPE_ICON_COLOR: Record<string, string> = {
  UPDATE: colors.accent,
  MILESTONE: colors.milestoneText,
  POLL: colors.primary,
  EVENT: colors.primary,
  TRIP: colors.trip,
  ALBUM: colors.primary,
  GIFT_LIST: colors.primary,
}
const POST_TYPE_ICON_BG: Record<string, string> = {
  UPDATE: colors.updateBg,
  MILESTONE: colors.milestoneBg,
  POLL: colors.primaryTint,
  EVENT: colors.primaryTint,
  TRIP: colors.tripTint,
  ALBUM: colors.primaryTint,
  GIFT_LIST: colors.primaryTint,
}

// Colors for the swappable type chip at the top of the compose step — one
// palette per type, echoing the type-chooser row it was picked from.
const POST_TYPE_CHIP_STYLE: Record<string, { bg: string; border: string; iconBg: string; text: string }> = {
  UPDATE: { bg: colors.updateBg, border: colors.updateBorder, iconBg: colors.accent, text: colors.updateText },
  MILESTONE: {
    bg: colors.milestoneBg,
    border: colors.milestoneDivider,
    iconBg: colors.milestone,
    text: colors.milestoneText,
  },
  POLL: { bg: colors.primaryTint, border: colors.primaryBorder, iconBg: colors.primary, text: colors.primaryDark },
  EVENT: { bg: colors.primaryTint, border: colors.primaryBorder, iconBg: colors.primary, text: colors.primaryDark },
  TRIP: { bg: colors.tripTint, border: colors.tripBorder, iconBg: colors.trip, text: colors.tripDark },
  ALBUM: { bg: colors.primaryTint, border: colors.primaryBorder, iconBg: colors.primary, text: colors.primaryDark },
  GIFT_LIST: { bg: colors.primaryTint, border: colors.primaryBorder, iconBg: colors.primary, text: colors.primaryDark },
}

function MutedVideoThumb({ uri, style }: { uri: string; style: any }) {
  const player = useVideoPlayer({ uri }, (p) => {
    p.muted = true
  })

  return <VideoView player={player} style={style} contentFit="cover" nativeControls={false} />
}

export function NewPostScreen() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  // Already uploaded media to start with (shared from the Photos tab's My Immich).
  const attachedUrls: string[] | undefined = useRoute<any>().params?.attachedUrls
  const [content, setContent] = useState('')
  const [postType, setPostType] = useState<PostType>('UPDATE')
  // Which post type to share is chosen up front, on its own step, before the
  // rest of the composer (content, media, type-specific fields) is shown.
  const [composerStep, setComposerStep] = useState<'type' | 'compose'>(attachedUrls ? 'compose' : 'type')
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [isCustomTag, setIsCustomTag] = useState(false)
  const [customTagText, setCustomTagText] = useState('')
  // Poll composer state: option text inputs, starting at the minimum of 2.
  // Only non-empty ones are sent (see createPostMutation below).
  const [pollOptions, setPollOptions] = useState<string[]>(['', ''])
  // Event composer state: the title is the post's content, the times are
  // local wall-clock strings until the post is sent (see utils/event.ts).
  const [eventDraft, setEventDraft] = useState<EventDraft>(EMPTY_EVENT_DRAFT)
  // Trip calendar dates use the API's YYYY-MM-DD format.
  const [tripTitle, setTripTitle] = useState('')
  const [tripDestination, setTripDestination] = useState('')
  const [tripStartDate, setTripStartDate] = useState('')
  const [tripEndDate, setTripEndDate] = useState('')
  const [tripCoverPhotoUrl, setTripCoverPhotoUrl] = useState<string | null>(null)
  // Co-travelers: group members (besides the author) who may also check in.
  const [tripTravelerIds, setTripTravelerIds] = useState<string[]>([])
  const [showTravelerPicker, setShowTravelerPicker] = useState(false)
  // Album composer state: the album's title lives in typeData; content stays
  // an optional description. Initial photos (uploadedAssetUrls) are seeded as
  // the author's first contribution after the album is created.
  const [albumTitle, setAlbumTitle] = useState('')
  const isMilestone = postType === 'MILESTONE'
  // Multi-select: which groups this post goes to. The first entry is the
  // "primary" group (also what the media/album picker is scoped to); more
  // than one selected turns the submit into a cross-post. At least one is
  // always required — see toggleGroupSelection.
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([])
  // Audience: null = the whole family, otherwise one Circle within the single
  // selected family. Circles and cross-posting are mutually exclusive (a
  // Circle belongs to exactly one group), so this resets whenever the family
  // selection moves.
  const [selectedCircleId, setSelectedCircleId] = useState<string | null>(null)
  const [uploadedAssetUrls, setUploadedAssetUrls] = useState<string[]>(attachedUrls ?? [])
  const [pendingAssets, setPendingAssets] = useState<{ uri: string; isVideo: boolean; uploadIndex: number }[]>([])
  // Photos/videos whose upload failed for lack of a connection: kept on the
  // device and uploaded with the post once it's back (stores/outboxStore.ts).
  const [offlineFiles, setOfflineFiles] = useState<{ uri: string; name: string; type: string }[]>([])
  // Uploads still running, by their index in the current pick: tapping Post
  // before they finish hands them, with the post, to the outbox (issue:
  // posting shouldn't wait for uploads), which creates the post once they're in.
  const runningUploads = React.useRef(
    new Map<number, { file: { uri: string; name: string; type: string }; url: Promise<string> }>()
  )
  const serverUrl = useAuthStore((state) => state.serverUrl)
  const [location, setLocation] = useState<PickedLocation | null>(null)
  const [showLocationPicker, setShowLocationPicker] = useState(false)
  const [showMediaPicker, setShowMediaPicker] = useState(false)
  const [showMyImmich, setShowMyImmich] = useState(false)
  const myImmich = usePersonalImmich()

  const { data: groups } = useQuery<Group[], Error>({
    queryKey: ['groups'],
    queryFn: fetchGroups,
  })

  // The linked-album media picker targets a single group — when several are
  // selected, drive it from the first one chosen.
  const primaryGroupId = selectedGroupIds[0] ?? null

  // The audience picker offers only circles the author is in — which is all
  // the server ever returns, and all they're allowed to post to. Offered only
  // for a single-family post: cross-posting to several families can't be
  // narrowed to a circle.
  const canChooseCircle = selectedGroupIds.length === 1
  const circlesSupport = useServerFeatureSupport('circles')
  const limits = useServerLimits()
  const { data: circlesData } = useQuery({
    queryKey: ['circles', primaryGroupId],
    queryFn: rememberNotFound('circles', () => fetchMyCircles(primaryGroupId!)),
    // A server without circles (issue #380) gets no audience picker: never
    // asked when it says so, and a 404 from an older one leaves it empty.
    enabled: !!primaryGroupId && canChooseCircle && circlesSupport !== 'unsupported',
    retry: retryUnlessNotFound,
  })
  const circles = canChooseCircle ? (circlesData ?? []) : []

  const { data: mediaAlbums, isError: mediaAlbumsErrored } = useQuery({
    queryKey: ['media-albums', primaryGroupId],
    queryFn: () => getGroupMediaAlbums(primaryGroupId!),
    enabled: !!primaryGroupId,
  })

  React.useEffect(() => {
    if (groups && groups.length > 0 && selectedGroupIds.length === 0) {
      setSelectedGroupIds([groups[0].id])
    }
  }, [groups])

  // Only the post types EVERY selected target group allows are offered —
  // the server enforces each group's allowedPostTypes on POST /api/posts,
  // so the segmented control must not offer a type a target group rejects.
  // An empty intersection (possible when cross-posting to groups with
  // disjoint allow-lists) disables submit with a notice instead.
  // A gift list's participants come from one family, so it's only offered
  // for a single-family post. An older server's resolved allowedPostTypes
  // never lists GIFT_LIST anyway; the feature check is a second guard for a
  // server that says it lacks gift lists.
  const giftListsSupport = useServerFeatureSupport('giftLists')
  const offeredPostTypes = resolveOfferedPostTypes(POST_TYPES, groups, selectedGroupIds).filter(
    (type) => type !== 'GIFT_LIST' || (selectedGroupIds.length === 1 && giftListsSupport !== 'unsupported')
  )
  const noOfferedPostTypes = offeredPostTypes.length === 0

  // When the group selection changes and the current type is no longer
  // offered, snap to the first offered type (UPDATE in practice).
  React.useEffect(() => {
    const reconciled = reconcilePostTypeSelection(postType, offeredPostTypes)
    if (reconciled !== null && reconciled !== postType) {
      setPostType(reconciled)
    }
  }, [offeredPostTypes.join(','), postType])

  const nonEmptyPollOptions = pollOptions.map((option) => option.trim()).filter((option) => option.length > 0)
  const isTrip = postType === 'TRIP'
  const isAlbum = postType === 'ALBUM'
  const isGiftList = postType === 'GIFT_LIST'
  const isEvent = postType === 'EVENT'
  // GIFT_LIST (issue #307): title + settings in typeData; content stays an
  // optional description.
  const [giftTitle, setGiftTitle] = useState('')
  const [giftDate, setGiftDate] = useState('')
  const [giftParticipants, setGiftParticipants] = useState<string[]>([])
  const [giftDrawEnabled, setGiftDrawEnabled] = useState(false)
  const [giftBudget, setGiftBudget] = useState('')
  const giftDateValid = giftDate.length === 0 || TRIP_DATE_REGEX.test(giftDate)

  // Valid trip co-travelers = members of EVERY selected group (the server
  // enforces this per target group on a cross-posted trip). Shares the
  // ['groupMembers', ...] caches with the picker modal.
  const { members: travelerCandidates, loaded: travelerCandidatesLoaded } = useGroupMembersIntersection(
    selectedGroupIds,
    isTrip
  )
  const travelerCandidateIdsKey = travelerCandidates.map((member) => member.id).join(',')

  // When the group selection changes, previously picked co-travelers may no
  // longer be in the intersection — drop them (only once every member list
  // has loaded, so an in-flight fetch can't wrongly clear the selection).
  React.useEffect(() => {
    if (!isTrip || !travelerCandidatesLoaded) return
    setTripTravelerIds((prev) => {
      const next = prev.filter((id) => travelerCandidates.some((member) => member.id === id))
      return next.length === prev.length ? prev : next
    })
  }, [isTrip, travelerCandidatesLoaded, travelerCandidateIdsKey])
  const tripStartDateValid = TRIP_DATE_REGEX.test(tripStartDate)
  const tripEndDateValid =
    tripEndDate.length === 0 || (TRIP_DATE_REGEX.test(tripEndDate) && tripEndDate >= tripStartDate)

  const createPostMutation = useMutation({
    mutationFn: async () => {
      if (selectedGroupIds.length === 0) throw new Error(t('newPost.alerts.noGroupSelected'))
      // Photos kept for later only travel with post types the outbox can send.
      if (offlineFiles.length > 0 && !canQueuePostType(postType)) throw new Error(t('outbox.typeNeedsConnection'))

      // ALBUM: create an empty album (title in typeData, first uploaded photo
      // as the cover), then seed the uploaded photos as the author's first
      // contribution — album photos are stored as contribution comments, not
      // on Post.uploadedAssetUrls. Only /uploads/ paths can seed a
      // contribution (the addPhotos interaction rejects media-proxy URLs).
      if (isAlbum) {
        const seedPhotoUrls = uploadedAssetUrls.filter((url) => url.startsWith('/uploads/'))
        const album = await createPost({
          ...buildGroupSelectionPayload(selectedGroupIds),
          // Omitted entirely for a whole-family post, so older servers that
          // don't know about circles behave identically.
          circleId: selectedCircleId ?? undefined,
          content: content.trim() || undefined,
          type: postType,
          typeData: { title: albumTitle.trim(), coverPhotoUrl: seedPhotoUrls[0] || undefined },
          uploadedAssetUrls: [],
        })
        if (seedPhotoUrls.length > 0) {
          await addAlbumPhotos(album.id, { photoUrls: seedPhotoUrls })
        }
        return album
      }

      if (isGiftList) {
        return createPost({
          ...buildGroupSelectionPayload(selectedGroupIds),
          content: content.trim() || undefined,
          type: postType,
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

      const payload: CreatePostBody = {
        ...buildGroupSelectionPayload(selectedGroupIds),
        // Omitted entirely for a whole-family post, so older servers that
        // don't know about circles behave identically.
        circleId: selectedCircleId ?? undefined,
        content: isTrip ? undefined : content,
        type: postType,
        milestoneTag: isMilestone
          ? isCustomTag
            ? customTagText.trim() || undefined
            : (selectedTag ?? undefined)
          : undefined,
        typeData: isTrip
          ? {
              title: tripTitle.trim(),
              destination: tripDestination.trim() || undefined,
              startDate: tripStartDate,
              endDate: tripEndDate || undefined,
              coverPhotoUrl: tripCoverPhotoUrl || undefined,
              travelerUserIds: tripTravelerIds.length > 0 ? tripTravelerIds : undefined,
            }
          : postType === 'POLL'
            ? { options: nonEmptyPollOptions.map((text) => ({ text })) }
            : isEvent
              ? buildEventTypeData(eventDraft)
              : undefined,
        uploadedAssetUrls: isTrip ? [] : uploadedAssetUrls,
        latitude: isTrip ? undefined : location?.latitude,
        longitude: isTrip ? undefined : location?.longitude,
        locationName: isTrip ? undefined : location?.locationName,
      }

      // Offline (a photo that couldn't upload, or no connection now): keep
      // the post in the outbox instead of failing it.
      const queueable = canQueuePostType(postType) && !!serverUrl && !!user
      const queue = async () => {
        await useOutboxStore
          .getState()
          .enqueue({ serverUrl: serverUrl!, userId: user!.id, payload, files: offlineFiles })
        return { queued: true as const }
      }
      if (queueable && offlineFiles.length > 0 && pendingAssets.length === 0) return queue()
      // Photos still uploading: let the outbox finish them and create the
      // post, so the author doesn't have to wait here.
      const stillUploading = pendingAssets.flatMap((asset) => {
        const running = runningUploads.current.get(asset.uploadIndex)
        return running ? [{ ...running.file, upload: running.url }] : []
      })
      if (queueable && (stillUploading.length > 0 || offlineFiles.length > 0)) {
        await useOutboxStore.getState().enqueue({
          serverUrl: serverUrl!,
          userId: user!.id,
          payload,
          files: [...offlineFiles, ...stillUploading],
        })
        return { queued: true as const, background: stillUploading.length > 0 }
      }
      try {
        return await createPost(payload)
      } catch (err) {
        if (queueable && isNetworkError(err)) return queue()
        throw err
      }
    },
    onSuccess: (result) => {
      if (result && 'queued' in result) {
        // Uploading in the background shows its progress above the feed;
        // only the offline case needs explaining.
        if (!('background' in result && result.background)) {
          Alert.alert(t('outbox.queuedTitle'), t('outbox.queuedMessage'))
        }
        // Maybe the connection is already back.
        useOutboxStore
          .getState()
          .drain({ serverUrl: serverUrl!, userId: user!.id })
          .catch(() => {})
        navigation.goBack()
        return
      }
      queryClient.invalidateQueries({ queryKey: ['posts'] })
      queryClient.invalidateQueries({ queryKey: ['gift-lists'] })
      navigation.goBack()
    },
    onError: (err: any) => {
      Alert.alert(t('common.error'), err.response?.data?.error || err.message || t('newPost.alerts.postFailed'))
    },
  })

  const canSubmit =
    selectedGroupIds.length > 0 &&
    !noOfferedPostTypes &&
    offeredPostTypes.includes(postType) &&
    (isTrip
      ? tripTitle.trim().length > 0 && tripStartDateValid && tripEndDateValid
      : isAlbum
        ? albumTitle.trim().length > 0
        : isGiftList
          ? giftTitle.trim().length > 0 && giftDateValid
          : postType === 'POLL'
            ? content.trim().length > 0 && nonEmptyPollOptions.length >= MIN_POLL_OPTIONS
            : isEvent
              ? content.trim().length > 0 && validEventDraft(eventDraft)
              : content.trim().length > 0 ||
                uploadedAssetUrls.length > 0 ||
                offlineFiles.length > 0 ||
                pendingAssets.length > 0)

  function addPollOption() {
    setPollOptions((prev) => (prev.length >= MAX_POLL_OPTIONS ? prev : [...prev, '']))
  }

  function removePollOption(index: number) {
    setPollOptions((prev) => (prev.length <= MIN_POLL_OPTIONS ? prev : prev.filter((_, i) => i !== index)))
  }

  function updatePollOption(index: number, text: string) {
    setPollOptions((prev) => prev.map((option, i) => (i === index ? text : option)))
  }

  const {
    pick: pickDeviceMedia,
    upload: uploadDeviceMedia,
    uploading,
    fileProgress,
  } = usePickAndUploadMedia({
    pickerOptions: {
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      allowsMultipleSelection: true,
      selectionLimit: Math.max(1, limits.maxAttachments - uploadedAssetUrls.length - offlineFiles.length),
      quality: 0.8,
    },
    includeIndexInName: true,
    // Show the picked assets (with an uploading overlay) while the upload
    // is in flight.
    onPicked: (assets) => {
      runningUploads.current.clear()
      setPendingAssets(assets.map((asset, uploadIndex) => ({ ...asset, uploadIndex })))
    },
    onUploadStarted: (index, file, url) => runningUploads.current.set(index, { file, url }),
    onUploaded: (url) => setUploadedAssetUrls((prev) => [...prev, url]),
    onSettled: (index) => setPendingAssets((prev) => prev.filter((asset) => asset.uploadIndex !== index)),
    onError: (err) => console.error('Upload error:', err),
    // Only post types the outbox can send keep their photos for later.
    onOffline: canQueuePostType(postType) ? (file) => setOfflineFiles((prev) => [...prev, file]) : undefined,
  })

  async function pickImagesFromDevice() {
    await pickDeviceMedia()
    setPendingAssets([])
  }

  // Photos/videos shared in from the OS share sheet (issue #199) land in the
  // pending-share store; App opens this composer for them, or — when it's
  // already open — this effect simply appends them to the current draft.
  // Waits for an in-flight upload so the cap counts what it adds, and for the
  // server's limits on a cold start from a share.
  const pendingShare = usePendingShareStore((state) => state.share)
  const serverInfoLoading = useServerInfo().isLoading
  React.useEffect(() => {
    if (!pendingShare || uploading || serverInfoLoading) return
    const share = usePendingShareStore.getState().takeShare()
    if (share) attachSharedMedia(share)
  }, [pendingShare, uploading, serverInfoLoading])

  async function attachSharedMedia(share: PendingShare) {
    if (share.items.length > 0) {
      // A trip's only photo is its cover, so it has no attachment row — the
      // shared media goes on the first offered type that has one instead.
      if (postType === 'TRIP' || composerStep === 'type') {
        setPostType(offeredPostTypes.find((type) => type !== 'TRIP') ?? 'UPDATE')
      }
      setComposerStep('compose')
    }

    const { toAttach, skipped, tooLong } = fitSharedItems(uploadedAssetUrls.length, share.items, limits)
    const notices = [
      skipped > 0 && t('newPost.share.skippedOverLimit', { count: skipped, max: limits.maxAttachments }),
      share.unsupported > 0 && t('newPost.share.unsupported', { count: share.unsupported }),
      tooLong > 0 && t('newPost.share.videoTooLong', { count: tooLong, seconds: limits.maxVideoDurationSeconds }),
    ].filter(Boolean)
    if (notices.length > 0) Alert.alert(t('newPost.share.title'), notices.join('\n'))

    if (toAttach.length === 0) return
    await uploadDeviceMedia(toAttach.map((item) => ({ ...item, fromOutsidePicker: true })))
    setPendingAssets([])
  }

  function removeUploadedAsset(url: string) {
    setUploadedAssetUrls((prev) => prev.filter((u) => u !== url))
  }

  function handleMediaConfirm(urls: string[]) {
    setShowMediaPicker(false)
    setUploadedAssetUrls((prev) => [...prev, ...urls])
  }

  const myImmichRoom = limits.maxAttachments - uploadedAssetUrls.length - offlineFiles.length - pendingAssets.length
  const allAssets = uploadedAssetUrls.map((url) => ({ type: 'upload' as const, url }))

  // Trip's cover photo is a single optional image, separate from the
  // multi-photo attach flow above — reuses the same pick-then-upload hook
  // with single-selection options.
  const { pick: pickTripCoverMedia, uploading: tripCoverUploading } = usePickAndUploadMedia({
    pickerOptions: {
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsMultipleSelection: false,
      quality: 0.8,
    },
    onError: (err) => console.error('Cover photo upload error:', err),
  })

  // Post types the outbox can send may be posted while photos are still
  // uploading; the rest wait for their uploads as before.
  const canPostWhileUploading = canQueuePostType(postType) && !!serverUrl && !!user
  const postDisabled =
    !canSubmit || (uploading && !canPostWhileUploading) || tripCoverUploading || createPostMutation.isPending

  async function pickTripCoverPhoto() {
    const result = await pickTripCoverMedia()
    if (result && result.urls[0]) setTripCoverPhotoUrl(result.urls[0])
  }

  // Step 1: pick who to share with and what kind of post to make, as a
  // separate screen of large, unambiguous tap targets — before showing any
  // of the compose form below. Selecting a type here just pre-fills
  // `postType` and advances the step; changing your mind afterwards still
  // works via the segmented control further down in the compose step.
  if (composerStep === 'type') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={styles.cancelButton}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('newPost.title')}</Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView style={styles.form} contentContainerStyle={styles.chooserContent}>
          {groups && groups.length > 1 && (
            <View style={styles.groupSelector}>
              <Text style={styles.sectionLabel}>{t('newPost.groupsLabel')}</Text>
              <View style={styles.chooserGroupChips}>
                {groups.map((group: Group) => {
                  const isActive = selectedGroupIds.includes(group.id)
                  return (
                    <TouchableOpacity
                      key={group.id}
                      style={[styles.groupChip, isActive && styles.groupChipActive]}
                      onPress={() => {
                        setSelectedGroupIds((prev) => toggleGroupSelection(prev, group.id))
                        // Gift list participants come from the selected family.
                        setGiftParticipants([])
                        // A circle belongs to one family, so a previous
                        // choice stops being valid once the family moves.
                        setSelectedCircleId(null)
                      }}
                      accessibilityState={{ selected: isActive }}
                    >
                      <Text style={[styles.groupChipText, isActive && styles.groupChipTextActive]}>{group.name}</Text>
                    </TouchableOpacity>
                  )
                })}
              </View>
            </View>
          )}

          <View style={styles.chooserTypeSection}>
            <Text style={styles.chooserSectionTitle}>{t('newPost.chooserTitle')}</Text>

            {noOfferedPostTypes ? (
              <Text style={styles.noPostTypesNotice}>{t('newPost.noPostTypesForSelection')}</Text>
            ) : (
              <View style={styles.typeList}>
                {offeredPostTypes.map((option) => (
                  <TouchableOpacity
                    key={option}
                    style={styles.typeRow}
                    onPress={() => {
                      setPostType(option)
                      setComposerStep('compose')
                    }}
                  >
                    <View style={[styles.typeRowIcon, { backgroundColor: POST_TYPE_ICON_BG[option] }]}>
                      <Icon name={POST_TYPE_ICON[option]} size={22} color={POST_TYPE_ICON_COLOR[option]} />
                    </View>
                    <View style={styles.typeRowText}>
                      <Text style={styles.typeRowTitle}>{t(`newPost.postType.${option.toLowerCase()}`)}</Text>
                      <Text style={styles.typeRowSubtitle}>
                        {t(`newPost.postTypeSubtitle.${option.toLowerCase()}`)}
                      </Text>
                    </View>
                    <Icon name="chevron-right" size={18} color={colors.textMuted} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    )
  }

  const chipStyle = POST_TYPE_CHIP_STYLE[postType] ?? POST_TYPE_CHIP_STYLE.UPDATE
  const contentPlaceholder =
    postType === 'POLL'
      ? t('poll.questionPlaceholder')
      : isEvent
        ? t('newPost.event.titlePlaceholder')
        : isMilestone
          ? t('newPost.milestoneContentPlaceholder')
          : t('newPost.contentPlaceholder')

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Text style={styles.cancelButton}>{t('common.cancel')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('newPost.title')}</Text>
        <Button
          variant="primary"
          style={[styles.postButton, postDisabled && styles.postButtonDisabled]}
          onPress={() => {
            if (!postDisabled) createPostMutation.mutate()
          }}
          disabled={postDisabled}
        >
          <Text style={styles.postButtonText}>{t('newPost.postButton')}</Text>
        </Button>
      </View>

      <KeyboardAwareScrollView style={styles.form} contentContainerStyle={styles.formContent}>
        {/* Swappable type chip: tapping it returns to the type-chooser step
            (postType and everything already typed is preserved). Its colors
            and icon reflect whichever type is currently selected. */}
        <View>
          <TouchableOpacity
            style={[styles.typeChip, { backgroundColor: chipStyle.bg, borderColor: chipStyle.border }]}
            onPress={() => setComposerStep('type')}
          >
            <View style={[styles.typeChipIcon, { backgroundColor: chipStyle.iconBg }]}>
              <Icon name={POST_TYPE_ICON[postType]} size={14} color={chipStyle.text} />
            </View>
            <Text style={[styles.typeChipLabel, { color: chipStyle.text }]}>
              {t(`newPost.postType.${postType.toLowerCase()}`)}
            </Text>
            <Icon name="chevron-down" size={14} color={chipStyle.text} />
          </TouchableOpacity>
          {noOfferedPostTypes ? (
            // Cross-post target groups with disjoint allow-lists: nothing can
            // be composed for this combination — tell the user why submit is
            // disabled instead of leaving it a mystery.
            <Text style={styles.noPostTypesNotice}>{t('newPost.noPostTypesForSelection')}</Text>
          ) : (
            <Text style={styles.typeChipHint}>{t('newPost.changeTypeHint')}</Text>
          )}
        </View>

        <View style={styles.authorRow}>
          <Avatar name={user?.name || '?'} avatarUrl={user?.avatarUrl} size={48} />
          <View>
            <Text style={styles.authorName}>{user?.name}</Text>
            <Text style={styles.groupName}>
              {selectedGroupIds.length > 1
                ? t('newPost.multipleGroupsSelected', { count: selectedGroupIds.length })
                : groups?.find((g: Group) => g.id === primaryGroupId)?.name || t('newPost.loading')}
            </Text>
          </View>
        </View>

        {groups && groups.length > 1 && (
          <View style={styles.groupSelector}>
            <Text style={styles.sectionLabel}>{t('newPost.groupsLabel')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {groups.map((group: Group) => {
                const isActive = selectedGroupIds.includes(group.id)
                return (
                  <TouchableOpacity
                    key={group.id}
                    style={[styles.groupChip, isActive && styles.groupChipActive]}
                    onPress={() => {
                      setSelectedGroupIds((prev) => toggleGroupSelection(prev, group.id))
                      // Gift list participants come from the selected family.
                      setGiftParticipants([])
                      // A circle belongs to one family, so a previous
                      // choice stops being valid once the family moves.
                      setSelectedCircleId(null)
                    }}
                    accessibilityState={{ selected: isActive }}
                  >
                    <Text style={[styles.groupChipText, isActive && styles.groupChipTextActive]}>{group.name}</Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </View>
        )}

        {circles.length > 0 && !isGiftList && (
          <View style={styles.groupSelector}>
            <Text style={styles.sectionLabel}>{t('newPost.audience')}</Text>
            <Text style={styles.audienceHint}>{t('newPost.audienceHint')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <TouchableOpacity
                style={[styles.groupChip, selectedCircleId === null && styles.groupChipActive]}
                onPress={() => setSelectedCircleId(null)}
                accessibilityState={{ selected: selectedCircleId === null }}
              >
                <Text style={[styles.groupChipText, selectedCircleId === null && styles.groupChipTextActive]}>
                  {t('newPost.audienceEveryone')}
                </Text>
              </TouchableOpacity>
              {circles.map((circle) => {
                const isActive = selectedCircleId === circle.id
                return (
                  <TouchableOpacity
                    key={circle.id}
                    style={[styles.circleChip, isActive && styles.circleChipActive]}
                    onPress={() => setSelectedCircleId(circle.id)}
                    accessibilityState={{ selected: isActive }}
                  >
                    <Text style={[styles.circleChipText, isActive && styles.circleChipTextActive]}>{circle.name}</Text>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </View>
        )}

        {isAlbum && offeredPostTypes.includes('ALBUM') && (
          <View>
            <Text style={styles.sectionLabel}>{t('newPost.album.titleLabel')} *</Text>
            <TextInput
              style={styles.tripInput}
              placeholder={t('newPost.album.titlePlaceholder')}
              placeholderTextColor={colors.textMuted}
              value={albumTitle}
              onChangeText={setAlbumTitle}
              maxLength={120}
              autoFocus
            />
          </View>
        )}

        {isGiftList && offeredPostTypes.includes('GIFT_LIST') && primaryGroupId && (
          <View style={styles.tripFields}>
            <View>
              <Text style={styles.sectionLabel}>{t('giftList.titleLabel')} *</Text>
              <TextInput
                style={styles.tripInput}
                placeholder={t('newPost.giftListTitlePlaceholder')}
                placeholderTextColor={colors.textMuted}
                value={giftTitle}
                onChangeText={setGiftTitle}
                maxLength={120}
                autoFocus
              />
            </View>
            <View>
              <Text style={styles.sectionLabel}>{t('giftList.occasionDate')}</Text>
              <TextInput
                style={styles.tripInput}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={colors.textMuted}
                value={giftDate}
                onChangeText={setGiftDate}
                maxLength={10}
              />
            </View>
            <View>
              <Text style={styles.sectionLabel}>{t('giftList.participants')}</Text>
              <Text style={styles.tripHelperText}>{t('newPost.giftListParticipantsHint')}</Text>
              <GiftListParticipantPicker
                groupId={primaryGroupId}
                selfId={user?.id ?? ''}
                selected={giftParticipants}
                onChange={setGiftParticipants}
              />
            </View>
            <View style={styles.giftSwitchRow}>
              <Text style={styles.sectionLabel}>{t('giftList.drawEnabled')}</Text>
              <Switch value={giftDrawEnabled} onValueChange={setGiftDrawEnabled} />
            </View>
            {giftDrawEnabled && (
              <TextInput
                style={styles.tripInput}
                placeholder={t('giftList.budgetPlaceholder')}
                placeholderTextColor={colors.textMuted}
                value={giftBudget}
                onChangeText={setGiftBudget}
                maxLength={40}
              />
            )}
          </View>
        )}

        {!isTrip && (
          <TextInput
            style={styles.textInput}
            placeholder={
              isAlbum
                ? t('newPost.album.descriptionPlaceholder')
                : isGiftList
                  ? t('newPost.giftListDescriptionPlaceholder')
                  : contentPlaceholder
            }
            placeholderTextColor={colors.textMuted}
            multiline
            value={content}
            onChangeText={setContent}
            autoFocus={!isAlbum && !isGiftList}
          />
        )}

        {/* Type-specific fields sit right under the content field, matching
            whichever post type the chip above says is selected. */}
        {isTrip && offeredPostTypes.includes('TRIP') && (
          <View style={styles.tripFields}>
            <Text style={styles.tripHelperText}>{t('newPost.trip.helper')}</Text>

            <View>
              <Text style={styles.sectionLabel}>{t('newPost.trip.titleLabel')} *</Text>
              <TextInput
                style={styles.tripInput}
                placeholder={t('newPost.trip.titlePlaceholder')}
                placeholderTextColor={colors.textMuted}
                value={tripTitle}
                onChangeText={setTripTitle}
                maxLength={120}
                autoFocus
              />
            </View>

            <View>
              <Text style={styles.sectionLabel}>{t('newPost.trip.destinationLabel')}</Text>
              <TextInput
                style={styles.tripInput}
                placeholder={t('newPost.trip.destinationPlaceholder')}
                placeholderTextColor={colors.textMuted}
                value={tripDestination}
                onChangeText={setTripDestination}
                maxLength={160}
              />
            </View>

            <View style={styles.tripDateRow}>
              <View style={styles.tripDateField}>
                <Text style={styles.sectionLabel}>{t('newPost.trip.startDateLabel')} *</Text>
                <DateField
                  label={t('newPost.trip.startDateLabel')}
                  placeholder={t('newPost.trip.datePlaceholder')}
                  value={tripStartDate}
                  onChange={(date) => {
                    setTripStartDate(date)
                    if (tripEndDate && tripEndDate < date) setTripEndDate('')
                  }}
                />
              </View>
              <View style={styles.tripDateField}>
                <Text style={styles.sectionLabel}>{t('newPost.trip.endDateLabel')}</Text>
                <DateField
                  label={t('newPost.trip.endDateLabel')}
                  placeholder={t('newPost.trip.endDateOptional')}
                  value={tripEndDate}
                  onChange={setTripEndDate}
                  minimumDate={tripStartDate || undefined}
                  optional
                />
              </View>
            </View>

            {tripCoverPhotoUrl ? (
              <View style={styles.tripCoverPreviewWrap}>
                <Image source={{ uri: getUploadUrl(tripCoverPhotoUrl) }} style={styles.tripCoverPreview} />
                <TouchableOpacity style={styles.tripCoverRemoveButton} onPress={() => setTripCoverPhotoUrl(null)}>
                  <Icon name="x" size={12} color={colors.white} />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.tripCoverButton}
                onPress={pickTripCoverPhoto}
                disabled={tripCoverUploading}
              >
                <View style={styles.tripCoverButtonIcon}>
                  {tripCoverUploading ? (
                    <ActivityIndicator size="small" color={colors.white} />
                  ) : (
                    <Icon name="plus" size={18} color={colors.white} />
                  )}
                </View>
                <View style={styles.tripCoverButtonText}>
                  <Text style={styles.tripCoverButtonTitle}>{t('newPost.trip.coverPhotoTitle')}</Text>
                  <Text style={styles.tripCoverButtonSubtitle}>{t('newPost.trip.coverPhotoSubtitle')}</Text>
                </View>
              </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.tripCoverButton} onPress={() => setShowTravelerPicker(true)}>
              <View style={styles.tripCoverButtonIcon}>
                <Icon name="users" size={16} color={colors.white} />
              </View>
              <View style={styles.tripCoverButtonText}>
                <Text style={styles.tripCoverButtonTitle}>{t('newPost.trip.travelersLabel')}</Text>
                <Text style={styles.tripCoverButtonSubtitle}>
                  {tripTravelerIds.length > 0
                    ? t('newPost.trip.travelersSelected', { count: tripTravelerIds.length })
                    : t('newPost.trip.travelersSubtitle')}
                </Text>
              </View>
            </TouchableOpacity>
          </View>
        )}

        {isEvent && offeredPostTypes.includes('EVENT') && (
          <View style={styles.tripFields}>
            <View>
              <Text style={styles.sectionLabel}>{t('newPost.event.startsAtLabel')} *</Text>
              <DateTimeField
                label={t('newPost.event.startsAtLabel')}
                placeholder={t('newPost.event.datePlaceholder')}
                value={eventDraft.startsAt}
                onChange={(startsAt) => setEventDraft((previous) => withEventStart(previous, startsAt))}
              />
            </View>
            <View>
              <Text style={styles.sectionLabel}>{t('newPost.event.endsAtLabel')}</Text>
              <DateTimeField
                label={t('newPost.event.endsAtLabel')}
                placeholder={t('newPost.event.optional')}
                clearLabel={t('newPost.event.clearEndsAt')}
                value={eventDraft.endsAt}
                minimum={eventDraft.startsAt || undefined}
                onChange={(endsAt) => setEventDraft((previous) => ({ ...previous, endsAt }))}
              />
            </View>
            <View>
              <Text style={styles.sectionLabel}>{t('newPost.event.locationLabel')}</Text>
              <TextInput
                style={styles.tripInput}
                placeholder={t('newPost.event.locationPlaceholder')}
                placeholderTextColor={colors.textMuted}
                value={eventDraft.location}
                onChangeText={(location) => setEventDraft((previous) => ({ ...previous, location }))}
                maxLength={200}
              />
            </View>
            <View>
              <Text style={styles.sectionLabel}>{t('newPost.event.rsvpDeadlineLabel')}</Text>
              <Text style={styles.tripHelperText}>{t('newPost.event.rsvpDeadlineHint')}</Text>
              <DateTimeField
                label={t('newPost.event.rsvpDeadlineLabel')}
                placeholder={t('newPost.event.optional')}
                clearLabel={t('newPost.event.clearRsvpDeadline')}
                value={eventDraft.rsvpDeadline}
                maximum={eventDraft.startsAt || undefined}
                onChange={(rsvpDeadline) => setEventDraft((previous) => ({ ...previous, rsvpDeadline }))}
              />
            </View>
          </View>
        )}

        {postType === 'POLL' && offeredPostTypes.includes('POLL') && (
          <View style={styles.pollOptionsContainer}>
            {pollOptions.map((optionText, index) => (
              <View key={index} style={styles.pollOptionRow}>
                <TextInput
                  style={styles.pollOptionInput}
                  placeholder={t('poll.optionPlaceholder', { number: index + 1 })}
                  placeholderTextColor={colors.textMuted}
                  value={optionText}
                  onChangeText={(text) => updatePollOption(index, text)}
                  maxLength={100}
                />
                {pollOptions.length > MIN_POLL_OPTIONS && (
                  <TouchableOpacity
                    style={styles.pollOptionRemoveButton}
                    onPress={() => removePollOption(index)}
                    accessibilityLabel={t('poll.removeOption')}
                  >
                    <Icon name="x" size={16} color={colors.textMuted} />
                  </TouchableOpacity>
                )}
              </View>
            ))}
            {pollOptions.length < MAX_POLL_OPTIONS && (
              <TouchableOpacity style={styles.pollAddOptionButton} onPress={addPollOption}>
                <Icon name="plus" size={16} color={colors.primary} />
                <Text style={styles.pollAddOptionText}>{t('poll.addOption')}</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {isMilestone && offeredPostTypes.includes('MILESTONE') && (
          <View style={styles.milestoneFields}>
            <Text style={styles.sectionLabel}>{t('newPost.milestoneSubtitle')}</Text>
            <View style={styles.tagList}>
              {MILESTONE_TAG_KEYS.map((tagKey) => {
                const tag = t(`newPost.milestoneTags.${tagKey}`)
                const active = !isCustomTag && selectedTag === tag
                return (
                  <TouchableOpacity
                    key={tagKey}
                    style={[styles.tagChip, active && styles.tagChipActive]}
                    onPress={() => {
                      setIsCustomTag(false)
                      setSelectedTag(tag)
                    }}
                  >
                    <Icon
                      name={MILESTONE_TAG_ICON[tagKey]}
                      size={14}
                      color={active ? colors.milestoneText : colors.textMuted}
                    />
                    <Text style={[styles.tagChipText, active && styles.tagChipTextActive]}>{tag}</Text>
                  </TouchableOpacity>
                )
              })}
              <TouchableOpacity
                style={[styles.tagChip, isCustomTag && styles.tagChipActive]}
                onPress={() => {
                  setIsCustomTag(true)
                  setSelectedTag(null)
                }}
              >
                <Icon
                  name={MILESTONE_TAG_ICON.custom}
                  size={14}
                  color={isCustomTag ? colors.milestoneText : colors.textMuted}
                />
                <Text style={[styles.tagChipText, isCustomTag && styles.tagChipTextActive]}>
                  {t('newPost.milestoneTags.custom')}
                </Text>
              </TouchableOpacity>
            </View>
            {isCustomTag && (
              <TextInput
                style={styles.customTagInput}
                placeholder={t('newPost.milestoneTags.customPlaceholder')}
                placeholderTextColor={colors.textMuted}
                value={customTagText}
                onChangeText={setCustomTagText}
                maxLength={50}
                autoFocus
              />
            )}
          </View>
        )}

        {!isTrip && !isGiftList && <View style={styles.divider} />}

        {/* Attachments: a compact, growable pill row instead of stacked
            cards, plus a thumbnail strip for whatever's already added. Not
            shown for TRIP — its only photo is the optional cover above,
            handled by the trip fields block. */}
        {!isTrip && !isGiftList && (
          <View style={styles.attachSection}>
            <Text style={styles.sectionLabel}>{t('newPost.attachLabel')}</Text>

            {(allAssets.length > 0 || pendingAssets.length > 0 || offlineFiles.length > 0) && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.selectedAssets}
              >
                {allAssets.map((asset) => {
                  const isVideo = isVideoUrl(asset.url)
                  return (
                    <View key={asset.url} style={styles.selectedAsset}>
                      <Image source={{ uri: getUploadUrl(asset.url, 'thumbnail') }} style={styles.selectedAssetImage} />
                      {isVideo && (
                        <View style={styles.videoBadge} pointerEvents="none">
                          <Icon name="play" size={14} color={colors.white} />
                        </View>
                      )}
                      <TouchableOpacity style={styles.removeAssetButton} onPress={() => removeUploadedAsset(asset.url)}>
                        <Icon name="x" size={12} color={colors.white} />
                      </TouchableOpacity>
                    </View>
                  )
                })}
                {pendingAssets.map((asset) => (
                  <View key={`pending-${asset.uploadIndex}`} style={styles.selectedAsset}>
                    {asset.isVideo ? (
                      <MutedVideoThumb uri={asset.uri} style={styles.selectedAssetImage} />
                    ) : (
                      <Image source={{ uri: asset.uri }} style={styles.selectedAssetImage} />
                    )}
                    <UploadProgressOverlay progress={fileProgress[asset.uploadIndex]} style={styles.uploadingOverlay} />
                  </View>
                ))}
                {offlineFiles.map((file) => (
                  <View key={`offline-${file.uri}`} style={styles.selectedAsset}>
                    {file.type.startsWith('video') ? (
                      <MutedVideoThumb uri={file.uri} style={styles.selectedAssetImage} />
                    ) : (
                      <Image source={{ uri: file.uri }} style={styles.selectedAssetImage} />
                    )}
                    <View style={styles.offlineBadge} pointerEvents="none">
                      <Icon name="clock" size={11} color={colors.white} />
                      <Text style={styles.offlineBadgeText} numberOfLines={1}>
                        {t('outbox.uploadsLater')}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.removeAssetButton}
                      onPress={() => setOfflineFiles((prev) => prev.filter((candidate) => candidate.uri !== file.uri))}
                      accessibilityLabel={t('outbox.removePhoto')}
                    >
                      <Icon name="x" size={12} color={colors.white} />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}

            <View style={styles.attachPillRow}>
              <TouchableOpacity
                style={styles.attachPill}
                onPress={pickImagesFromDevice}
                disabled={uploading || uploadedAssetUrls.length + offlineFiles.length >= limits.maxAttachments}
              >
                <View style={styles.attachPillIcon}>
                  <Icon name="smartphone" size={13} color={colors.white} />
                </View>
                <Text style={styles.attachPillLabel}>{t('newPost.addPhotoTitle')}</Text>
              </TouchableOpacity>

              {(!!mediaAlbums?.length || mediaAlbumsErrored) && (
                <TouchableOpacity style={styles.attachPill} onPress={() => setShowMediaPicker(true)}>
                  <View style={styles.attachPillIcon}>
                    <Icon name="image" size={13} color={colors.white} />
                  </View>
                  <Text style={styles.attachPillLabel}>{t('newPost.addAlbumPhotoTitle')}</Text>
                </TouchableOpacity>
              )}

              {myImmich.showSource && (
                <TouchableOpacity
                  style={styles.attachPill}
                  onPress={() => setShowMyImmich(true)}
                  disabled={myImmichRoom <= 0}
                >
                  <View style={styles.attachPillIcon}>
                    <Icon name="image" size={13} color={colors.white} />
                  </View>
                  <Text style={styles.attachPillLabel}>{t('myImmich.title')}</Text>
                </TouchableOpacity>
              )}

              {location ? (
                <View style={styles.locationChip}>
                  <Icon name="map-pin" size={16} color={colors.primary} />
                  <Text style={styles.locationChipText} numberOfLines={1}>
                    {location.locationName || `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`}
                  </Text>
                  <TouchableOpacity onPress={() => setShowLocationPicker(true)}>
                    <Text style={styles.locationChipAction}>{t('common.edit')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setLocation(null)}>
                    <Icon name="x" size={16} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity style={styles.attachPill} onPress={() => setShowLocationPicker(true)}>
                  <View style={styles.attachPillIcon}>
                    <Icon name="map-pin" size={13} color={colors.white} />
                  </View>
                  <Text style={styles.attachPillLabel}>{t('newPost.location.addTitle')}</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}
      </KeyboardAwareScrollView>

      <LocationPickerModal
        visible={showLocationPicker}
        initialLocation={location}
        onCancel={() => setShowLocationPicker(false)}
        onConfirm={(picked) => {
          setLocation(picked)
          setShowLocationPicker(false)
        }}
      />

      {primaryGroupId && (
        <MediaPickerModal
          visible={showMediaPicker}
          groupId={primaryGroupId}
          onCancel={() => setShowMediaPicker(false)}
          onConfirm={handleMediaConfirm}
        />
      )}

      <PersonalImmichSharePicker
        visible={showMyImmich}
        max={myImmichRoom}
        attachedUrls={uploadedAssetUrls}
        onCancel={() => setShowMyImmich(false)}
        onReconnect={() => {
          setShowMyImmich(false)
          navigation.navigate('ProfileSection', { section: 'myImmich' })
        }}
        onShared={(items) => {
          setUploadedAssetUrls((prev) => [...prev, ...items.map((item) => item.url)])
          setShowMyImmich(false)
        }}
      />

      {selectedGroupIds.length > 0 && (
        <TravelerPickerModal
          visible={showTravelerPicker}
          groupIds={selectedGroupIds}
          excludeUserId={user?.id}
          initialSelectedIds={tripTravelerIds}
          onCancel={() => setShowTravelerPicker(false)}
          onConfirm={(userIds) => {
            setTripTravelerIds(userIds)
            setShowTravelerPicker(false)
          }}
        />
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  header: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerSpacer: {
    width: 76,
  },
  cancelButton: {
    fontFamily: fonts.semibold,
    fontSize: 17,
    color: colors.primary,
    minHeight: 44,
    textAlignVertical: 'center',
  },
  headerTitle: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textTitle,
  },
  postButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: 18,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radii.pill,
  },
  postButtonDisabled: {
    backgroundColor: colors.border,
  },
  postButtonText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.white,
  },
  form: {
    flex: 1,
  },
  formContent: {
    padding: 16,
    paddingBottom: 44,
    gap: 16,
  },
  chooserContent: {
    padding: 16,
    paddingBottom: 44,
    gap: 22,
  },
  chooserGroupChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chooserTypeSection: {
    gap: 12,
  },
  chooserSectionTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 18,
    color: colors.textTitle,
  },
  typeList: {
    gap: 10,
  },
  typeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radii.lg,
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 76,
  },
  typeRowIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeRowText: {
    flex: 1,
  },
  typeRowTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 16.5,
    color: colors.textTitle,
  },
  typeRowSubtitle: {
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  authorName: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textTitle,
  },
  groupName: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 2,
  },
  groupSelector: {
    gap: 8,
  },
  sectionLabel: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.textTitle,
  },
  groupChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.pill,
    // Matches the FeedScreen family-filter chips for a consistent look.
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
  },
  groupChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  audienceHint: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: colors.textMuted,
    marginBottom: 8,
    lineHeight: 17,
  },
  // Warm circle palette so choosing a circle looks visibly different from
  // choosing a family — mirrors the feed chips and the post badge.
  giftSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  circleChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.circleTint,
    borderWidth: 1,
    borderColor: colors.circleTint,
    marginRight: 8,
  },
  circleChipActive: {
    backgroundColor: colors.circle,
    borderColor: colors.circle,
  },
  circleChipText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.circleDark,
  },
  circleChipTextActive: {
    color: colors.white,
  },
  groupChipText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textTitle,
  },
  groupChipTextActive: {
    color: colors.white,
  },
  textInput: {
    fontFamily: fonts.semibold,
    fontSize: 18,
    color: colors.textTitle,
    lineHeight: 28,
    minHeight: 100,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: 16,
  },
  selectedAssets: {
    gap: 10,
    paddingVertical: 4,
  },
  selectedAsset: {
    width: 110,
    height: 110,
    borderRadius: radii.input,
    overflow: 'hidden',
    position: 'relative',
  },
  selectedAssetImage: {
    width: 110,
    height: 110,
  },
  removeAssetButton: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineBadge: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 6,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  offlineBadgeText: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 10,
    color: colors.white,
  },
  uploadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 10,
    borderWidth: 1.5,
    borderRadius: radii.pill,
    paddingVertical: 9,
    paddingHorizontal: 16,
    paddingLeft: 10,
    minHeight: 44,
  },
  typeChipIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeChipLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
  },
  typeChipHint: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: colors.textMuted,
    marginTop: 6,
  },
  noPostTypesNotice: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textMuted,
    backgroundColor: colors.bg,
    borderRadius: radii.input,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 10,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
  },
  attachSection: {
    gap: 10,
  },
  attachPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  attachPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    borderRadius: radii.pill,
    paddingVertical: 10,
    paddingHorizontal: 16,
    paddingLeft: 10,
    minHeight: 44,
  },
  attachPillIcon: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachPillLabel: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.textTitle,
  },
  pollOptionsContainer: {
    gap: 8,
  },
  pollOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pollOptionInput: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textTitle,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.input,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  pollOptionRemoveButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pollAddOptionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  pollAddOptionText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.primary,
  },
  milestoneFields: {
    gap: 10,
  },
  tagList: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  tagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  tagChipActive: {
    borderColor: colors.milestone,
    backgroundColor: colors.milestoneBg,
  },
  tagChipText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textMuted,
  },
  tagChipTextActive: {
    color: colors.textTitle,
    fontFamily: fonts.bold,
  },
  customTagInput: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textTitle,
    borderWidth: 1.5,
    borderColor: colors.milestone,
    backgroundColor: colors.milestoneBg,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  locationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  locationChipText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textTitle,
  },
  locationChipAction: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.primary,
  },
  tripFields: {
    gap: 14,
  },
  tripHelperText: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: colors.textMuted,
    marginTop: -6,
  },
  tripInput: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.textTitle,
    backgroundColor: colors.bg,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: 15,
    paddingVertical: 12,
  },
  tripDateRow: {
    flexDirection: 'row',
    gap: 10,
  },
  tripDateField: {
    flex: 1,
  },
  tripCoverButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.tripBorder,
    backgroundColor: colors.tripBg,
    borderRadius: radii.md,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  tripCoverButtonIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.trip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tripCoverButtonText: {
    flex: 1,
  },
  tripCoverButtonTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.textTitle,
  },
  tripCoverButtonSubtitle: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 1,
  },
  tripCoverPreviewWrap: {
    width: 140,
    height: 100,
    borderRadius: radii.md,
    overflow: 'hidden',
    position: 'relative',
  },
  tripCoverPreview: {
    width: '100%',
    height: '100%',
  },
  tripCoverRemoveButton: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
