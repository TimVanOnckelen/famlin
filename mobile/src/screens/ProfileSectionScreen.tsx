import React from 'react'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { uiStyle } from '@/constants/uiStyle'
import { ScreenHeader } from '@/components/ScreenHeader'
import { KeyboardAwareScrollView } from '@/components/KeyboardAware'
import { CalendarFeedSection } from '@/components/CalendarFeedSection'
import { NtfySection } from '@/components/NtfySection'
import { MyImmichSection } from '@/components/MyImmichSection'
import {
  AboutSettings,
  AccountSettings,
  DataSettings,
  DevicesSettings,
  NotificationSettings,
} from '@/components/profile/ProfileSettings'

export type ProfileSection = 'notifications' | 'account' | 'calendar' | 'data' | 'devices' | 'myImmich' | 'about'

const SECTIONS: Record<ProfileSection, { titleKey: string; Body: React.ComponentType }> = {
  notifications: {
    titleKey: 'profile.notifications',
    Body: () => (
      <>
        <NotificationSettings />
        <NtfySection />
      </>
    ),
  },
  account: { titleKey: 'profile.account', Body: AccountSettings },
  calendar: { titleKey: 'profile.calendarFeed.title', Body: CalendarFeedSection },
  data: { titleKey: 'profile.yourData', Body: DataSettings },
  devices: { titleKey: 'profile.devicesShort', Body: DevicesSettings },
  myImmich: { titleKey: 'myImmich.title', Body: MyImmichSection },
  about: { titleKey: 'profile.about', Body: AboutSettings },
}

// One group of the profile's settings on its own screen (route
// `ProfileSection`, opened from a row of the profile hub).
export function ProfileSectionScreen() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const { params } = useRoute<any>()
  const section = SECTIONS[params?.section as ProfileSection] ?? SECTIONS.about
  const { Body } = section

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <ScreenHeader title={t(section.titleKey)} onBack={() => navigation.goBack()} />
      <KeyboardAwareScrollView contentContainerStyle={styles.content}>
        <Body />
      </KeyboardAwareScrollView>
    </SafeAreaView>
  )
}

const social = uiStyle.current === 'social'

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: social ? colors.feedGap : colors.bg },
  content: social ? { paddingTop: 8, paddingBottom: 40 } : { padding: 16, paddingBottom: 40 },
})
