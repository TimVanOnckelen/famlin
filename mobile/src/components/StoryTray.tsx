import React from 'react'
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native'
import { Image } from 'expo-image'
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg'
import { useNavigation } from '@react-navigation/native'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fetchStoryHighlights, fetchStoryTray, type StoryTrayAuthor } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { uiStyle } from '@/constants/uiStyle'
import { Avatar } from '@/components/Avatar'
import { Icon } from '@/components/Icon'
import { Button } from '@/components/style/Button'
import { bevelOuterStyle, BevelInner } from '@/components/style/bevel'
import { getUploadUrl } from '@/api/uploads'
import { cachedMediaSource } from '@/utils/media'
import { useAuthStore } from '@/stores/authStore'
import { isNotFoundError } from '@famlin/api-client'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { rememberNotFound, retryUnlessNotFound } from '@/utils/serverFeatures'
import { firstUnseenIndex, traySequences } from '@/utils/stories'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'

// Glass: the unseen ring is a gradient (design: conic orange → pink → purple →
// blue; approximated linearly, since SVG has no conic gradient), a seen one a
// quiet grey.
const GLASS_RING = ['#ff9f0a', '#ff375f', '#af52de', '#0a84ff']
function GlassRing({ seen, size, children }: { seen: boolean; size: number; children: React.ReactNode }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill} testID={seen ? 'ring-seen' : 'ring-unseen'}>
        <Defs>
          <LinearGradient id="storyRing" x1="0" y1="0" x2="1" y2="1">
            {GLASS_RING.map((c, i) => (
              <Stop key={c} offset={i / (GLASS_RING.length - 1)} stopColor={c} />
            ))}
          </LinearGradient>
        </Defs>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={size / 2 - 1.5}
          stroke={seen ? colors.border : 'url(#storyRing)'}
          strokeWidth={3}
          fill="none"
        />
      </Svg>
      {children}
    </View>
  )
}

// The story a tall Social card shows: the first one you haven't seen, else the first.
function coverStory(entry: StoryTrayAuthor) {
  return entry.stories.find((s) => !s.seen) ?? entry.stories[0]
}

// Story fetchers that remember a 404 for the server (issue #380), so later
// mounts on a server without stories don't ask again.
const trayFetcher = rememberNotFound('stories', fetchStoryTray)
const highlightsFetcher = rememberNotFound('stories', fetchStoryHighlights)

// The feed's story strip: a "your story" bubble to post one, every author
// with a live story (coloured ring while they have something you haven't
// seen), then the group's Highlights — pinned stories as one flat strip,
// newest first. Follows the feed's family filter, and hides entirely when
// none of the selected families has stories turned on — or the server
// lacks stories altogether (issue #380): nothing is fetched when it says so,
// and a 404 from a server too old to say hides the tray silently.
export function StoryTray({ groupIds, enabled: enabledProp }: { groupIds: string[]; enabled: boolean }) {
  const storiesSupport = useServerFeatureSupport('stories')
  const queriesEnabled = enabledProp && storiesSupport !== 'unsupported'
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const me = useAuthStore((state) => state.user)
  const current = uiStyle.current
  const groupKey = [...groupIds].sort().join(',') || 'all'

  const trayQuery = useQuery({
    queryKey: ['stories', 'tray', groupKey],
    queryFn: () => trayFetcher(groupIds),
    enabled: queriesEnabled,
    retry: retryUnlessNotFound,
    // A 404 is final: an older server without stories is never polled again.
    refetchInterval: (query) => (isNotFoundError(query.state.error) ? false : 60_000),
  })
  const highlightsQuery = useInfiniteQuery({
    queryKey: ['stories', 'highlights', groupKey],
    queryFn: ({ pageParam }) => highlightsFetcher(groupIds, pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: queriesEnabled,
    retry: retryUnlessNotFound,
  })

  if (!queriesEnabled || isNotFoundError(trayQuery.error) || isNotFoundError(highlightsQuery.error)) return null

  const authors = trayQuery.data?.authors ?? []
  const highlights = highlightsQuery.data?.pages.flatMap((p) => p.items) ?? []
  const myIndex = authors.findIndex((a) => a.author.id === me?.id)
  const others = authors.map((entry, index) => ({ entry, index })).filter(({ index }) => index !== myIndex)

  function openAuthor(index: number) {
    const sequences = traySequences(authors)
    navigation.navigate('StoryViewer', {
      sequences,
      startSequence: index,
      startIndex: firstUnseenIndex(sequences[index]),
    })
  }

  function compose() {
    navigation.navigate('StoryComposer', { defaultGroupIds: groupIds })
  }

  return (
    <View
      style={[
        styles.container,
        current === 'glass' && styles.containerGlass,
        current === 'bevel' && styles.containerBevel,
      ]}
    >
      {current === 'flat' || current === 'gloss' || current === 'glossy' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          <View style={styles.bubble}>
            <TouchableOpacity
              onPress={() => (myIndex >= 0 ? openAuthor(myIndex) : compose())}
              accessibilityLabel={myIndex >= 0 ? t('stories.viewYourStory') : t('stories.addStory')}
            >
              <View style={[styles.ring, myIndex >= 0 && styles.ringSeen]}>
                <Avatar name={me?.name || '?'} avatarUrl={me?.avatarUrl} size={58} />
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={styles.addBadge} onPress={compose} accessibilityLabel={t('stories.addStory')}>
              <Icon name="plus" size={14} color={colors.white} />
            </TouchableOpacity>
            <Text style={styles.name} numberOfLines={1}>
              {t('stories.yourStory')}
            </Text>
          </View>

          {others.map(({ entry, index }) => (
            <TouchableOpacity
              key={entry.author.id}
              style={styles.bubble}
              onPress={() => openAuthor(index)}
              accessibilityLabel={t(entry.hasUnseen ? 'stories.openUnseen' : 'stories.open', {
                name: entry.author.name,
              })}
            >
              <View style={[styles.ring, entry.hasUnseen ? styles.ringUnseen : styles.ringSeen]}>
                <Avatar name={entry.author.name} avatarUrl={entry.author.avatarUrl} size={58} />
              </View>
              <Text style={styles.name} numberOfLines={1}>
                {entry.author.name.split(' ')[0]}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={
            current === 'social' ? styles.socialRow : current === 'glass' ? styles.glassRow : styles.bevelRow
          }
        >
          {current === 'social' && (
            <TouchableOpacity
              style={[styles.socialCard, styles.socialCardYou]}
              onPress={() => (myIndex >= 0 ? openAuthor(myIndex) : compose())}
              accessibilityLabel={myIndex >= 0 ? t('stories.viewYourStory') : t('stories.addStory')}
            >
              {myIndex >= 0 && coverStory(authors[myIndex]) && (
                <Image
                  source={cachedMediaSource(getUploadUrl(coverStory(authors[myIndex]).imageUrl, 'thumbnail'))}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
              )}
              <View style={[styles.socialAvatar, { borderColor: colors.border }]}>
                <Avatar name={me?.name || '?'} avatarUrl={me?.avatarUrl} size={28} />
              </View>
              {myIndex < 0 && (
                <TouchableOpacity
                  style={styles.socialPlus}
                  onPress={compose}
                  accessibilityLabel={t('stories.addStory')}
                >
                  <Icon name="plus" size={22} color={colors.white} />
                </TouchableOpacity>
              )}
              <Text style={styles.socialName} numberOfLines={2}>
                {t('stories.yourStory')}
              </Text>
            </TouchableOpacity>
          )}
          {current === 'social' &&
            others.map(({ entry, index }) => {
              const cover = coverStory(entry)
              return (
                <TouchableOpacity
                  key={entry.author.id}
                  style={styles.socialCard}
                  onPress={() => openAuthor(index)}
                  accessibilityLabel={t(entry.hasUnseen ? 'stories.openUnseen' : 'stories.open', {
                    name: entry.author.name,
                  })}
                >
                  {cover && (
                    <Image
                      source={cachedMediaSource(getUploadUrl(cover.imageUrl, 'thumbnail'))}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                    />
                  )}
                  <View
                    style={[styles.socialAvatar, { borderColor: entry.hasUnseen ? colors.primary : colors.border }]}
                  >
                    <Avatar name={entry.author.name} avatarUrl={entry.author.avatarUrl} size={28} />
                  </View>
                  <Text style={styles.socialName} numberOfLines={2}>
                    {entry.author.name.split(' ')[0]}
                  </Text>
                </TouchableOpacity>
              )
            })}

          {current === 'glass' && (
            <>
              <TouchableOpacity
                style={styles.glassBubble}
                onPress={() => (myIndex >= 0 ? openAuthor(myIndex) : compose())}
                accessibilityLabel={myIndex >= 0 ? t('stories.viewYourStory') : t('stories.addStory')}
              >
                <GlassRing seen size={60}>
                  <Avatar name={me?.name || '?'} avatarUrl={me?.avatarUrl} size={48} />
                </GlassRing>
                <Text style={styles.glassName} numberOfLines={1}>
                  {t('stories.yourStory')}
                </Text>
              </TouchableOpacity>
              {others.map(({ entry, index }) => (
                <TouchableOpacity
                  key={entry.author.id}
                  style={styles.glassBubble}
                  onPress={() => openAuthor(index)}
                  accessibilityLabel={t(entry.hasUnseen ? 'stories.openUnseen' : 'stories.open', {
                    name: entry.author.name,
                  })}
                >
                  <GlassRing seen={!entry.hasUnseen} size={60}>
                    <Avatar name={entry.author.name} avatarUrl={entry.author.avatarUrl} size={48} />
                  </GlassRing>
                  <Text style={styles.glassName} numberOfLines={1}>
                    {entry.author.name.split(' ')[0]}
                  </Text>
                </TouchableOpacity>
              ))}
            </>
          )}

          {current === 'bevel' && (
            <>
              <Button
                style={styles.bevelTile}
                onPress={() => (myIndex >= 0 ? openAuthor(myIndex) : compose())}
                accessibilityLabel={myIndex >= 0 ? t('stories.viewYourStory') : t('stories.addStory')}
              >
                <View style={[styles.bevelAvatar, bevelOuterStyle('sunken')]}>
                  <Avatar name={me?.name || '?'} avatarUrl={me?.avatarUrl} size={36} />
                  <BevelInner kind="sunken" />
                </View>
                <Text style={styles.bevelName} numberOfLines={1}>
                  {t('stories.yourStory')}
                </Text>
              </Button>
              {others.map(({ entry, index }) => (
                <Button
                  key={entry.author.id}
                  style={styles.bevelTile}
                  active={false}
                  onPress={() => openAuthor(index)}
                  accessibilityLabel={t(entry.hasUnseen ? 'stories.openUnseen' : 'stories.open', {
                    name: entry.author.name,
                  })}
                >
                  <View style={[styles.bevelAvatar, bevelOuterStyle('sunken')]}>
                    <Avatar name={entry.author.name} avatarUrl={entry.author.avatarUrl} size={36} />
                    <BevelInner kind="sunken" />
                  </View>
                  <Text style={[styles.bevelName, entry.hasUnseen && styles.bevelNameUnseen]} numberOfLines={1}>
                    {entry.author.name.split(' ')[0]}
                  </Text>
                </Button>
              ))}
            </>
          )}
        </ScrollView>
      )}

      {highlights.length > 0 && (
        <View style={styles.highlights}>
          <Text style={styles.highlightsTitle}>{t('stories.highlights')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
            {highlights.map((story, i) => (
              <TouchableOpacity
                key={story.id}
                style={styles.highlight}
                onPress={() =>
                  navigation.navigate('StoryViewer', { sequences: [highlights], startSequence: 0, startIndex: i })
                }
                accessibilityLabel={t('stories.openHighlight', { name: story.author.name })}
              >
                <Image
                  source={cachedMediaSource(getUploadUrl(story.imageUrl, 'thumbnail'))}
                  style={styles.highlightImage}
                  contentFit="cover"
                />
              </TouchableOpacity>
            ))}
            {highlightsQuery.hasNextPage && (
              <TouchableOpacity
                style={[styles.highlight, styles.highlightMore]}
                onPress={() => highlightsQuery.fetchNextPage()}
                disabled={highlightsQuery.isFetchingNextPage}
              >
                <Text style={styles.highlightMoreText}>{t('stories.moreHighlights')}</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surface,
    borderRadius: uiStyle.current === 'social' ? radii.feedBlock : radii.card,
    paddingVertical: 12,
    marginBottom: uiStyle.current === 'social' ? 8 : 10,
    gap: 10,
  },
  row: {
    paddingHorizontal: 12,
    gap: 12,
  },
  // Glass and Famlin 95 draw the tray straight on the page, not in a white block.
  containerGlass: { backgroundColor: 'transparent', paddingVertical: 0, marginBottom: 0 },
  containerBevel: { backgroundColor: 'transparent', paddingVertical: 0, marginBottom: 0 },
  // Social: tall 100×170 photo cards, 8px apart.
  socialRow: { paddingHorizontal: 12, gap: 8 },
  socialCard: {
    width: 100,
    height: 170,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: colors.primaryTint,
  },
  socialCardYou: { backgroundColor: colors.iconButtonBg },
  socialAvatar: {
    position: 'absolute',
    top: 8,
    left: 8,
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  socialPlus: {
    position: 'absolute',
    top: 66,
    left: 30,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  socialName: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.white,
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  // Glass: 60px ringed circles, 14px apart.
  glassRow: { paddingHorizontal: 16, gap: 14 },
  glassBubble: { alignItems: 'center', gap: 5 },
  glassName: { fontFamily: fonts.regular, fontSize: 11, color: colors.textBody, maxWidth: 64 },
  // Famlin 95: 64px raised tiles with a sunken avatar well.
  bevelRow: { paddingHorizontal: 10, gap: 8 },
  bevelTile: {
    width: 64,
    padding: 4,
    gap: 3,
    alignItems: 'center',
    backgroundColor: colors.bevelFace,
  },
  bevelAvatar: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bevelWell,
  },
  bevelName: { fontFamily: fonts.regular, fontSize: 11, color: colors.textBody },
  bevelNameUnseen: { fontFamily: fonts.bold },
  bubble: {
    width: 70,
    alignItems: 'center',
    gap: 4,
  },
  ring: {
    padding: 3,
    borderRadius: 40,
    borderWidth: 2.5,
    borderColor: 'transparent',
  },
  // An unseen author's ring is the warm accent — the one signal the tray
  // exists to give; a seen author's goes quiet.
  ringUnseen: {
    borderColor: colors.accent,
  },
  ringSeen: {
    borderColor: colors.border,
  },
  addBadge: {
    position: 'absolute',
    top: 46,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.textBody,
    maxWidth: 70,
  },
  highlights: {
    gap: 6,
  },
  highlightsTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.textMuted,
    paddingHorizontal: 12,
  },
  highlight: {
    width: 64,
    height: 96,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.primaryTint,
  },
  highlightImage: {
    width: '100%',
    height: '100%',
  },
  highlightMore: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  highlightMoreText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.primary,
  },
})
