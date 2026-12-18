import React, { useState, useCallback, useEffect } from 'react'
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl, StatusBar } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useNavigation } from '@react-navigation/native'
import { FlashList } from '@shopify/flash-list'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { uiLayout, uiStyle } from '@/constants/uiStyle'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { BrandLogo } from '@/components/Logo'
import { getBranding } from '@/branding'
import { Icon } from '@/components/Icon'
import { PostCard } from '@/components/PostCard'
import { EmptyState } from '@/components/EmptyState'
import { StoryTray } from '@/components/StoryTray'
import { Surface } from '@/components/style/Surface'
import { FLOATING_BAR_CLEARANCE } from '@/components/style/FloatingTabBar'
import {
  BevelFeedHeader,
  FilterChip,
  GlossyFeedHeader,
  GlassFloatingButtons,
  GlassTitle,
  QuickLinks,
  SocialComposer,
  type FeedTool,
} from '@/components/style/FeedChrome'
import { useFeedFilterStore } from '@/stores/feedFilterStore'
import { OldServerBanner } from '@/components/OldServerBanner'
import { OutboxBanner } from '@/components/OutboxBanner'
import { ScrollDiagnosticsBar } from '@/components/ScrollDiagnosticsBar'
import { useScrollDiagnosticsStore } from '@/stores/scrollDiagnosticsStore'
import { scrollRecorderListProps } from '@/utils/scrollRecorder'
import { useCursorPagination } from '@/hooks/useCursorPagination'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { rememberNotFound, retryUnlessNotFound } from '@/utils/serverFeatures'
import { Group, Post } from '@/types'
import { getThemeScheme } from '@/themes'
import {
  fetchGroups,
  fetchUnreadNotificationCount,
  fetchOnThisDay,
  fetchMyCircles,
  fetchPosts,
} from '@famlin/api-client'

const postKeyExtractor = (item: Post) => item.id
// Separators between feed cells (see `listGap` in FeedScreen). Module-level
// so their identity is stable across renders.
const Gap8 = () => <View style={{ height: 8 }} />
const Gap10 = () => <View style={{ height: 10 }} />
const Gap14 = () => <View style={{ height: 14 }} />

// FlashList recycles a cell only into another cell of the same type, so a
// trip card isn't rebuilt from a photo post's view tree (or vice versa).
const postItemType = (item: Post) => item.type

export function FeedScreen() {
  const { t } = useTranslation()
  const brandName = getBranding()?.name ?? null
  // Where the tab bar sits is the theme's layout; how the feed looks is its
  // style. Social's top tab row draws the feed header (SocialHeader) itself;
  // the floating pill carries a search button.
  const topBar = uiLayout.current.mobileTabBar === 'top'
  const floatingBar = uiLayout.current.mobileTabBar === 'floating'
  const social = uiStyle.current === 'social'
  const bevel = uiStyle.current === 'bevel'
  // Glass's feed chrome (title, floating buttons); the top row's header replaces it.
  const glass = uiStyle.current === 'glass' && !topBar
  const glossy = uiStyle.current === 'glossy'
  const insets = useSafeAreaInsets()
  const setFeedFilter = useFeedFilterStore((s) => s.setGroupIds)
  const navigation = useNavigation<any>()
  // The feed is a filter over the user's families: empty selection = all of
  // them (the backend scopes to memberships), one or more = just those.
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([])
  // Circles narrow the feed further, to just those circles' posts. Separate
  // state from selectedGroupIds because the two mean opposite things: groups
  // widen the pool, circles narrow it.
  const [selectedCircleIds, setSelectedCircleIds] = useState<string[]>([])
  // Hidden tester tool, switched on from the profile screen (issue #357).
  const scrollDiagnostics = useScrollDiagnosticsStore((s) => s.enabled)

  const { data: groups } = useQuery({
    queryKey: ['groups'],
    queryFn: fetchGroups,
  })

  const { data: unreadCount } = useQuery({
    queryKey: ['unread-count'],
    queryFn: fetchUnreadNotificationCount,
    refetchInterval: 30000,
  })

  // Social's header and Glass's search button live outside this screen (the tab
  // bar) and open search for the family the feed is narrowed to.
  useEffect(() => {
    if (topBar || floatingBar) setFeedFilter(selectedGroupIds)
  }, [topBar, floatingBar, selectedGroupIds, setFeedFilter])

  const groupsLoaded = groups !== undefined
  const hasGroups = !!groups && groups.length > 0

  // Group-scoped affordances (members, on-this-day, search context) only
  // have one clear target when the filter narrows to exactly one family.
  const effectiveGroupIds = selectedGroupIds.length > 0 ? selectedGroupIds : (groups ?? []).map((g: Group) => g.id)
  const singleActiveGroup =
    effectiveGroupIds.length === 1 ? groups?.find((g: Group) => g.id === effectiveGroupIds[0]) : undefined

  // Only circles the viewer belongs to ever come back — a group member
  // outside a circle never learns it exists — so there's nothing to filter
  // out here. Scoped to the single narrowed family, mirroring how
  // on-this-day and search already work.
  // Never asked of a server that says it has no circles, and a 404 from one
  // too old to say just leaves no chips (issue #380).
  const circlesSupport = useServerFeatureSupport('circles')
  // The wiki's only way in; a server that doesn't list it never sees a
  // request (issue #380).
  const wikiSupport = useServerFeatureSupport('wiki')
  const { data: circles } = useQuery({
    queryKey: ['circles', singleActiveGroup?.id],
    queryFn: rememberNotFound('circles', () => fetchMyCircles(singleActiveGroup!.id)),
    enabled: !!singleActiveGroup && circlesSupport !== 'unsupported',
    retry: retryUnlessNotFound,
  })

  function toggleGroup(groupId: string) {
    setSelectedGroupIds((prev) => (prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]))
    // A circle belongs to one family, so a selection made under a different
    // family filter is no longer valid — and the server would 403 it.
    setSelectedCircleIds([])
  }

  function toggleCircle(circleId: string) {
    setSelectedCircleIds((prev) =>
      prev.includes(circleId) ? prev.filter((id) => id !== circleId) : [...prev, circleId]
    )
  }

  const { data: onThisDay } = useQuery({
    queryKey: ['onThisDay', singleActiveGroup?.id],
    queryFn: () => fetchOnThisDay(singleActiveGroup!.id),
    enabled: !!singleActiveGroup,
  })

  const {
    query,
    items: posts,
    onEndReached,
  } = useCursorPagination({
    queryKey: [
      'posts',
      [...selectedGroupIds].sort().join(',') || 'all',
      [...selectedCircleIds].sort().join(',') || 'all-circles',
    ],
    queryFn: (cursor) => fetchPosts({ groupIds: selectedGroupIds, circleIds: selectedCircleIds, cursor }),
    enabled: hasGroups,
  })
  const { isLoading, isRefetching, refetch } = query

  // Stories follow the same family filter, and only show when at least one
  // selected family has them turned on (an older server with no stories
  // reports no storiesEnabled at all, which reads as off).
  const storiesEnabled = (groups ?? []).some(
    (g: Group) => g.storiesEnabled && (selectedGroupIds.length === 0 || selectedGroupIds.includes(g.id))
  )

  // Search is still a per-group feature (the backend search endpoint requires
  // one group) — use the narrowed family, or fall back to the first one, the
  // same default the single-select feed had.
  const searchGroup = singleActiveGroup ?? groups?.[0]

  // Stable renderItem so PostCard's React.memo isn't defeated by a new
  // closure identity on every FeedScreen render.
  const showGroupTag = effectiveGroupIds.length > 1
  const renderPost = useCallback(
    ({ item }: { item: Post }) => <PostCard post={item} showGroup={showGroupTag} />,
    [showGroupTag]
  )

  function openMembers() {
    if (!singleActiveGroup) return
    navigation.navigate('GroupMembers', {
      groupId: singleActiveGroup.id,
      groupName: singleActiveGroup.name,
    })
  }

  const memberTool: FeedTool | null = singleActiveGroup
    ? { key: 'members', icon: 'users', label: t('feed.viewMembers'), onPress: openMembers }
    : null
  const searchTool: FeedTool | null = hasGroups
    ? {
        key: 'search',
        icon: 'search',
        label: t('search.title', { group: searchGroup?.name || '' }),
        onPress: () => navigation.navigate('Search', { groupId: searchGroup?.id, groupName: searchGroup?.name }),
      }
    : null
  const wikiTool: FeedTool | null =
    hasGroups && wikiSupport !== 'unsupported'
      ? {
          key: 'wiki',
          icon: 'book-open',
          label: t('wiki.title'),
          onPress: () => navigation.navigate('Wiki', { groupId: singleActiveGroup?.id }),
        }
      : null
  const favoritesTool: FeedTool = {
    key: 'favorites',
    icon: 'bookmark',
    label: t('feed.viewFavorites'),
    onPress: () => navigation.navigate('Favorites'),
  }
  const notificationsTool: FeedTool = {
    key: 'notifications',
    icon: 'bell',
    label: t('tabs.notifications'),
    onPress: () => navigation.navigate('Notifications'),
    badge: unreadCount || undefined,
  }
  const headerTools = [memberTool, searchTool, wikiTool, favoritesTool, notificationsTool].filter(
    (tool): tool is FeedTool => !!tool
  )
  // Social and Glass headers have no room for these, so they get a quiet row.
  const quickLinks = [favoritesTool, wikiTool, memberTool].filter((tool): tool is FeedTool => !!tool)
  const styledChips = bevel || glass || glossy

  const filterRows = (
    <>
      {hasGroups && groups!.length > 1 && (
        <View style={[styles.filterRow, bevel && styles.filterRowBevel, glass && styles.filterRowGlass]}>
          <FlatList
            horizontal
            data={[{ id: 'all', name: t('feed.allFamilies') } as Group, ...groups!]}
            keyExtractor={(item) => item.id}
            showsHorizontalScrollIndicator={false}
            renderItem={({ item }) => {
              const isAll = item.id === 'all'
              const isActive = isAll ? selectedGroupIds.length === 0 : selectedGroupIds.includes(item.id)
              const onPress = () => (isAll ? setSelectedGroupIds([]) : toggleGroup(item.id))
              if (styledChips) return <FilterChip label={item.name} active={isActive} onPress={onPress} />
              return (
                <TouchableOpacity
                  style={[styles.groupChip, isActive && styles.groupChipActive]}
                  onPress={onPress}
                  accessibilityState={{ selected: isActive }}
                >
                  <Text style={[styles.groupChipText, isActive && styles.groupChipTextActive]}>{item.name}</Text>
                </TouchableOpacity>
              )
            }}
            contentContainerStyle={[styles.groupList, bevel && styles.groupListBevel]}
          />
        </View>
      )}

      {!!circles && circles.length > 0 && (
        <View style={[styles.filterRow, bevel && styles.filterRowBevel, glass && styles.filterRowGlass]}>
          <FlatList
            horizontal
            data={circles}
            keyExtractor={(item) => item.id}
            showsHorizontalScrollIndicator={false}
            renderItem={({ item }) => {
              const isActive = selectedCircleIds.includes(item.id)
              if (styledChips)
                return <FilterChip circle label={item.name} active={isActive} onPress={() => toggleCircle(item.id)} />
              return (
                <TouchableOpacity
                  style={[styles.circleChip, isActive && styles.circleChipActive]}
                  onPress={() => toggleCircle(item.id)}
                  accessibilityState={{ selected: isActive }}
                >
                  <Text style={[styles.circleChipText, isActive && styles.circleChipTextActive]}>{item.name}</Text>
                </TouchableOpacity>
              )
            }}
            contentContainerStyle={[styles.groupList, bevel && styles.groupListBevel]}
          />
        </View>
      )}
    </>
  )

  // FlashList lays its cells out itself, so the content container's `gap`
  // doesn't apply between them: the same spacing comes from a separator, and
  // from a spacer under the header.
  const listGap = social ? 8 : bevel ? 10 : glass ? 14 : 10

  const list = (
    <FlashList
      // Remounted when the diagnostics toggle flips, so outside a diagnostics
      // session the list carries none of the recorder's handlers.
      key={scrollDiagnostics ? 'feed-diagnostics' : 'feed'}
      {...(scrollDiagnostics ? scrollRecorderListProps : undefined)}
      data={hasGroups ? posts : []}
      keyExtractor={postKeyExtractor}
      getItemType={postItemType}
      contentContainerStyle={[
        styles.feedList,
        bevel && styles.feedListBevel,
        glass && [styles.feedListGlass, { paddingTop: insets.top + 8 }],
        floatingBar && { paddingBottom: FLOATING_BAR_CLEARANCE + insets.bottom },
      ]}
      ItemSeparatorComponent={listGap === 8 ? Gap8 : listGap === 14 ? Gap14 : Gap10}
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={() => void refetch()}
          tintColor={colors.primary}
          progressViewOffset={glass ? insets.top + 8 : undefined}
        />
      }
      renderItem={renderPost}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      // Post cards are heavy (hero image, potentially a map WebView or a
      // video player). FlashList recycles the cells that scroll out of view
      // into the ones scrolling in instead of mounting new ones — the image
      // re-mounting the FlatList tuning (windowSize 11, Android-only
      // clipping) could only reduce. Components inside a card must therefore
      // not keep per-post state in a plain useState flag: key it on the post
      // or URL instead (see MediaThumbnail/Avatar).
      ListHeaderComponent={
        <>
          {glass && (
            <>
              <GlassTitle title={t('tabs.feed')} />
              {filterRows}
            </>
          )}
          {social && hasGroups && (
            <SocialComposer onCompose={() => navigation.navigate('NewPost')} links={topBar ? quickLinks : []} />
          )}
          {topBar && !social && hasGroups && <QuickLinks links={quickLinks} />}
          {glass && hasGroups && <QuickLinks links={quickLinks} />}
          {glossy && !topBar && hasGroups && <QuickLinks links={[...quickLinks, notificationsTool]} />}
          <OldServerBanner />
          <OutboxBanner />
          <StoryTray groupIds={selectedGroupIds} enabled={hasGroups && storiesEnabled} />
          {hasGroups && onThisDay && onThisDay.length > 0 ? (
            <TouchableOpacity
              style={styles.onThisDayBanner}
              onPress={() => navigation.navigate('PostDetail', { postId: onThisDay[0].id })}
            >
              <View style={styles.onThisDayIcon}>
                <Icon name="clock" size={20} color={colors.primary} />
              </View>
              <View style={styles.onThisDayText}>
                <Text style={styles.onThisDayTitle}>{t('feed.onThisDayTitle')}</Text>
                <Text style={styles.onThisDaySubtitle}>{t('feed.onThisDayCount', { count: onThisDay.length })}</Text>
              </View>
              <Icon name="chevron-right" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          ) : undefined}
          {hasGroups && posts.length > 0 && <View style={{ height: listGap }} />}
        </>
      }
      ListEmptyComponent={
        !groupsLoaded || (isLoading && hasGroups) ? undefined : !hasGroups ? (
          <EmptyState title={t('feed.noGroupsTitle')} subtitle={t('feed.noGroupsSubtitle')} />
        ) : (
          <EmptyState title={t('feed.emptyTitle')} subtitle={t('feed.emptySubtitle')} />
        )
      }
    />
  )

  return (
    <SafeAreaView
      style={[styles.container, social && styles.containerSocial, bevel && styles.containerBevel]}
      // The top row's header (and its safe-area inset) belongs to the tab bar,
      // and Glass's list scrolls under the status bar, so neither takes the
      // top inset here.
      edges={topBar || glass ? ['left', 'right'] : undefined}
    >
      <StatusBar barStyle={getThemeScheme() === 'dark' ? 'light-content' : 'dark-content'} />
      {topBar ? null : bevel ? (
        <BevelFeedHeader title={brandName ?? 'Famlin'} tools={headerTools} />
      ) : glossy ? (
        <GlossyFeedHeader
          title={brandName ?? 'Famlin'}
          search={searchTool}
          onNewPost={() => navigation.navigate('NewPost')}
        />
      ) : glass ? null : (
        <>
          <View style={styles.header}>
            <BrandLogo size={36} />

            {/* Single family: show its name so the context stays clear — the
            filter row below only appears with more than one family. */}
            <View style={styles.headerTitleWrapper}>
              {hasGroups && groups!.length === 1 ? (
                <Text style={styles.headerGroupName} numberOfLines={1}>
                  {groups![0].name}
                </Text>
              ) : (
                // Otherwise the family's name from the server's branding, if set.
                !!brandName && (
                  <Text style={styles.headerGroupName} numberOfLines={1}>
                    {brandName}
                  </Text>
                )
              )}
            </View>

            {!!singleActiveGroup && (
              <TouchableOpacity
                style={styles.membersButton}
                onPress={openMembers}
                accessibilityLabel={t('feed.viewMembers')}
              >
                <Icon name="users" size={18} color={colors.primary} />
              </TouchableOpacity>
            )}

            {hasGroups && (
              <TouchableOpacity
                style={styles.favoritesButton}
                onPress={() =>
                  navigation.navigate('Search', { groupId: searchGroup?.id, groupName: searchGroup?.name })
                }
                accessibilityLabel={t('search.title', { group: searchGroup?.name || '' })}
              >
                <Icon name="search" size={20} color={colors.textTitle} />
              </TouchableOpacity>
            )}

            {hasGroups && wikiSupport !== 'unsupported' && (
              <TouchableOpacity
                style={styles.favoritesButton}
                onPress={() => navigation.navigate('Wiki', { groupId: singleActiveGroup?.id })}
                accessibilityLabel={t('wiki.title')}
              >
                <Icon name="book-open" size={20} color={colors.textTitle} />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.favoritesButton}
              onPress={() => navigation.navigate('Favorites')}
              accessibilityLabel={t('feed.viewFavorites')}
            >
              <Icon name="bookmark" size={20} color={colors.textTitle} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.notificationsButton}
              onPress={() => navigation.navigate('Notifications')}
              accessibilityLabel={t('tabs.notifications')}
            >
              <Icon name="bell" size={20} color={colors.textTitle} />
              {!!unreadCount && (
                <View style={styles.notificationsBadge}>
                  <Text style={styles.notificationsBadgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </>
      )}

      {!glass && filterRows}

      {scrollDiagnostics && <ScrollDiagnosticsBar posts={posts} />}

      {bevel ? (
        <Surface bevel="sunken" style={styles.bevelWell}>
          {list}
        </Surface>
      ) : (
        list
      )}

      {glass && (
        <GlassFloatingButtons
          unreadCount={unreadCount || undefined}
          onNotifications={() => navigation.navigate('Notifications')}
          onNewPost={() => navigation.navigate('NewPost')}
        />
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    backgroundColor: colors.surface,
    paddingVertical: 10,
    paddingLeft: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitleWrapper: {
    flex: 1,
    paddingHorizontal: 12,
  },
  headerGroupName: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.textTitle,
  },
  filterRow: {
    paddingVertical: 10,
  },
  groupList: {
    paddingHorizontal: 12,
    gap: 8,
    alignItems: 'center',
  },
  membersButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(217, 106, 94, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
    marginLeft: 4,
  },
  // Social: the header lives in the tab bar (SocialHeader); blocks run on the page colour.
  containerSocial: {
    backgroundColor: colors.feedGap,
  },
  // Famlin 95: the screen is a raised window; the feed sits in a sunken well.
  containerBevel: {
    backgroundColor: colors.bevelFace,
    padding: 3,
  },
  bevelWell: {
    flex: 1,
    backgroundColor: colors.bevelWell,
  },
  filterRowBevel: { paddingVertical: 6 },
  filterRowGlass: { paddingTop: 12, paddingBottom: 2 },
  groupListBevel: { paddingHorizontal: 2, gap: 4 },
  feedListBevel: { padding: 10, paddingBottom: 16 },
  // Glass: everything scrolls under the floating buttons and tab bar; the
  // top/bottom padding (insets, bar clearance) is added at render time.
  feedListGlass: { padding: 12 },
  notificationsButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.iconButtonBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  notificationsBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  notificationsBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: colors.white,
  },
  groupChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radii.pill,
    // The filter row sits on the feed background, so chips are white cards
    // (they used to be bg-tinted inside the white header).
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  groupChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  // Circle chips sit in their own row beneath the family chips: they narrow
  // the feed rather than widening it, so they read as a second, subordinate
  // level in the warm circle palette rather than more of the same.
  circleChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.circleTint,
    borderWidth: 1,
    borderColor: colors.circleTint,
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
  // Social: blocks run edge to edge with an 8px gap of page colour between.
  feedList:
    uiStyle.current === 'social'
      ? { paddingBottom: 40 }
      : {
          padding: 12,
          paddingBottom: 110,
        },
  favoritesButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.iconButtonBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onThisDayBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: uiStyle.current === 'social' ? radii.feedBlock : radii.card,
    padding: 14,
    marginBottom: uiStyle.current === 'social' ? 8 : 10,
    borderWidth: 1,
    borderColor: 'rgba(217, 106, 94, 0.2)',
  },
  onThisDayIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(217, 106, 94, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  onThisDayText: {
    flex: 1,
  },
  onThisDayTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.textTitle,
  },
  onThisDaySubtitle: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 2,
  },
})
