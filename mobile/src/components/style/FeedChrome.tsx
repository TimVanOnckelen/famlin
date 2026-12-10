import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'

import { colors } from '../../constants/colors'
import { elevation } from '../../constants/elevation'
import { radii } from '../../constants/radii'
import { fonts } from '../../constants/fonts'
import { uiStyle } from '../../constants/uiStyle'
import { useAuthStore } from '../../stores/authStore'
import { Avatar } from '../Avatar'
import { Icon, type IconName } from '../Icon'
import { Button } from './Button'
import { GlassBackdrop } from './GlassBackdrop'
import { GlossBar } from './GlossBar'
import { TitleBar } from './TitleBar'

// Style-specific pieces of the feed screen (issue #542): Famlin 95's window
// title bar, Glass's floating buttons and filter chips, Social's composer row.
// FeedScreen renders them only under the matching `uiStyle`; the default
// look never reaches this file.

export interface FeedTool {
  key: string
  icon: IconName
  label: string
  onPress: () => void
  badge?: number
}

/** Famlin 95: the feed's window title bar with raised 28×24 tool buttons. */
export function BevelFeedHeader({ title, tools }: { title: string; tools: FeedTool[] }) {
  return (
    <TitleBar style={styles.bevelBar} testID="bevel-title-bar">
      <Icon name="home" size={20} color={colors.titleBarText} />
      <Text style={styles.bevelTitle} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      {tools.map((tool) => (
        <Button
          key={tool.key}
          style={styles.tbtn}
          onPress={tool.onPress}
          accessibilityRole="button"
          accessibilityLabel={tool.label}
        >
          <Icon name={tool.icon} size={14} color={colors.textBody} />
          {!!tool.badge && (
            <View style={styles.tbtnBadge}>
              <Text style={styles.tbtnBadgeText}>{tool.badge > 9 ? '9+' : tool.badge}</Text>
            </View>
          )}
        </Button>
      ))}
    </TitleBar>
  )
}

/**
 * Glossy '07: the feed's glossy navigation bar — search at the left, the brand
 * name centred, the accent "+" (new post) at the right, like the phone design.
 * The other tools are drawn as QuickLinks (a segmented control) under it.
 */
export function GlossyFeedHeader({
  title,
  search,
  onNewPost,
}: {
  title: string
  search: FeedTool | null
  onNewPost: () => void
}) {
  const { t } = useTranslation()
  return (
    <GlossBar style={styles.glossyBar} testID="glossy-nav-bar">
      <View style={styles.glossySide}>
        {search && (
          <Button
            style={styles.glossyBtn}
            onPress={search.onPress}
            accessibilityRole="button"
            accessibilityLabel={search.label}
          >
            <Icon name={search.icon} size={16} color={colors.white} />
          </Button>
        )}
      </View>
      <Text style={styles.glossyTitle} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={[styles.glossySide, styles.glossySideEnd]}>
        <Button
          variant="primary"
          style={[styles.glossyBtn, styles.glossyAccent]}
          onPress={onNewPost}
          accessibilityRole="button"
          accessibilityLabel={t('newPost.title')}
        >
          <Icon name="plus" size={16} color={colors.white} />
        </Button>
      </View>
    </GlossBar>
  )
}

/**
 * The header of a tab screen other than the feed (Photos, Profile) in the
 * styles whose feed has its own bar, so switching tabs keeps that bar: Glossy
 * '07's glossy navigation bar with the title centred, Famlin 95's window title
 * bar. Every other style returns null and the screen keeps its own header.
 */
export function TabTitleBar({ title, icon }: { title: string; icon: IconName }) {
  if (uiStyle.current === 'glossy') {
    return (
      <GlossBar style={styles.glossyBar} testID="glossy-nav-bar">
        <View style={styles.glossySide} />
        <Text style={styles.glossyTitle} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        <View style={styles.glossySide} />
      </GlossBar>
    )
  }
  if (uiStyle.current === 'bevel') {
    return (
      <TitleBar style={styles.bevelBar} testID="bevel-title-bar">
        <Icon name={icon} size={20} color={colors.titleBarText} />
        <Text style={styles.bevelTitle} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
      </TitleBar>
    )
  }
  return null
}

/** A family/circle filter chip for Famlin 95 (raised button, pressed while on), Glossy '07 (glossy pill) and Glass (grey pill). */
export function FilterChip({
  label,
  active,
  onPress,
  circle = false,
}: {
  label: string
  active: boolean
  onPress: () => void
  circle?: boolean
}) {
  if (uiStyle.current === 'bevel') {
    return (
      <Button active={active} style={styles.bevelChip} onPress={onPress} accessibilityState={{ selected: active }}>
        <Text style={[styles.bevelChipText, active && styles.bevelChipTextOn]}>{label}</Text>
      </Button>
    )
  }
  if (uiStyle.current === 'glossy') {
    return (
      <Button
        style={[styles.glossyChip, active && (circle ? styles.glossyChipCircleOn : styles.glossyChipOn)]}
        onPress={onPress}
        accessibilityState={{ selected: active }}
      >
        <Text style={[styles.glossyChipText, active && styles.glossyChipTextOn]}>{label}</Text>
      </Button>
    )
  }
  // Glass: a frosted pill (blur + translucent fill + glass edge, like the
  // floating buttons) that turns solid in the accent while selected.
  return (
    <TouchableOpacity
      style={[styles.glassChip, active && (circle ? styles.glassChipCircleOn : styles.glassChipOn)]}
      onPress={onPress}
      accessibilityState={{ selected: active }}
    >
      {!active && <GlassBackdrop radius={18} />}
      <Text style={[styles.glassChipText, active && styles.glassChipTextOn]}>{label}</Text>
    </TouchableOpacity>
  )
}

/** Glass: the large "Feed" title. */
export function GlassTitle({ title }: { title: string }) {
  return (
    <Text style={styles.glassTitle} accessibilityRole="header">
      {title}
    </Text>
  )
}

/** Glass: floating round buttons top-right (notifications on glass, new post in the accent). */
export function GlassFloatingButtons({
  unreadCount,
  onNotifications,
  onNewPost,
}: {
  unreadCount?: number
  onNotifications: () => void
  onNewPost: () => void
}) {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  return (
    <View pointerEvents="box-none" style={[styles.glassFloat, { top: insets.top + 6 }]} testID="glass-floating-buttons">
      <TouchableOpacity
        style={styles.glassRound}
        onPress={onNotifications}
        accessibilityRole="button"
        accessibilityLabel={t('tabs.notifications')}
      >
        <GlassBackdrop radius={22} />
        <Icon name="bell" size={18} color={colors.textTitle} />
        {!!unreadCount && (
          <View style={styles.glassBadge}>
            <Text style={styles.glassBadgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
          </View>
        )}
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.glassRound, styles.glassAccent]}
        onPress={onNewPost}
        accessibilityRole="button"
        accessibilityLabel={t('newPost.title')}
      >
        <Icon name="plus" size={18} color={colors.white} />
      </TouchableOpacity>
    </View>
  )
}

/**
 * Favorites, Wiki and Members (plus Notifications on Glossy) have no place in
 * these styles' headers, so they sit in a row above the feed, drawn natively
 * per style: Social a plain icon + label toolbar under the composer (like its
 * design's composer actions), Glossy a glossy segmented control, Glass frosted
 * pills like its filter chips.
 */
export function QuickLinks({ links }: { links: FeedTool[] }) {
  if (links.length === 0) return null
  const current = uiStyle.current
  if (current === 'social') {
    return (
      <View style={styles.toolbar} testID="feed-quick-links">
        {links.map((link) => (
          <TouchableOpacity
            key={link.key}
            style={styles.toolbarItem}
            onPress={link.onPress}
            accessibilityRole="button"
            accessibilityLabel={link.label}
          >
            <Icon name={link.icon} size={18} color={colors.textMuted} />
            <Text style={styles.toolbarText} numberOfLines={1}>
              {link.label}
            </Text>
            {!!link.badge && <CountBadge count={link.badge} />}
          </TouchableOpacity>
        ))}
      </View>
    )
  }
  if (current === 'glossy') {
    return (
      <View style={styles.segmented} testID="feed-quick-links">
        {links.map((link, index) => (
          <TouchableOpacity
            key={link.key}
            style={[styles.segment, index > 0 && styles.segmentDivider]}
            onPress={link.onPress}
            accessibilityRole="button"
            accessibilityLabel={link.label}
          >
            <View pointerEvents="none" style={styles.segmentSheen} />
            <Icon name={link.icon} size={14} color={colors.white} />
            <Text style={styles.segmentText} numberOfLines={1}>
              {link.label}
            </Text>
            {!!link.badge && <CountBadge count={link.badge} />}
          </TouchableOpacity>
        ))}
      </View>
    )
  }
  if (current === 'glass') {
    return (
      <View style={styles.links} testID="feed-quick-links">
        {links.map((link) => (
          <TouchableOpacity
            key={link.key}
            style={styles.glassLink}
            onPress={link.onPress}
            accessibilityRole="button"
            accessibilityLabel={link.label}
          >
            <GlassBackdrop radius={17} />
            <Icon name={link.icon} size={15} color={colors.primary} />
            <Text style={styles.glassLinkText} numberOfLines={1}>
              {link.label}
            </Text>
            {!!link.badge && <CountBadge count={link.badge} />}
          </TouchableOpacity>
        ))}
      </View>
    )
  }
  return (
    <View style={styles.links} testID="feed-quick-links">
      {links.map((link) => (
        <TouchableOpacity
          key={link.key}
          style={styles.link}
          onPress={link.onPress}
          accessibilityRole="button"
          accessibilityLabel={link.label}
        >
          <Icon name={link.icon} size={14} color={colors.textMuted} />
          <Text style={styles.linkText} numberOfLines={1}>
            {link.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  )
}

function CountBadge({ count }: { count: number }) {
  return (
    <View style={styles.countBadge}>
      <Text style={styles.countBadgeText}>{count > 9 ? '9+' : count}</Text>
    </View>
  )
}

/** Social: avatar, a bordered pill "What's new with the family?" and a photo icon, both opening the new-post screen. */
export function SocialComposer({ onCompose, links }: { onCompose: () => void; links: FeedTool[] }) {
  const { t } = useTranslation()
  const me = useAuthStore((s) => s.user)
  return (
    <View style={styles.composerBlock} testID="social-composer">
      <View style={styles.composerRow}>
        <Avatar name={me?.name || '?'} avatarUrl={me?.avatarUrl} size={40} />
        <TouchableOpacity
          style={styles.composerPill}
          onPress={onCompose}
          accessibilityRole="button"
          accessibilityLabel={t('feed.composerPrompt')}
        >
          <Text style={styles.composerText} numberOfLines={1}>
            {t('feed.composerPrompt')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.composerPhoto}
          onPress={onCompose}
          accessibilityRole="button"
          accessibilityLabel={t('feed.addPhoto')}
        >
          <Icon name="image" size={24} color={colors.photoGreen} />
        </TouchableOpacity>
      </View>
      <QuickLinks links={links} />
    </View>
  )
}

const styles = StyleSheet.create({
  glossyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 7,
    borderBottomWidth: 1,
    borderBottomColor: colors.glossBarEdge,
  },
  glossySide: { width: 64, flexDirection: 'row', alignItems: 'center' },
  glossySideEnd: { justifyContent: 'flex-end' },
  glossyTitle: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fonts.bold,
    fontSize: 20,
    color: colors.titleBarText,
    textShadowColor: 'rgba(0, 0, 0, 0.35)',
    textShadowOffset: { width: 0, height: -1 },
    textShadowRadius: 0,
  },
  glossyBtn: {
    minWidth: 44,
    height: 30,
    borderRadius: 5,
    backgroundColor: colors.glossButtonFace,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glossyAccent: { backgroundColor: colors.primary },
  glossyChip: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: colors.chipBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glossyChipOn: { backgroundColor: colors.primary },
  glossyChipCircleOn: { backgroundColor: colors.circle },
  glossyChipText: { fontFamily: fonts.bold, fontSize: 14, color: colors.textTitle },
  glossyChipTextOn: { color: colors.white },
  bevelBar: {
    height: 44,
    gap: 8,
    paddingHorizontal: 8,
  },
  bevelTitle: { flex: 1, fontFamily: fonts.bold, fontSize: 16, color: colors.titleBarText },
  tbtn: {
    width: 28,
    height: 24,
    backgroundColor: colors.bevelFace,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tbtnBadge: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 14,
    height: 14,
    paddingHorizontal: 2,
    backgroundColor: colors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tbtnBadgeText: { fontFamily: fonts.bold, fontSize: 9, color: colors.white },
  bevelChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: colors.bevelFace,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bevelChipText: { fontFamily: fonts.regular, fontSize: 14, color: colors.textBody },
  bevelChipTextOn: { fontFamily: fonts.bold },
  glassChip: {
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: colors.floatBg,
    borderWidth: 1,
    borderColor: colors.glassBorder,
  },
  glassChipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  glassChipCircleOn: { backgroundColor: colors.circle, borderColor: colors.circle },
  glassChipText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.textTitle },
  glassChipTextOn: { color: colors.white },
  glassTitle: {
    fontFamily: fonts.black,
    fontSize: 34,
    letterSpacing: -0.68,
    color: colors.textTitle,
    marginHorizontal: 4,
  },
  glassFloat: { position: 'absolute', right: 12, flexDirection: 'row', gap: 8 },
  glassRound: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.floatBg,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    ...elevation.floating,
  },
  glassAccent: { backgroundColor: colors.primary, borderColor: colors.primary },
  glassBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: colors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassBadgeText: { fontFamily: fonts.bold, fontSize: 10, color: colors.white },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 2 },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 30,
    borderRadius: 999,
    backgroundColor: colors.iconButtonBg === 'transparent' ? colors.chipBg : colors.iconButtonBg,
  },
  linkText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textMuted, maxWidth: 120 },
  glassLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    overflow: 'hidden',
    backgroundColor: colors.floatBg,
    borderWidth: 1,
    borderColor: colors.glassBorder,
  },
  glassLinkText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.textTitle, maxWidth: 140 },
  // Social: the composer's action row — a hairline above, items sharing the width.
  toolbar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: 6,
  },
  toolbarItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 36,
    borderRadius: radii.sm,
  },
  toolbarText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.textMuted, flexShrink: 1 },
  // Glossy: one connected control, rounded only at its outer corners.
  segmented: {
    flexDirection: 'row',
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.glossButtonEdge,
    backgroundColor: colors.glossButtonFace,
    overflow: 'hidden',
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 4,
  },
  segmentDivider: { borderLeftWidth: 1, borderLeftColor: colors.glossButtonEdge },
  segmentSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '50%',
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  segmentText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.white,
    flexShrink: 1,
    textShadowColor: 'rgba(0, 0, 0, 0.35)',
    textShadowOffset: { width: 0, height: -1 },
    textShadowRadius: 0,
  },
  countBadge: {
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: colors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: { fontFamily: fonts.bold, fontSize: 10, color: colors.white },
  composerBlock: { backgroundColor: colors.surface, paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  composerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  composerPill: {
    flex: 1,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  composerText: { fontFamily: fonts.regular, fontSize: 15, color: colors.textBody },
  composerPhoto: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
})
