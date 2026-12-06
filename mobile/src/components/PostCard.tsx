import { UploadProcessingContext } from '@/hooks/useUploadProcessing'
import React, { useState } from 'react'
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { Icon } from '@/components/Icon'
import { MediaThumbnail } from '@/components/MediaThumbnail'
import { Avatar } from '@/components/Avatar'
import { PostLocationPreview } from '@/components/PostLocationPreview'
import { ReactionPicker } from '@/components/ReactionPicker'
import { ReactionsModal } from '@/components/ReactionsModal'
import { ReactorStack } from '@/components/ReactorStack'
import { Scrim } from '@/components/Scrim'
import { postTypeRenderers } from '@/components/postTypes'
import { TripCard } from '@/components/TripCard'
import { GiftListCard } from '@/components/GiftListCard'
import { AlbumCard } from '@/components/AlbumCard'
import { Post, PostPerson, ReactionType } from '@/types'
import { REACTION_EMOJI } from '@/constants/reactions'
import { getUploadUrl } from '@/api/uploads'
import { mediaTileProps, MediaTile } from '@/utils/media'
import { formatRelativeDate } from '@/i18n/utils'
import { useReactToPost, useToggleFavorite } from '@/hooks/usePostMutations'
import { CircleTag } from './CircleTag'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'
import { elevation } from '../constants/elevation'
import { Surface } from '@/components/style/Surface'
import { StyledPostActions } from '@/components/StyledPostActions'
import { uiStyle } from '@/constants/uiStyle'

const AVATAR_COLORS = [colors.primary, colors.primaryLight, '#4b8b5a', colors.primaryDark, colors.accent]

function getPersonAvatarInitial(label: string) {
  return label.charAt(0).toUpperCase()
}

function getPersonAvatarColor(label: string) {
  let hash = 0
  for (let i = 0; i < label.length; i++) {
    hash = label.charCodeAt(i) + ((hash << 5) - hash)
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]
}

// Past this many photos the collage becomes a horizontally scrolling gallery
// instead, matching the post detail screen and the comment cards.
const COLLAGE_MAX_PHOTOS = 4

// Multi-photo feed cards: one large tile + a stacked pair on the right (design 5a),
// the stacked pair's second tile showing "+N" once more photos exist than fit.
// Exactly two photos fall back to a plain 50/50 split since there's no third tile to stack.
function PhotoCollage({ photos, onPressPhoto }: { photos: MediaTile[]; onPressPhoto: (index: number) => void }) {
  if (photos.length === 2) {
    return (
      <View style={styles.collageRow}>
        {photos.map((photo, index) => (
          <TouchableOpacity
            key={photo.url}
            activeOpacity={0.95}
            style={styles.collageTileFlex}
            onPress={() => onPressPhoto(index)}
          >
            <MediaThumbnail {...photo} style={styles.collageImage} />
          </TouchableOpacity>
        ))}
      </View>
    )
  }

  // More photos than the collage can show at once: scroll them sideways so
  // every one is reachable from the card instead of hiding behind a "+N".
  if (photos.length > COLLAGE_MAX_PHOTOS) {
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.collageGallery}>
        {photos.map((photo, index) => (
          <TouchableOpacity
            key={photo.url}
            activeOpacity={0.95}
            style={styles.collageGalleryTile}
            onPress={() => onPressPhoto(index)}
          >
            <MediaThumbnail {...photo} style={styles.collageImage} />
          </TouchableOpacity>
        ))}
      </ScrollView>
    )
  }

  const stackPhotos = photos.slice(1, 3)
  const extraCount = photos.length - 3

  return (
    <View style={styles.collageRow}>
      <TouchableOpacity activeOpacity={0.95} style={styles.collageMainTile} onPress={() => onPressPhoto(0)}>
        <MediaThumbnail {...photos[0]} style={styles.collageImage} />
      </TouchableOpacity>
      <View style={styles.collageStack}>
        {stackPhotos.map((photo, i) => (
          <TouchableOpacity
            key={photo.url}
            activeOpacity={0.95}
            style={styles.collageStackTile}
            onPress={() => onPressPhoto(i + 1)}
          >
            <MediaThumbnail {...photo} style={styles.collageImage} />
            {i === stackPhotos.length - 1 && extraCount > 0 && (
              <View style={styles.collageMoreOverlay} pointerEvents="none">
                <Text style={styles.collageMoreText}>+{extraCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        ))}
      </View>
    </View>
  )
}

function PersonChip({ person }: { person: PostPerson }) {
  const displayName = person.userName || person.label
  const avatarUrl = person.userAvatarUrl

  if (avatarUrl) {
    const isExternal = avatarUrl.startsWith('http')
    return (
      <View style={styles.personChip}>
        <MediaThumbnail
          url={isExternal ? avatarUrl : getUploadUrl(avatarUrl, 'thumbnail')}
          fallbackUrl={isExternal ? undefined : getUploadUrl(avatarUrl)}
          style={styles.personAvatar}
        />
        <Text style={styles.personLabel} numberOfLines={1}>
          {person.label}
        </Text>
      </View>
    )
  }

  const initial = getPersonAvatarInitial(person.label)
  const bgColor = getPersonAvatarColor(person.label)

  return (
    <View style={styles.personChip}>
      <View style={[styles.personAvatar, { backgroundColor: bgColor }]}>
        <Text style={styles.personAvatarText}>{initial}</Text>
      </View>
      <Text style={styles.personLabel} numberOfLines={1}>
        {person.label}
      </Text>
    </View>
  )
}

// Memoized so a cache patch from a like/favorite tap (patchPostInCaches
// keeps unaffected posts' identity) only re-renders the affected card, not
// every mounted card in the list.
export const PostCard = React.memo(function PostCard({ post, showGroup = false }: { post: Post; showGroup?: boolean }) {
  // TRIP posts get a wholesale different card layout (gradient frame, its
  // own hero source, a follow/diary CTA instead of the usual comment
  // button) — delegate to the dedicated component before any of the
  // UPDATE/MILESTONE-shaped hooks/rendering in DefaultPostCard run, the same
  // precedent as web's PostCard. This wrapper itself calls no hooks, so
  // branching here on post.type can never violate the rules of hooks.
  if (post.type === 'TRIP') {
    return (
      <UploadProcessingContext.Provider value={post.uploadProcessing}>
        <TripCard post={post} showGroup={showGroup} />
      </UploadProcessingContext.Provider>
    )
  }

  // ALBUM posts likewise get their own card (collage hero, contributor stack,
  // an "Add photos"/"Open album" CTA) — its photo contributions live as
  // metadata comments and must never surface in a generic inline comment list.
  if (post.type === 'ALBUM') {
    return (
      <UploadProcessingContext.Provider value={post.uploadProcessing}>
        <AlbumCard post={post} showGroup={showGroup} />
      </UploadProcessingContext.Provider>
    )
  }

  // GIFT_LIST posts open their own screen (wishlists, the draw).
  if (post.type === 'GIFT_LIST') {
    return <GiftListCard post={post} showGroup={showGroup} />
  }

  return (
    <UploadProcessingContext.Provider value={post.uploadProcessing}>
      <DefaultPostCard post={post} showGroup={showGroup} />
    </UploadProcessingContext.Provider>
  )
})

function DefaultPostCard({ post, showGroup = false }: { post: Post; showGroup?: boolean }) {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const isMilestone = post.type === 'MILESTONE'
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false)
  const [reactionsModalOpen, setReactionsModalOpen] = useState(false)

  const allPhotoUrls = post.uploadedAssetUrls.map((url) => getUploadUrl(url))
  const fullscreenUrls = allPhotoUrls
  // Collage tiles load the 400px thumbnail variant (see mediaTileProps); the
  // single-photo hero and the fullscreen viewer keep the display copy.
  const tilePhotos = post.uploadedAssetUrls.map(mediaTileProps)

  const likeMutation = useReactToPost(post)

  function selectReaction(type: ReactionType) {
    setReactionPickerOpen(false)
    likeMutation.mutate(type)
  }

  const favoriteMutation = useToggleFavorite(post)

  function openFullscreen(index: number) {
    navigation.navigate('ImageViewer', {
      urls: fullscreenUrls,
      assetUrls: post.uploadedAssetUrls,
      postId: post.id,
      initialIndex: index,
    })
  }

  function openDetail() {
    navigation.navigate('PostDetail', { postId: post.id })
  }

  const hasPhotos = allPhotoUrls.length > 0
  // Social, Famlin 95 and Glass draw their own action row (see the phone designs).
  const styledActions =
    uiStyle.current === 'social' ||
    uiStyle.current === 'bevel' ||
    uiStyle.current === 'glass' ||
    uiStyle.current === 'glossy'
  const glassCard = uiStyle.current === 'glass'
  const reactors = post.recentReactors ?? []
  const TypeCardBody = postTypeRenderers[post.type]?.CardBody
  // Both context tags travel together: which family this post belongs to
  // (shown when the surrounding list spans several — multi-group feed,
  // favorites) and which Circle it was shared with (when it wasn't shared
  // with everyone).
  const groupTag = (
    <>
      {showGroup && post.group && (
        <View style={styles.groupTag}>
          <Text style={styles.groupTagText} numberOfLines={1}>
            {post.group.name}
          </Text>
        </View>
      )}
      <CircleTag post={post} />
    </>
  )

  return (
    <Surface
      variant="card"
      style={[styles.postCard, isMilestone && !hasPhotos && styles.milestoneCard, glassCard && styles.postCardGlass]}
    >
      {hasPhotos && (
        <View style={glassCard ? styles.heroGlass : undefined}>
          {allPhotoUrls.length > 1 ? (
            <PhotoCollage photos={tilePhotos} onPressPhoto={openFullscreen} />
          ) : (
            <TouchableOpacity activeOpacity={0.95} onPress={() => openFullscreen(0)}>
              <MediaThumbnail url={allPhotoUrls[0]} style={styles.heroImage} />
            </TouchableOpacity>
          )}

          {isMilestone && !!post.content && (
            <View style={styles.heroScrim} pointerEvents="none">
              <Scrim />
              <Text style={styles.heroMilestoneTitle} numberOfLines={2}>
                {post.content}
              </Text>
            </View>
          )}

          <View style={styles.heroTopLeft} pointerEvents="none">
            {isMilestone && (
              <View style={styles.milestoneBadge}>
                <View style={styles.milestoneBadgePill}>
                  <Icon name="gift" size={12} color={colors.milestoneText} />
                  <Text style={styles.milestoneBadgeText}>{t('feed.milestoneBadge')}</Text>
                </View>
              </View>
            )}
            <View style={styles.authorChip}>
              <Avatar name={post.author.name} avatarUrl={post.author.avatarUrl} size={22} />
              <Text style={styles.authorChipName} numberOfLines={1}>
                {post.author.name}
              </Text>
            </View>
          </View>

          <View style={styles.heroTopRight}>
            {allPhotoUrls.length > 1 && (
              <View style={styles.photoCountBadge} pointerEvents="none">
                <Icon name="image" size={13} color={colors.white} />
                <Text style={styles.photoCountText}>{allPhotoUrls.length}</Text>
              </View>
            )}
            {!styledActions && (
              <TouchableOpacity
                style={styles.heroBookmark}
                onPress={() => favoriteMutation.mutate()}
                disabled={favoriteMutation.isPending}
                accessibilityLabel={t('feed.favorite')}
                accessibilityState={{ selected: !!post.favoritedByMe }}
              >
                <Icon
                  name="bookmark"
                  size={16}
                  filled={!!post.favoritedByMe}
                  color={post.favoritedByMe ? colors.primary : colors.textMuted}
                />
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      <TouchableOpacity activeOpacity={0.95} onPress={openDetail} style={styles.cardBody}>
        {!hasPhotos && (
          <>
            {isMilestone && (
              <View style={styles.milestoneBadgeRow}>
                <View style={styles.milestoneBadgePill}>
                  <Icon name="gift" size={12} color={colors.milestoneText} />
                  <Text style={styles.milestoneBadgeText}>{t('feed.milestoneBadge')}</Text>
                </View>
              </View>
            )}

            <View style={styles.authorRow}>
              <Avatar name={post.author.name} avatarUrl={post.author.avatarUrl} size={44} />
              <View style={styles.authorInfo}>
                <Text style={styles.authorName}>{post.author.name}</Text>
                <Text style={styles.postTime}>
                  {formatRelativeDate(post.createdAt)}
                  {post.editedAt ? ` · ${t('common.edited')}` : ''}
                </Text>
              </View>
              {groupTag}
              <TouchableOpacity
                onPress={() => favoriteMutation.mutate()}
                disabled={favoriteMutation.isPending}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel={t('feed.favorite')}
                accessibilityState={{ selected: !!post.favoritedByMe }}
              >
                <Icon
                  name="bookmark"
                  size={20}
                  filled={!!post.favoritedByMe}
                  color={post.favoritedByMe ? colors.primary : colors.textMuted}
                />
              </TouchableOpacity>
            </View>
          </>
        )}

        {isMilestone
          ? !hasPhotos && <Text style={styles.milestoneTitle}>{post.content}</Text>
          : !!post.content && <Text style={styles.postContent}>{post.content}</Text>}

        {/* Registry entry for post.type (e.g. POLL) — renders below the
            content above, which for a poll is already the question, so this
            must not repeat it. Unregistered/unknown types render nothing
            extra here, which is the required forward-compat fallback. */}
        {TypeCardBody && <TypeCardBody post={post} />}

        {/* Author-only: present when this post was cross-posted to more than
            one family — the server only includes it for the viewer who
            authored the post. */}
        {!!post.sharedWithGroups && post.sharedWithGroups.length > 1 && (
          <View style={styles.sharedWithRow}>
            <Icon name="share-2" size={12} color={colors.textMuted} />
            <Text style={styles.sharedWithText} numberOfLines={1}>
              {t('feed.sharedWithGroups', {
                names: post.sharedWithGroups.map((g) => g.name).join(', '),
              })}
            </Text>
          </View>
        )}

        {hasPhotos && (
          <View style={styles.metaRow}>
            <Text style={styles.postTime}>
              {formatRelativeDate(post.createdAt)}
              {post.editedAt ? ` · ${t('common.edited')}` : ''}
            </Text>
            {groupTag}
          </View>
        )}

        {post.latitude != null && post.longitude != null && (
          <PostLocationPreview
            latitude={post.latitude}
            longitude={post.longitude}
            locationName={post.locationName}
            mapHeight={100}
          />
        )}

        {post.people && post.people.length > 0 && (
          <View style={styles.peopleContainer} accessible={true} accessibilityLabel={t('feed.peopleInPost')}>
            {post.people.map((person) => (
              <PersonChip key={person.id} person={person} />
            ))}
          </View>
        )}
      </TouchableOpacity>

      {styledActions ? (
        <StyledPostActions
          post={post}
          onLike={() => likeMutation.mutate(post.myReaction ?? 'LOVE')}
          onLikeLong={() => setReactionPickerOpen(true)}
          onComments={openDetail}
          onFavorite={() => favoriteMutation.mutate()}
          onShowReactors={() => setReactionsModalOpen(true)}
          likeDisabled={likeMutation.isPending}
          favoriteDisabled={favoriteMutation.isPending}
        />
      ) : (
        <View style={[styles.actionsRow, isMilestone && !hasPhotos && styles.actionsRowMilestone]}>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => likeMutation.mutate(post.myReaction ?? 'LOVE')}
            onLongPress={() => setReactionPickerOpen(true)}
            disabled={likeMutation.isPending}
          >
            {post.myReaction ? (
              <Text style={styles.reactionEmoji}>{REACTION_EMOJI[post.myReaction]}</Text>
            ) : (
              <Icon name="heart" size={18} color={colors.textMuted} />
            )}
            <Text style={[styles.actionText, post.myReaction && styles.actionTextActive]}>{post.likeCount}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionButton} onPress={openDetail}>
            <Icon name="message-circle" size={18} color={colors.textMuted} />
            <Text style={styles.actionText}>{t('feed.comments', { count: post.commentCount })}</Text>
          </TouchableOpacity>
          {reactors.length > 0 && (
            <View style={styles.reactorArea}>
              <ReactorStack reactors={reactors} onPress={() => setReactionsModalOpen(true)} />
            </View>
          )}
        </View>
      )}

      <ReactionPicker
        visible={reactionPickerOpen}
        onSelect={selectReaction}
        onClose={() => setReactionPickerOpen(false)}
      />
      <ReactionsModal postId={reactionsModalOpen ? post.id : null} onClose={() => setReactionsModalOpen(false)} />
    </Surface>
  )
}

const styles = StyleSheet.create({
  postCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.feedBlock,
    overflow: 'hidden',
    ...elevation.card,
  },
  // Glass: 6px of card around a 20px-rounded photo.
  postCardGlass: { padding: 6 },
  heroGlass: { borderRadius: 20, overflow: 'hidden' },
  milestoneCard: {
    backgroundColor: colors.milestoneBg,
    borderWidth: 1.5,
    borderColor: colors.milestone,
  },
  heroImage: {
    width: '100%',
    aspectRatio: 3 / 2,
  },
  heroScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 40,
    paddingHorizontal: 14,
    paddingBottom: 12,
    justifyContent: 'flex-end',
  },
  heroMilestoneTitle: {
    fontFamily: fonts.black,
    fontSize: 23,
    color: colors.white,
    letterSpacing: -0.3,
    paddingRight: 48,
  },
  heroTopLeft: {
    position: 'absolute',
    top: 10,
    left: 10,
    alignItems: 'flex-start',
    gap: 6,
  },
  authorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: radii.pill,
    paddingVertical: 3,
    paddingLeft: 3,
    paddingRight: 10,
    maxWidth: 220,
  },
  authorChipName: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: colors.textTitle,
  },
  heroTopRight: {
    position: 'absolute',
    top: 10,
    right: 10,
    alignItems: 'flex-end',
    gap: 8,
  },
  heroBookmark: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: radii.pill,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  photoCountText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: colors.white,
  },
  collageRow: {
    flexDirection: 'row',
    height: 280,
    gap: 2,
  },
  collageGallery: {
    height: 280,
    gap: 2,
  },
  collageGalleryTile: {
    width: 240,
    height: '100%',
  },
  collageTileFlex: {
    flex: 1,
  },
  collageMainTile: {
    flex: 1.5,
  },
  collageStack: {
    flex: 1,
    gap: 2,
  },
  collageStackTile: {
    flex: 1,
  },
  collageImage: {
    width: '100%',
    height: '100%',
  },
  collageMoreOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(20,10,5,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  collageMoreText: {
    fontFamily: fonts.extrabold,
    fontSize: 20,
    color: colors.white,
  },
  cardBody: {
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  milestoneBadge: {
    alignSelf: 'flex-start',
  },
  milestoneBadgeRow: {
    marginBottom: 10,
  },
  milestoneBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.milestone,
    paddingHorizontal: 13,
    paddingVertical: 4,
    borderRadius: radii.pill,
    alignSelf: 'flex-start',
  },
  milestoneBadgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 11,
    color: colors.milestoneText,
    letterSpacing: 0.3,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
  },
  authorInfo: {
    flex: 1,
  },
  authorName: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textTitle,
  },
  postTime: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 2,
    marginBottom: 8,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  groupTag: {
    backgroundColor: colors.primaryTint,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
    maxWidth: 130,
    marginBottom: 6,
  },
  groupTagText: {
    fontFamily: fonts.extrabold,
    fontSize: 11,
    color: colors.primaryDark,
  },
  postContent: {
    fontFamily: fonts.regular,
    fontSize: 17,
    color: colors.textBody,
    lineHeight: 26,
    marginBottom: 6,
  },
  milestoneTitle: {
    fontFamily: fonts.black,
    fontSize: 23,
    color: colors.textTitle,
    marginBottom: 6,
    letterSpacing: -0.3,
  },
  sharedWithRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 6,
  },
  sharedWithText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.textMuted,
    flexShrink: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 4,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
    paddingBottom: 10,
    marginHorizontal: 14,
    marginTop: 4,
  },
  actionsRowMilestone: {
    borderTopColor: colors.milestoneDivider,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.sm,
  },
  actionText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.textMuted,
  },
  actionTextActive: {
    color: colors.primary,
  },
  reactorArea: {
    marginLeft: 'auto',
    justifyContent: 'center',
  },
  reactionEmoji: {
    fontSize: 18,
  },
  peopleContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
    marginBottom: 4,
  },
  personChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    paddingVertical: 4,
    paddingLeft: 4,
    paddingRight: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  personAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.border,
  },
  personAvatarText: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    color: colors.white,
  },
  personLabel: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textTitle,
    maxWidth: 120,
  },
})
