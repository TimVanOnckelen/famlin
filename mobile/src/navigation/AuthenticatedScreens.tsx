import React from 'react'
import type { createNativeStackNavigator } from '@react-navigation/native-stack'
import { markScreensLoaded } from '@/branding'
import { MainTabs } from '@/navigation/MainTabs'
import { PostDetailScreen } from '@/screens/PostDetailScreen'
import { TripDetailScreen } from '@/screens/TripDetailScreen'
import { AlbumDetailScreen } from '@/screens/AlbumDetailScreen'
import { GiftListScreen } from '@/screens/GiftListScreen'
import { NewPostScreen } from '@/screens/NewPostScreen'
import { NotificationsScreen } from '@/screens/NotificationsScreen'
import { FavoritesScreen } from '@/screens/FavoritesScreen'
import { FamilySettingsScreen } from '@/screens/FamilySettingsScreen'
import { GroupMembersScreen } from '@/screens/GroupMembersScreen'
import { SearchScreen } from '@/screens/SearchScreen'
import { WikiScreen } from '@/screens/WikiScreen'
import { ThemesScreen } from '@/screens/ThemesScreen'
import { ProfileSectionScreen } from '@/screens/ProfileSectionScreen'
import { WikiPageScreen } from '@/screens/WikiPageScreen'
import { WikiEditorScreen } from '@/screens/WikiEditorScreen'
import { ChatScreen } from '@/screens/ChatScreen'
import { ChatGroupPickerScreen } from '@/screens/ChatGroupPickerScreen'
import { ChatInboxScreen } from '@/screens/ChatInboxScreen'
import { DmMemberPickerScreen } from '@/screens/DmMemberPickerScreen'
import { DirectMessageScreen } from '@/screens/DirectMessageScreen'
import { E2eBackupScreen } from '@/screens/E2eBackupScreen'
import { E2eRestoreScreen } from '@/screens/E2eRestoreScreen'
import { E2eLinkDeviceScreen } from '@/screens/E2eLinkDeviceScreen'
import { SafetyCodeScreen } from '@/screens/SafetyCodeScreen'
import { ImageViewerScreen } from '@/screens/ImageViewerScreen'
import { StoryViewerScreen } from '@/screens/StoryViewerScreen'
import { StoryComposerScreen } from '@/screens/StoryComposerScreen'

// Every screen behind login, in its own module so App can require() it
// lazily: on a first connect the family's branding is fetched and applied
// to `colors` (src/branding/) BEFORE these modules — and their
// StyleSheet.create() calls — are evaluated. Importing any of them
// statically from App (or from a module the login screen loads) would bake
// in the default palette until the next cold start.
markScreensLoaded()

type Stack = ReturnType<typeof createNativeStackNavigator>

export function renderAuthenticatedScreens(Stack: Stack) {
  return (
    <>
      <Stack.Screen name="Main" component={MainTabs} />
      <Stack.Screen
        name="PostDetail"
        component={PostDetailScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="TripDetail"
        component={TripDetailScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="AlbumDetail"
        component={AlbumDetailScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="GiftList"
        component={GiftListScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="NewPost"
        component={NewPostScreen}
        options={{
          presentation: 'modal',
          animation: 'slide_from_bottom',
        }}
      />
      <Stack.Screen
        name="Notifications"
        component={NotificationsScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="Favorites"
        component={FavoritesScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="GroupMembers"
        component={GroupMembersScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="FamilySettings"
        component={FamilySettingsScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="Search"
        component={SearchScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="Themes"
        component={ThemesScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="ProfileSection"
        component={ProfileSectionScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="Wiki"
        component={WikiScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="WikiPage"
        component={WikiPageScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="WikiEditor"
        component={WikiEditorScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="Chat"
        component={ChatScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="ChatGroupPicker"
        component={ChatGroupPickerScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="ChatInbox"
        component={ChatInboxScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="DmMemberPicker"
        component={DmMemberPickerScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="DirectMessage"
        component={DirectMessageScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="E2eBackup"
        component={E2eBackupScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="E2eRestore"
        component={E2eRestoreScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="E2eLinkDevice"
        component={E2eLinkDeviceScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="SafetyCode"
        component={SafetyCodeScreen}
        options={{
          presentation: 'card',
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="ImageViewer"
        component={ImageViewerScreen}
        options={{
          presentation: 'transparentModal',
          contentStyle: { backgroundColor: 'transparent' },
          animation: 'fade',
        }}
      />
      <Stack.Screen
        name="StoryViewer"
        component={StoryViewerScreen}
        options={{
          presentation: 'transparentModal',
          contentStyle: { backgroundColor: 'transparent' },
          gestureEnabled: false,
          animation: 'fade',
        }}
      />
      <Stack.Screen
        name="StoryComposer"
        component={StoryComposerScreen}
        options={{
          presentation: 'fullScreenModal',
          animation: 'slide_from_bottom',
        }}
      />
    </>
  )
}
