import React, { useState } from 'react'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { View, TouchableOpacity, StyleSheet } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { FeedScreen } from '@/screens/FeedScreen'
import { PhotosScreen } from '@/screens/PhotosScreen'
import { ProfileScreen } from '@/screens/ProfileScreen'
import { Icon } from '@/components/Icon'
import { StyledTabBar } from '@/components/style/StyledTabBar'
import { FLOATING_BAR_CLEARANCE } from '@/components/style/FloatingTabBar'
import { colors } from '@/constants/colors'
import { fetchUnreadNotificationCount } from '@famlin/api-client'
import { useChatEntry } from '@/hooks/useChatEntry'
import { fonts } from '../constants/fonts'
import { elevation } from '../constants/elevation'
import { uiLayout, uiStyle } from '../constants/uiStyle'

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
// The top row's header and Glass's floating buttons put "new post" in the
// feed's own chrome, and Famlin 95's taskbar carries it on every tab, so the
// FAB is only needed on Photos (top row, Glass) or nowhere (Famlin 95; Glossy
// '07 has the header's "+").
function fabTabs(): string[] {
  const current = uiStyle.current
  if (current === 'bevel' || current === 'glossy') return []
  const top = uiLayout.current.mobileTabBar === 'top'
  return top || current === 'glass' ? ['Photos'] : FAB_TABS
}

export function MainTabs() {
  // The top layout (Social's default) draws the tab row along the top instead
  // of the bottom.
  const social = uiLayout.current.mobileTabBar === 'top'
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const insets = useSafeAreaInsets()
  // The floating tab bar (Glass's default) floats over the screens: Feed pads
  // its own list so posts scroll under it, the other tabs just end above it.
  const glassSceneStyle =
    uiLayout.current.mobileTabBar === 'floating' ? { paddingBottom: FLOATING_BAR_CLEARANCE + insets.bottom } : undefined
  const [activeTab, setActiveTab] = useState('Feed')
  const { showChat: chatAvailable, unreadTotal, openChat } = useChatEntry()
  // Social offers chat from the feed header (as in its design), so its tab row
  // trades the Chat tab for Notifications.
  const showChat = chatAvailable && !social
  const { data: unreadNotifications } = useQuery({
    queryKey: ['unread-count'],
    queryFn: fetchUnreadNotificationCount,
    refetchInterval: 30000,
    enabled: social,
  })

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
            ...(glassSceneStyle ? { sceneStyle: glassSceneStyle } : {}),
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
        {social && (
          <Tab.Screen
            name="Notifications"
            component={NoopScreen}
            options={{
              tabBarIcon: ({ color }) => <Icon name="bell" size={22} color={color} />,
              tabBarLabel: t('tabs.notifications'),
              tabBarBadge: unreadNotifications ? (unreadNotifications > 9 ? '9+' : unreadNotifications) : undefined,
            }}
            listeners={{
              tabPress: (e) => {
                e.preventDefault()
                navigation.navigate('Notifications')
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
            ...(glassSceneStyle ? { sceneStyle: glassSceneStyle } : {}),
          }}
        />
      </Tab.Navigator>

      {fabTabs().includes(activeTab) && (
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
