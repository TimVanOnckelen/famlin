import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { uiStyle } from '@/constants/uiStyle'
import { REACTION_EMOJI } from '@/constants/reactions'
import { Icon } from '@/components/Icon'
import { ReactorStack } from '@/components/ReactorStack'
import { Button } from '@/components/style/Button'
import { Post } from '@/types'
import { fonts } from '../constants/fonts'
import { radii } from '../constants/radii'

export interface StyledPostActionsProps {
  post: Post
  onLike: () => void
  onLikeLong: () => void
  onComments: () => void
  onFavorite: () => void
  onShowReactors: () => void
  likeDisabled?: boolean
  favoriteDisabled?: boolean
}

// The action row of a post card in Social, Famlin 95, Glossy '07 and Glass, following
// each phone design: Social's three equal text buttons under a counts line,
// Famlin 95's three raised buttons ("Love 7", pressed while on), Glass's grey
// pills with the favorite button at the end. Flat keeps PostCard's own row.
export function StyledPostActions(props: StyledPostActionsProps) {
  const current = uiStyle.current
  if (current === 'bevel') return <BevelActions {...props} />
  if (current === 'glass') return <GlassActions {...props} />
  if (current === 'glossy') return <GlossyActions {...props} />
  return <SocialActions {...props} />
}

function ReactionGlyph({ post, color, size }: { post: Post; color: string; size: number }) {
  return post.myReaction ? (
    <Text style={{ fontSize: size }}>{REACTION_EMOJI[post.myReaction]}</Text>
  ) : (
    <Icon name="heart" size={size} color={color} />
  )
}

function SocialActions({
  post,
  onLike,
  onLikeLong,
  onComments,
  onFavorite,
  onShowReactors,
  ...rest
}: StyledPostActionsProps) {
  const { t } = useTranslation()
  const reactors = post.recentReactors ?? []
  const loved = !!post.myReaction
  const loveColor = loved ? colors.love : colors.textMuted
  return (
    <View>
      {(post.likeCount > 0 || post.commentCount > 0) && (
        <View style={styles.summary}>
          <ReactorStack reactors={reactors} onPress={onShowReactors} />
          <Text style={[styles.summaryText, styles.summaryGrow]}>{post.likeCount > 0 ? post.likeCount : ''}</Text>
          {post.commentCount > 0 && (
            <Text style={styles.summaryText}>{t('feed.comments', { count: post.commentCount })}</Text>
          )}
        </View>
      )}
      <View style={styles.socialRow}>
        <TouchableOpacity
          style={styles.socialAction}
          onPress={onLike}
          onLongPress={onLikeLong}
          disabled={rest.likeDisabled}
          accessibilityState={{ selected: loved }}
        >
          <ReactionGlyph post={post} color={loveColor} size={18} />
          <Text style={[styles.socialText, loved && { color: colors.love }]}>{t('feed.love')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.socialAction} onPress={onComments}>
          <Icon name="message-circle" size={18} color={colors.textMuted} />
          <Text style={styles.socialText}>{t('feed.commentAction')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.socialAction}
          onPress={onFavorite}
          disabled={rest.favoriteDisabled}
          accessibilityState={{ selected: !!post.favoritedByMe }}
        >
          <Icon
            name="bookmark"
            size={18}
            filled={!!post.favoritedByMe}
            color={post.favoritedByMe ? colors.primary : colors.textMuted}
          />
          <Text style={styles.socialText}>{t('feed.favorite')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

function BevelActions({
  post,
  onLike,
  onLikeLong,
  onComments,
  onFavorite,
  likeDisabled,
  favoriteDisabled,
}: StyledPostActionsProps) {
  const { t } = useTranslation()
  return (
    <View style={styles.bevelRow}>
      <Button
        active={!!post.myReaction}
        style={styles.bevelButton}
        onPress={onLike}
        onLongPress={onLikeLong}
        disabled={likeDisabled}
        accessibilityState={{ selected: !!post.myReaction }}
      >
        <Text style={[styles.bevelText, !!post.myReaction && styles.bevelTextOn]} numberOfLines={1}>
          {`${t('feed.love')} ${post.likeCount}`}
        </Text>
      </Button>
      <Button style={styles.bevelButton} onPress={onComments}>
        <Text style={styles.bevelText} numberOfLines={1}>
          {`${t('feed.commentAction')} ${post.commentCount}`}
        </Text>
      </Button>
      <Button
        active={!!post.favoritedByMe}
        style={styles.bevelButton}
        onPress={onFavorite}
        disabled={favoriteDisabled}
        accessibilityState={{ selected: !!post.favoritedByMe }}
      >
        <Text style={[styles.bevelText, !!post.favoritedByMe && styles.bevelTextOn]} numberOfLines={1}>
          {t('feed.favorite')}
        </Text>
      </Button>
    </View>
  )
}

// Glossy '07: three equal glossy pills ("Love 7", "Comment 4", "Favorite"),
// the toggled ones in the accent with white text.
function GlossyActions({
  post,
  onLike,
  onLikeLong,
  onComments,
  onFavorite,
  likeDisabled,
  favoriteDisabled,
}: StyledPostActionsProps) {
  const { t } = useTranslation()
  const loved = !!post.myReaction
  const favorited = !!post.favoritedByMe
  return (
    <View style={styles.glossyRow}>
      <Button
        style={[styles.glossyPill, loved && styles.glossyPillOn]}
        onPress={onLike}
        onLongPress={onLikeLong}
        disabled={likeDisabled}
        accessibilityState={{ selected: loved }}
      >
        <Text style={[styles.glossyText, loved && styles.glossyTextOn]} numberOfLines={1}>
          {`${t('feed.love')} ${post.likeCount}`}
        </Text>
      </Button>
      <Button style={styles.glossyPill} onPress={onComments}>
        <Text style={styles.glossyText} numberOfLines={1}>
          {`${t('feed.commentAction')} ${post.commentCount}`}
        </Text>
      </Button>
      <Button
        style={[styles.glossyPill, favorited && styles.glossyPillOn]}
        onPress={onFavorite}
        disabled={favoriteDisabled}
        accessibilityState={{ selected: favorited }}
      >
        <Text style={[styles.glossyText, favorited && styles.glossyTextOn]} numberOfLines={1}>
          {t('feed.favorite')}
        </Text>
      </Button>
    </View>
  )
}

function GlassActions({
  post,
  onLike,
  onLikeLong,
  onComments,
  onFavorite,
  likeDisabled,
  favoriteDisabled,
}: StyledPostActionsProps) {
  const { t } = useTranslation()
  const loved = !!post.myReaction
  return (
    <View style={styles.glassRow}>
      <TouchableOpacity
        style={[styles.pill, loved && styles.pillLoved]}
        onPress={onLike}
        onLongPress={onLikeLong}
        disabled={likeDisabled}
        accessibilityState={{ selected: loved }}
      >
        <ReactionGlyph post={post} color={colors.textTitle} size={16} />
        <Text style={[styles.pillText, loved && { color: colors.love }]}>{post.likeCount}</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.pill}
        onPress={onComments}
        accessibilityLabel={t('feed.comments', { count: post.commentCount })}
      >
        <Icon name="message-circle" size={16} color={colors.textTitle} />
        <Text style={styles.pillText}>{post.commentCount}</Text>
      </TouchableOpacity>
      <View style={styles.glassSpacer} />
      <TouchableOpacity
        style={[styles.pill, styles.pillSquare]}
        onPress={onFavorite}
        disabled={favoriteDisabled}
        accessibilityLabel={t('feed.favorite')}
        accessibilityState={{ selected: !!post.favoritedByMe }}
      >
        <Icon
          name="bookmark"
          size={16}
          filled={!!post.favoritedByMe}
          color={post.favoritedByMe ? colors.primary : colors.textTitle}
        />
      </TouchableOpacity>
    </View>
  )
}

const styles = StyleSheet.create({
  glossyRow: { flexDirection: 'row', gap: 6, padding: 10 },
  glossyPill: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.chipBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glossyPillOn: { backgroundColor: colors.primary },
  glossyText: { fontFamily: fonts.bold, fontSize: 14, color: colors.textTitle },
  glossyTextOn: { color: colors.white },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
  summaryText: { fontFamily: fonts.regular, fontSize: 14, color: colors.textMuted },
  summaryGrow: { flexGrow: 1 },
  socialRow: {
    flexDirection: 'row',
    marginHorizontal: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  socialAction: {
    flex: 1,
    minHeight: 44,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  socialText: { fontFamily: fonts.bold, fontSize: 14, color: colors.textMuted },
  bevelRow: { flexDirection: 'row', gap: 4, padding: 8 },
  bevelButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 4,
    backgroundColor: colors.bevelFace,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bevelText: { fontFamily: fonts.regular, fontSize: 14, color: colors.textBody },
  bevelTextOn: { fontFamily: fonts.bold },
  glassRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 4,
    paddingTop: 10,
    paddingBottom: 4,
  },
  glassSpacer: { flexGrow: 1 },
  pill: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.chipBg,
  },
  pillLoved: { backgroundColor: colors.loveBg },
  pillSquare: { width: 44, paddingHorizontal: 0 },
  pillText: { fontFamily: fonts.bold, fontSize: 14, color: colors.textTitle },
})
