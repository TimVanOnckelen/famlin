import React from 'react'
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation, useFocusEffect } from '@react-navigation/native'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { elevation } from '@/constants/elevation'
import { ScreenHeader } from '@/components/ScreenHeader'
import { EmptyState } from '@/components/EmptyState'
import { fetchNotifications, markNotificationRead, markAllNotificationsRead } from '@famlin/api-client'
import { formatDateTime } from '@/i18n/utils'
import { useDirectMessagePolicy } from '@/hooks/useServerInfo'

export function NotificationsScreen() {
  const dmPolicy = useDirectMessagePolicy()
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const queryClient = useQueryClient()

  const {
    data: notifications,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['notifications'],
    queryFn: fetchNotifications,
    refetchInterval: 30000,
  })

  useFocusEffect(
    React.useCallback(() => {
      refetch()
    }, [refetch])
  )

  const markRead = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
      queryClient.invalidateQueries({ queryKey: ['unread-count'] })
    },
  })

  const markAllRead = useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
      queryClient.invalidateQueries({ queryKey: ['unread-count'] })
    },
  })

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        title={t('notifications.title')}
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity onPress={() => markAllRead.mutate()}>
            <Text style={styles.markAllText}>{t('notifications.markAllRead')}</Text>
          </TouchableOpacity>
        }
      />

      <FlatList
        data={notifications || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={isLoading} onRefresh={() => void refetch()} tintColor={colors.primary} />
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.notificationItem, !item.readAt && styles.unreadItem]}
            onPress={() => {
              markRead.mutate(item.id)
              if (item.relatedPostId) {
                navigation.navigate('PostDetail', { postId: item.relatedPostId })
              } else if (item.relatedStoryId) {
                navigation.navigate('StoryViewer', { storyId: item.relatedStoryId })
              } else if (item.relatedChatConversationId) {
                // DMs switched off by the administrator: the inbox shows the family chats.
                if (dmPolicy.disabledByAdmin) navigation.navigate('ChatInbox')
                else navigation.navigate('DirectMessage', { conversationId: item.relatedChatConversationId })
              }
            }}
          >
            <View style={styles.dotContainer}>{!item.readAt && <View style={styles.unreadDot} />}</View>
            <View style={styles.notificationContent}>
              <Text style={styles.notificationMessage}>{item.message}</Text>
              <Text style={styles.notificationTime}>{formatDateTime(item.createdAt)}</Text>
            </View>
          </TouchableOpacity>
        )}
        ListEmptyComponent={<EmptyState title={t('notifications.empty')} titleStyle={styles.emptyText} />}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  markAllText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.primary,
  },
  list: {
    padding: 14,
  },
  notificationItem: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: 14,
    marginBottom: 8,
    ...elevation.row,
  },
  unreadItem: {
    backgroundColor: colors.primaryTint,
  },
  dotContainer: {
    width: 20,
    paddingTop: 4,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
  },
  notificationContent: {
    flex: 1,
  },
  notificationMessage: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.textTitle,
    lineHeight: 23,
  },
  notificationTime: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 6,
  },
  // Notifications' empty text is deliberately smaller/muted than the shared
  // EmptyState default.
  emptyText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textMuted,
  },
})
