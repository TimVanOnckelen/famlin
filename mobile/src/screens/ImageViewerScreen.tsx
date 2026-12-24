import { useExclusiveVideo } from '@/hooks/useExclusiveVideo'
import { LivePhotoMedia } from '@/components/LivePhotoMedia'
import { UploadProcessingContext, useUploadProcessing } from '@/hooks/useUploadProcessing'
import React, { useEffect, useRef, useState } from 'react'
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Text,
  Modal,
  TextInput,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Alert,
  useWindowDimensions,
  Animated,
  PanResponder,
} from 'react-native'
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useVideoPlayer } from 'expo-video'
import { Image } from 'expo-image'
import * as ScreenOrientation from 'expo-screen-orientation'
import * as MediaLibrary from 'expo-media-library'
import { File, Paths } from 'expo-file-system'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { UploadVideo } from '@/components/UploadVideo'
import { removeDownloadedOriginals, shareOriginal } from '@/utils/originalMedia'
import { SwipeToDismiss } from '@/components/SwipeToDismiss'
import { Icon } from '@/components/Icon'
import { Avatar } from '@/components/Avatar'
import { ReactionPicker } from '@/components/ReactionPicker'
import { isVideoUrl } from '@/utils/media'
import { fetchComments, createComment, deleteComment, fetchPost } from '@famlin/api-client'
import { REACTION_EMOJI } from '@/constants/reactions'
import { formatRelativeDate } from '@/i18n/utils'
import { useAuthStore } from '@/stores/authStore'
import { useReactToPost, useToggleFavorite } from '@/hooks/usePostMutations'
import { withVia } from '@/utils/via'

// How many pages either side of the visible one are mounted. The Photos tab
// opens the viewer with every photo it has loaded (hundreds), and mounting
// them all started a full-size image load per photo and a native player per
// video at once. Each swipe moves one page (disableIntervalMomentum), so one
// neighbour each side is always ready before it scrolls into view.
export const VIEWER_PAGE_WINDOW = 1

export function isPageMounted(index: number, currentIndex: number): boolean {
  return Math.abs(index - currentIndex) <= VIEWER_PAGE_WINDOW
}

function ProcessingPage({
  url,
  width,
  isActive,
  children,
}: {
  url: string
  width: number
  isActive: boolean
  children: React.ReactNode
}) {
  const state = useUploadProcessing(url)
  const { t } = useTranslation()
  // Failed video jobs remain playable through the backend’s original-file fallback.
  if (state.pending || (state.failed && !isVideoUrl(url))) {
    return (
      <View style={[styles.page, { width, alignItems: 'center', justifyContent: 'center' }]}>
        {!state.failed && <ActivityIndicator color="white" />}
        <Text style={{ color: 'white', padding: 16 }}>
          {t(state.failed ? 'media.processingFailed' : 'media.processing')}
        </Text>
      </View>
    )
  }
  if (state.kind === 'livePhoto' && state.videoUrl) {
    return (
      <View style={[styles.page, { width }]}>
        <LivePhotoMedia imageUrl={url} videoUrl={state.videoUrl} style={styles.image} autoPlay isActive={isActive} />
      </View>
    )
  }
  return children
}

function VideoPage({
  url,
  width,
  isActive,
  accessibilityLabel,
}: {
  url: string
  width: number
  isActive: boolean
  accessibilityLabel: string
}) {
  const player = useVideoPlayer({ uri: url }, (p) => {
    p.loop = true
  })
  useExclusiveVideo(player)
  const isFocused = useIsFocused()

  useEffect(() => {
    if (isActive && isFocused) {
      player.play()
    } else {
      player.pause()
    }
  }, [isActive, isFocused, player])

  return (
    <View style={[styles.page, { width }]}>
      <UploadVideo
        player={player}
        url={url}
        style={styles.image}
        contentFit="contain"
        nativeControls
        accessibilityLabel={accessibilityLabel}
      />
    </View>
  )
}

const MAX_ZOOM_SCALE = 4
const DOUBLE_TAP_SCALE = 2.5
const DOUBLE_TAP_WINDOW_MS = 300

// Pinch-to-zoom / pan / double-tap image page built on core PanResponder +
// Animated (no gesture-handler/reanimated dependency). Interplay with the
// surrounding pager: at scale 1 single-finger drags are deliberately ceded
// to the horizontal ScrollView (onPanResponderTerminationRequest) so paging
// keeps working; once zoomed the parent disables paging and the swipe-down
// dismiss (via onZoomChange), so drags pan the photo instead.
function ImagePage({
  url,
  width,
  isActive,
  accessibilityLabel,
  onZoomChange,
}: {
  url: string
  width: number
  isActive: boolean
  accessibilityLabel: string
  onZoomChange: (zoomed: boolean) => void
}) {
  const [loading, setLoading] = useState(true)

  const scale = useRef(new Animated.Value(1)).current
  const translateX = useRef(new Animated.Value(0)).current
  const translateY = useRef(new Animated.Value(0)).current
  // Live gesture bookkeeping — refs, not state, so the PanResponder callbacks
  // (created once) always see current values without re-renders per frame.
  const z = useRef({
    scale: 1,
    tx: 0,
    ty: 0,
    pinchBase: null as number | null,
    panStart: null as { dx: number; dy: number; tx: number; ty: number } | null,
    moved: false,
    lastTapAt: 0,
    touchStart: null as { x: number; y: number; at: number } | null,
    pageHeight: 0,
  }).current
  const onZoomChangeRef = useRef(onZoomChange)
  onZoomChangeRef.current = onZoomChange

  function clampPan(s: number, value: number, size: number) {
    const max = Math.max(0, (size * (s - 1)) / 2)
    return Math.min(max, Math.max(-max, value))
  }

  function apply(nextScale: number, nextTx: number, nextTy: number) {
    const wasZoomed = z.scale > 1
    z.scale = nextScale
    z.tx = clampPan(nextScale, nextTx, width)
    z.ty = clampPan(nextScale, nextTy, z.pageHeight || width)
    scale.setValue(z.scale)
    translateX.setValue(z.tx)
    translateY.setValue(z.ty)
    const isZoomed = z.scale > 1
    if (isZoomed !== wasZoomed) onZoomChangeRef.current(isZoomed)
  }

  function animateTo(nextScale: number) {
    const wasZoomed = z.scale > 1
    z.scale = nextScale
    z.tx = clampPan(nextScale, z.tx, width)
    z.ty = clampPan(nextScale, z.ty, z.pageHeight || width)
    Animated.parallel([
      Animated.timing(scale, { toValue: z.scale, duration: 200, useNativeDriver: false }),
      Animated.timing(translateX, { toValue: z.tx, duration: 200, useNativeDriver: false }),
      Animated.timing(translateY, { toValue: z.ty, duration: 200, useNativeDriver: false }),
    ]).start()
    const isZoomed = z.scale > 1
    if (isZoomed !== wasZoomed) onZoomChangeRef.current(isZoomed)
  }

  const responder = useRef(
    PanResponder.create({
      // iOS: claim every touch and cede scale-1 drags to the pager via the
      // termination request below (UIScrollView asks for the responder).
      // Android native views never send that request — a granted JS
      // responder just blocks the pager from intercepting — so there we
      // must not claim on touch-down at all; we only claim on moves the
      // zoom logic owns (pinch, or single-finger pan while zoomed). Taps
      // are detected via the View's onTouchStart/onTouchEnd instead, which
      // fire regardless of responder ownership.
      onStartShouldSetPanResponder: () => Platform.OS === 'ios',
      onMoveShouldSetPanResponder: (evt, gestureState) =>
        evt.nativeEvent.touches.length >= 2 ||
        (z.scale > 1 && (Math.abs(gestureState.dx) > 2 || Math.abs(gestureState.dy) > 2)),
      // At scale 1, let the paging ScrollView steal single-finger drags.
      onPanResponderTerminationRequest: () => z.scale <= 1,
      // Android: once we do own a pinch or a zoomed pan, keep the pager
      // from stealing it mid-gesture.
      onShouldBlockNativeResponder: (evt) => evt.nativeEvent.touches.length >= 2 || z.scale > 1,
      onPanResponderGrant: () => {
        z.pinchBase = null
        z.panStart = null
        z.moved = false
      },
      onPanResponderMove: (evt, gestureState) => {
        const touches = evt.nativeEvent.touches
        if (touches.length >= 2) {
          z.moved = true
          z.panStart = null
          const dist = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY)
          if (dist <= 0) return
          // pinchBase = finger distance per unit of scale, captured at pinch
          // start, so scale tracks the fingers relative to where they began.
          if (z.pinchBase === null) z.pinchBase = dist / z.scale
          const next = Math.min(MAX_ZOOM_SCALE, Math.max(1, dist / z.pinchBase))
          apply(next, z.tx, z.ty)
        } else if (z.scale > 1) {
          z.pinchBase = null
          if (Math.abs(gestureState.dx) > 4 || Math.abs(gestureState.dy) > 4) z.moved = true
          if (!z.panStart) {
            z.panStart = { dx: gestureState.dx, dy: gestureState.dy, tx: z.tx, ty: z.ty }
          }
          apply(
            z.scale,
            z.panStart.tx + (gestureState.dx - z.panStart.dx),
            z.panStart.ty + (gestureState.dy - z.panStart.dy)
          )
        }
      },
      onPanResponderRelease: () => {
        z.pinchBase = null
        z.panStart = null
        if (z.moved && z.scale < 1.05) {
          // Pinched back to (almost) fit — snap clean so paging re-enables.
          animateTo(1)
        }
      },
      onPanResponderTerminate: () => {
        z.pinchBase = null
        z.panStart = null
      },
    })
  ).current

  useEffect(() => {
    // Swiping away resets the zoom, so returning to this photo starts fitted.
    if (!isActive && z.scale > 1) {
      z.tx = 0
      z.ty = 0
      animateTo(1)
    }
  }, [isActive])

  // Tap/double-tap detection lives on plain touch events, not the
  // PanResponder: on Android a plain tap never grants us the responder
  // (see onStartShouldSetPanResponder above), and touch events fire either
  // way. A paging swipe ends in a native touch-cancel, so it can't register
  // as a tap.
  function handleTouchStart(e: { nativeEvent: { touches: readonly { pageX: number; pageY: number }[] } }) {
    const touches = e.nativeEvent.touches
    if (touches.length === 1) {
      z.touchStart = { x: touches[0].pageX, y: touches[0].pageY, at: Date.now() }
    } else {
      // A second finger means pinch, not tap.
      z.touchStart = null
    }
  }

  function handleTouchEnd(e: { nativeEvent: { pageX: number; pageY: number; touches: readonly unknown[] } }) {
    if (e.nativeEvent.touches.length > 0) return
    const start = z.touchStart
    z.touchStart = null
    if (!start) return
    const movedTooFar = Math.hypot(e.nativeEvent.pageX - start.x, e.nativeEvent.pageY - start.y) > 10
    const now = Date.now()
    if (movedTooFar || now - start.at > DOUBLE_TAP_WINDOW_MS) return
    if (now - z.lastTapAt < DOUBLE_TAP_WINDOW_MS) {
      z.lastTapAt = 0
      animateTo(z.scale > 1 ? 1 : DOUBLE_TAP_SCALE)
    } else {
      z.lastTapAt = now
    }
  }

  return (
    <View
      style={[styles.page, { width }]}
      onLayout={(e) => {
        z.pageHeight = e.nativeEvent.layout.height
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        z.touchStart = null
      }}
      {...responder.panHandlers}
    >
      <Animated.View style={[styles.zoomContainer, { transform: [{ translateX }, { translateY }, { scale }] }]}>
        <Image
          // cacheKey strips the rotating ?token= (see PhotosScreen) so a
          // token refresh doesn't invalidate already-downloaded previews.
          source={{ uri: url, cacheKey: url.split('?')[0] }}
          style={styles.image}
          contentFit="contain"
          transition={100}
          onLoadStart={() => setLoading(true)}
          onLoad={() => setLoading(false)}
          onError={() => setLoading(false)}
          accessible
          accessibilityLabel={accessibilityLabel}
        />
      </Animated.View>
      {loading && (
        <View style={styles.pageLoader} pointerEvents="none">
          <ActivityIndicator size="large" color={colors.white} />
        </View>
      )}
    </View>
  )
}

// Per-photo metadata for viewers opened over mixed sources (the photos
// tab): entries line up with `urls` by index. Photos belonging to a post
// carry that post's id plus their raw asset path so the action bar and
// per-photo comments work; album assets carry neither — there is no
// backend object to like, favorite, or comment on.
interface ViewerItem {
  postId?: string
  assetUrl?: string
  // Absolute URL of the rendition worth saving to the device (the original,
  // not the preview shown in the pager). Falls back to the displayed URL.
  downloadUrl?: string
}

function PhotoActionsBar({
  url,
  postId,
  canComment,
  downloadUrl,
  onOpenComments,
}: {
  url: string
  postId?: string
  canComment: boolean
  downloadUrl: string
  onOpenComments: () => void
}) {
  const { t } = useTranslation()
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)

  // An unshared library item only has a reduced preview here, which must not
  // be saved as if it were the photo.
  const canDownload = !downloadUrl.includes('/api/personal-immich/')

  // Only media shared from a member's own Immich library has an original.
  const originalUrl = useUploadProcessing(url).originalUrl
  const [openingOriginal, setOpeningOriginal] = useState(false)

  async function handleOpenOriginal() {
    if (openingOriginal || !originalUrl) return
    setOpeningOriginal(true)
    try {
      await shareOriginal(originalUrl)
    } catch (err) {
      console.warn('ImageViewer: opening the original failed:', err)
      Alert.alert(t('common.error'), t('myImmich.originalFailed'))
    } finally {
      setOpeningOriginal(false)
    }
  }

  // Album photos without a post still get the bar (download only).
  const { data: post } = useQuery({
    queryKey: ['post', postId],
    queryFn: () => fetchPost(postId!),
    enabled: !!postId,
  })

  async function handleDownload() {
    if (downloading) return
    setDownloading(true)
    try {
      // writeOnly: add-to-library is all we need — avoids the scarier
      // full-library read permission prompt on iOS.
      const permission = await MediaLibrary.requestPermissionsAsync(true)
      if (!permission.granted) {
        Alert.alert(t('common.error'), t('imageViewer.downloadPermissionDenied'))
        return
      }
      const cleanPath = downloadUrl.split('?')[0]
      const filename = cleanPath.substring(cleanPath.lastIndexOf('/') + 1) || 'photo.jpg'
      const destination = new File(Paths.cache, filename)
      if (destination.exists) destination.delete()
      const file = await File.downloadFileAsync(downloadUrl, destination)
      // Class-based API — the legacy saveToLibraryAsync throws at runtime
      // on SDK 57.
      await MediaLibrary.Asset.create(file.uri)
      file.delete()
      Alert.alert(t('imageViewer.downloadSuccess'))
    } catch (err) {
      console.warn('ImageViewer: saving photo failed:', err)
      Alert.alert(t('common.error'), t('imageViewer.downloadError'))
    } finally {
      setDownloading(false)
    }
  }

  // Same optimistic patch PostCard applies, so the feed/detail caches stay
  // in sync with what the viewer shows. `post` is guaranteed loaded by the
  // time these are actually invoked, since the buttons below only render
  // once `post` is truthy.
  const likeMutation = useReactToPost(post!)
  const favoriteMutation = useToggleFavorite(post!)

  return (
    <>
      <View style={styles.actionBar}>
        {post && (
          <>
            <TouchableOpacity
              style={styles.actionBarButton}
              onPress={() => likeMutation.mutate(post.myReaction ?? 'LOVE')}
              onLongPress={() => setReactionPickerOpen(true)}
              disabled={likeMutation.isPending}
              hitSlop={8}
              accessibilityLabel={t('imageViewer.likeButton')}
              accessibilityState={{ selected: !!post.myReaction }}
            >
              {post.myReaction ? (
                <Text style={styles.reactionEmoji}>{REACTION_EMOJI[post.myReaction]}</Text>
              ) : (
                <Icon name="heart" size={22} color={colors.white} />
              )}
              {post.likeCount > 0 && <Text style={styles.actionBarCount}>{post.likeCount}</Text>}
            </TouchableOpacity>

            {canComment && (
              <TouchableOpacity
                style={styles.actionBarButton}
                onPress={onOpenComments}
                hitSlop={8}
                accessibilityLabel={t('imageViewer.commentsButton')}
              >
                <Icon name="message-circle" size={22} color={colors.white} />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.actionBarButton}
              onPress={() => favoriteMutation.mutate()}
              disabled={favoriteMutation.isPending}
              hitSlop={8}
              accessibilityLabel={t('imageViewer.favoriteButton')}
              accessibilityState={{ selected: !!post.favoritedByMe }}
            >
              <Icon
                name="bookmark"
                size={22}
                filled={!!post.favoritedByMe}
                color={post.favoritedByMe ? colors.primary : colors.white}
              />
            </TouchableOpacity>
          </>
        )}

        {originalUrl && (
          <TouchableOpacity
            style={styles.actionBarButton}
            onPress={handleOpenOriginal}
            disabled={openingOriginal}
            hitSlop={8}
            accessibilityRole="button"
          >
            {openingOriginal ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <Icon name="external-link" size={22} color={colors.white} />
            )}
            <Text style={styles.actionBarCount}>{t('myImmich.openOriginal')}</Text>
          </TouchableOpacity>
        )}

        {canDownload && (
          <TouchableOpacity
            style={styles.actionBarButton}
            onPress={handleDownload}
            disabled={downloading}
            hitSlop={8}
            accessibilityLabel={t('imageViewer.downloadButton')}
          >
            {downloading ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <Icon name="download" size={22} color={colors.white} />
            )}
          </TouchableOpacity>
        )}
      </View>

      <ReactionPicker
        visible={reactionPickerOpen}
        onSelect={(type) => {
          setReactionPickerOpen(false)
          likeMutation.mutate(type)
        }}
        onClose={() => setReactionPickerOpen(false)}
      />
    </>
  )
}

export function ImageViewerScreen() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const { urls, initialIndex = 0, postId, assetUrls, items } = route.params
  const { width } = useWindowDimensions()
  const [currentIndex, setCurrentIndex] = useState(initialIndex)
  const [commentsVisible, setCommentsVisible] = useState(false)
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null)

  // Post-context callers (PostCard, PostDetail) pass one postId + parallel
  // assetUrls; the photos tab passes per-index `items` instead, since its
  // grid mixes photos from different posts and albums.
  const currentItem: ViewerItem | undefined = items?.[currentIndex]
  const currentPostId: string | undefined = items ? currentItem?.postId : postId
  const currentAssetUrl: string | undefined = items ? currentItem?.assetUrl : assetUrls?.[currentIndex]
  const canComment = !!currentPostId && !!currentAssetUrl
  const currentDownloadUrl: string = currentItem?.downloadUrl ?? urls[currentIndex]
  const { data: mediaPost } = useQuery({
    queryKey: ['post', currentPostId],
    queryFn: () => fetchPost(currentPostId!),
    enabled: !!currentPostId,
  })

  // A zoomed photo owns its pans; the comments sheet owns its scrolling.
  const [isZoomed, setIsZoomed] = useState(false)
  const [dismissing, setDismissing] = useState(false)

  const isZoomedRef = useRef(false)
  function handleZoomChange(zoomed: boolean) {
    isZoomedRef.current = zoomed
    setIsZoomed(zoomed)
  }

  useEffect(() => removeDownloadedOriginals, [])

  useEffect(() => {
    ScreenOrientation.unlockAsync()
    return () => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
    }
  }, [])

  useEffect(() => {
    // Keep the current page aligned when the width changes on rotation.
    scrollViewRef.current?.scrollTo({ x: currentIndex * width, animated: false })
  }, [width])

  useEffect(() => {
    // Swiping to a different photo means the sheet no longer applies to it.
    setCommentsVisible(false)
  }, [currentIndex])

  function handleScroll(event: any) {
    const offsetX = event.nativeEvent.contentOffset.x
    const index = Math.round(offsetX / width)
    setCurrentIndex(index)
  }

  const content = (
    <SwipeToDismiss
      disabled={isZoomed || commentsVisible}
      onActiveChange={setDismissing}
      onClose={() => navigation.goBack()}
      topInset={90}
      bottomInset={100}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.closeButton} hitSlop={16}>
            <Icon name="x" size={24} color={colors.white} />
          </TouchableOpacity>
          {urls.length > 1 && (
            <Text style={styles.counter}>
              {currentIndex + 1} / {urls.length}
            </Text>
          )}
          <View style={styles.placeholder} />
        </View>

        <ScrollView
          ref={scrollViewRef}
          horizontal
          snapToInterval={width}
          snapToAlignment="start"
          disableIntervalMomentum
          showsHorizontalScrollIndicator={false}
          contentOffset={{ x: initialIndex * width, y: 0 }}
          decelerationRate="normal"
          scrollEventThrottle={16}
          onScroll={handleScroll}
          scrollEnabled={!isZoomed && !dismissing}
          style={styles.scrollView}
        >
          {urls.map((url: string, index: number) =>
            !isPageMounted(index, currentIndex) ? (
              // Same width as a page, so offsets and snapping are unchanged.
              <View key={`${url}-${index}`} style={[styles.page, { width }]} testID="image-viewer-placeholder" />
            ) : (
              <ProcessingPage key={`${url}-${index}`} url={url} width={width} isActive={index === currentIndex}>
                {isVideoUrl(url) ? (
                  <VideoPage
                    key={`${url}-${index}`}
                    url={url}
                    width={width}
                    isActive={index === currentIndex}
                    accessibilityLabel={t('imageViewer.videoAccessibilityLabel', {
                      index: index + 1,
                      total: urls.length,
                    })}
                  />
                ) : (
                  <ImagePage
                    key={`${url}-${index}`}
                    url={url}
                    width={width}
                    isActive={index === currentIndex}
                    onZoomChange={handleZoomChange}
                    accessibilityLabel={t('imageViewer.photoAccessibilityLabel', {
                      index: index + 1,
                      total: urls.length,
                    })}
                  />
                )}
              </ProcessingPage>
            )
          )}
        </ScrollView>

        {/* Remount per post so the bar never briefly shows the previous
              post's counts while swiping across posts in the photos tab.
              Without a post it still renders (download-only). */}
        <PhotoActionsBar
          key={currentPostId ?? 'no-post'}
          url={urls[currentIndex]}
          postId={currentPostId}
          canComment={canComment}
          downloadUrl={currentDownloadUrl}
          onOpenComments={() => setCommentsVisible(true)}
        />

        {canComment && (
          <PhotoCommentsSheet
            visible={commentsVisible}
            onClose={() => setCommentsVisible(false)}
            postId={currentPostId!}
            assetUrl={currentAssetUrl!}
          />
        )}
      </SafeAreaView>
    </SwipeToDismiss>
  )
  return (
    <UploadProcessingContext.Provider value={mediaPost?.uploadProcessing}>{content}</UploadProcessingContext.Provider>
  )
}

function PhotoCommentsSheet({
  visible,
  onClose,
  postId,
  assetUrl,
}: {
  visible: boolean
  onClose: () => void
  postId: string
  assetUrl: string
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const [commentText, setCommentText] = useState('')

  const { data: comments, isLoading } = useQuery({
    queryKey: ['comments', postId, assetUrl],
    queryFn: () => fetchComments(postId, assetUrl),
    enabled: visible,
  })

  function invalidateComments() {
    queryClient.invalidateQueries({ queryKey: ['comments', postId] })
    queryClient.invalidateQueries({ queryKey: ['post', postId] })
    queryClient.invalidateQueries({ queryKey: ['posts'] })
  }

  const commentMutation = useMutation({
    mutationFn: (content: string) => createComment(postId, { content, assetUrl }),
    onSuccess: () => {
      setCommentText('')
      invalidateComments()
    },
    onError: (err: any) => {
      Alert.alert(t('common.error'), err.response?.data?.error || err.message || t('common.tryAgain'))
    },
  })

  const deleteCommentMutation = useMutation({
    mutationFn: (commentId: string) => deleteComment(commentId),
    onSuccess: () => invalidateComments(),
    onError: (err: any) => {
      Alert.alert(t('common.error'), err.response?.data?.error || err.message || t('postDetail.alerts.deleteFailed'))
    },
  })

  function confirmDelete(commentId: string) {
    Alert.alert(t('postDetail.deleteCommentConfirmTitle'), t('postDetail.deleteCommentConfirmMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: () => deleteCommentMutation.mutate(commentId) },
    ])
  }

  function submitComment() {
    const trimmed = commentText.trim()
    if (!trimmed) return
    commentMutation.mutate(trimmed)
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={sheetStyles.overlay} behavior="padding">
        <TouchableOpacity style={sheetStyles.backdrop} activeOpacity={1} onPress={onClose} />
        <View style={sheetStyles.sheet}>
          <View style={sheetStyles.handle} />
          <View style={sheetStyles.headerRow}>
            <Text style={sheetStyles.title}>{t('imageViewer.commentsTitle')}</Text>
            <TouchableOpacity onPress={onClose} hitSlop={12}>
              <Icon name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <FlatList
            data={comments || []}
            keyExtractor={(item) => item.id}
            style={sheetStyles.list}
            contentContainerStyle={sheetStyles.listContent}
            ListEmptyComponent={
              isLoading ? undefined : <Text style={sheetStyles.emptyText}>{t('imageViewer.noComments')}</Text>
            }
            renderItem={({ item }) => (
              <View style={sheetStyles.commentItem}>
                <Avatar name={item.author.name} avatarUrl={item.author.avatarUrl} size={32} />
                <View style={sheetStyles.commentBody}>
                  <View style={sheetStyles.commentBubble}>
                    <Text style={sheetStyles.commentAuthor}>{item.author.name}</Text>
                    <Text style={sheetStyles.commentText}>{item.content}</Text>
                  </View>
                  <View style={sheetStyles.commentMetaRow}>
                    <Text style={sheetStyles.commentTime}>{withVia(formatRelativeDate(item.createdAt), item, t)}</Text>
                    {item.authorId === user?.id && (
                      <TouchableOpacity onPress={() => confirmDelete(item.id)}>
                        <Text style={sheetStyles.commentDelete}>{t('common.delete')}</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </View>
            )}
          />

          <View style={sheetStyles.inputRow}>
            <Avatar name={user?.name || '?'} avatarUrl={user?.avatarUrl} size={32} />
            <TextInput
              style={sheetStyles.input}
              placeholder={t('postDetail.commentPlaceholder')}
              placeholderTextColor={colors.textMuted}
              value={commentText}
              onChangeText={setCommentText}
              multiline
            />
            <TouchableOpacity
              style={[sheetStyles.sendButton, !commentText.trim() && sheetStyles.sendButtonDisabled]}
              onPress={submitComment}
              disabled={!commentText.trim() || commentMutation.isPending}
            >
              <Icon name="send" size={16} color={colors.white} />
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 24,
    paddingBottom: 12,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  counter: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.white,
    backgroundColor: 'rgba(255,255,255,0.15)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
  placeholder: {
    width: 40,
  },
  scrollView: {
    flex: 1,
  },
  page: {
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  zoomContainer: {
    width: '100%',
    height: '100%',
  },
  pageLoader: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingVertical: 12,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  actionBarButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 44,
    justifyContent: 'center',
  },
  actionBarCount: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.white,
  },
  reactionEmoji: {
    fontSize: 20,
  },
})

const sheetStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xxxl,
    borderTopRightRadius: radii.xxxl,
    maxHeight: '75%',
    paddingBottom: 20,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: colors.textTitle,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    padding: 16,
    gap: 14,
  },
  emptyText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: 20,
  },
  commentItem: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  commentBody: {
    flex: 1,
  },
  commentBubble: {
    backgroundColor: colors.bg,
    borderRadius: radii.xs,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    borderBottomRightRadius: radii.card,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  commentAuthor: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.textTitle,
    marginBottom: 3,
  },
  commentText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textTitle,
    lineHeight: 20,
  },
  commentMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 4,
    marginLeft: 4,
  },
  commentTime: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.textMuted,
  },
  commentDelete: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: colors.textMuted,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  input: {
    flex: 1,
    backgroundColor: colors.bg,
    borderRadius: radii.xl,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textTitle,
    borderWidth: 1,
    borderColor: colors.border,
    maxHeight: 90,
  },
  sendButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: colors.border,
  },
})
