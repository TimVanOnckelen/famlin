import React, { useState } from 'react'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { View, TouchableOpacity, StyleSheet } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { FeedScreen } from '@/screens/FeedScreen'
import { PhotosScreen } from '@/screens/PhotosScreen'
import { ProfileScreen } from '@/screens/ProfileScreen'
import { Icon } from '@/components/Icon'
import { StyledTabBar } from '@/components/style/StyledTabBar'
import { colors } from '@/constants/colors'
import { Group } from '@/types'
import {
  chatUnreadConversationsQueryKey,
  fetchChatConversationUnreadCounts,
  fetchChatUnreadCounts,
  fetchGroups,
} from '@famlin/api-client'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { chatEntryTarget, chatUnreadTotal } from '@/utils/chatNavigation'
import { fonts } from '../constants/fonts'
import { elevation } from '../constants/elevation'
import { uiStyle } from '../constants/uiStyle'

const Tab = createBottomTabNavigator()

function HomeIcon({ color }: { color: string }) {
  return <Icon name="home" size={22} color={color} />
}

function PhotosIcon({ color }: { color: string }) {
  return <Icon name="grid" size={22} color={color} />
}

function ChatIcon({ color }: { color: string }) {
  return <Icon name="message-square" size={22} color={color} />
}

function ProfileIcon({ color }: { color: string }) {
  return <Icon name="user" size={22} color={color} />
}

// The Chat tab never actually navigates here — its tabPress listener always
// preventDefault()s and redirects to the Chat/ChatGroupPicker stack screens
// (see openChat() below) — but Tab.Screen requires a component prop.
function NoopScreen() {
  return null
}

// The new-post FAB is shown while one of these tabs is focused — creating a
// post makes sense from the feed and the photo timeline, not from the profile.
const FAB_TABS = ['Feed', 'Photos']

export function MainTabs() {
  // Social draws the tab row along the top instead of the bottom.
  const social = uiStyle.current === 'social'
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const [activeTab, setActiveTab] = useState('Feed')
  const directMessagesSupport = useServerFeatureSupport('directMessages')

  // Shares the ['groups']/['chat-unread'] cache FeedScreen already populates.
  const { data: groups } = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  const { data: legacyChatUnreadCounts } = useQuery({
    queryKey: ['chat-unread'],
    queryFn: fetchChatUnreadCounts,
    refetchInterval: 30000,
    enabled: directMessagesSupport === 'unsupported',
  })
  const { data: conversationUnreadCounts } = useQuery({
    queryKey: chatUnreadConversationsQueryKey(),
    queryFn: fetchChatConversationUnreadCounts,
    refetchInterval: 30000,
    enabled: directMessagesSupport === 'supported',
  })
  const chatGroups = (groups ?? []).filter((g: Group) => g.chitchatEnabled)
  const unreadTotal = chatUnreadTotal(directMessagesSupport, conversationUnreadCounts, legacyChatUnreadCounts)
  const showChat = directMessagesSupport === 'supported' || chatGroups.length > 0

  // The chat tab has no screen of its own inside this navigator — Chat/
  // ChatGroupPicker are sibling stack screens (see App.tsx), same precedent
  // as FeedScreen's own openChat(): a single chat-enabled group jumps
  // straight in, more than one goes through the picker.
  function openChat() {
    const target = chatEntryTarget(directMessagesSupport, chatGroups)
    if (!target) return
    if (target.route === 'Chat') navigation.navigate(target.route, target.params)
    else navigation.navigate(target.route)
  }

  return (
    <View style={styles.container}>
      <Tab.Navigator
        tabBar={(props) => <StyledTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          tabBarShowLabel: !social,
          tabBarStyle: social ? styles.tabBarTop : styles.tabBar,
          ...(social ? { tabBarPosition: 'top' as const, tabBarItemStyle: styles.tabItemTop } : {}),
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textMuted,
          tabBarLabelStyle: styles.tabLabel,
        }}
        screenListeners={{
          state: (e) => {
            const state = (e.data as any)?.state
            const routeName = state?.routes?.[state.index]?.name
            if (routeName) setActiveTab(routeName)
          },
        }}
      >
        <Tab.Screen
          name="Feed"
          component={FeedScreen}
          options={{
            tabBarIcon: ({ color }) => <HomeIcon color={color} />,
            tabBarLabel: t('tabs.feed'),
          }}
        />
        <Tab.Screen
          name="Photos"
          component={PhotosScreen}
          options={{
            tabBarIcon: ({ color }) => <PhotosIcon color={color} />,
            tabBarLabel: t('tabs.photos'),
          }}
        />
        {showChat && (
          <Tab.Screen
            name="Chat"
            component={NoopScreen}
            options={{
              tabBarIcon: ({ color }) => <ChatIcon color={color} />,
              tabBarLabel: t('tabs.chat'),
              tabBarBadge: unreadTotal > 0 ? (unreadTotal > 9 ? '9+' : unreadTotal) : undefined,
            }}
            listeners={{
              tabPress: (e) => {
                e.preventDefault()
                openChat()
              },
            }}
          />
        )}
        <Tab.Screen
          name="Profile"
          component={ProfileScreen}
          options={{
            tabBarIcon: ({ color }) => <ProfileIcon color={color} />,
            tabBarLabel: t('tabs.profile'),
          }}
        />
      </Tab.Navigator>

      {FAB_TABS.includes(activeTab) && (
        <TouchableOpacity
          style={[styles.fab, social && styles.fabTopTabs]}
          onPress={() => navigation.navigate('NewPost')}
          accessibilityLabel={t('newPost.title')}
          accessibilityRole="button"
          activeOpacity={0.85}
        >
          <Icon name="plus" size={26} color={colors.white} />
        </TouchableOpacity>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  tabBar: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
    paddingBottom: 24,
    height: 84,
  },
  // Social's top row: white, 48px items, hairline under it. The navigator adds
  // the safe-area top padding itself.
  tabBarTop: {
    backgroundColor: colors.surface,
    borderTopWidth: 0,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tabItemTop: {
    height: 48,
    paddingVertical: 0,
  },
  fabTopTabs: {
    // No bottom bar to clear.
    bottom: 28,
  },
  tabLabel: {
    fontFamily: fonts.bold,
    fontSize: 11,
  },
  fab: {
    position: 'absolute',
    right: 18,
    // Clear of the tab bar (84, which already includes the bottom safe-area
    // padding) plus a comfortable margin.
    bottom: 100,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.primary,
    ...elevation.fab,
  },
})
