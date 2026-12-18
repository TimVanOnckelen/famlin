import React, { useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import {
  chatConversationsQueryKey,
  chatMessagesQueryKey,
  chatUnreadConversationsQueryKey,
  deleteChatMessage,
  fetchChatConversations,
  isChatEncryptionSupported,
  sendChatConversationMessage,
  type ChatConversationMessage,
} from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Avatar } from '@/components/Avatar'
import { ChatComposer } from '@/components/ChatComposer'
import { EmptyState } from '@/components/EmptyState'
import { Icon } from '@/components/Icon'
import { MediaThumbnail } from '@/components/MediaThumbnail'
import { useChatConversationMessages } from '@/hooks/useChatConversationMessages'
import { useAuthStore } from '@/stores/authStore'
import { getUploadUrl } from '@/api/uploads'
import { formatRelativeDate } from '@/i18n/utils'
import { isVideoUrl } from '@/utils/media'
import { chatConversationTitle } from '@/utils/chatConversations'
import { prependChatMessageToCache, removeChatMessageFromCache } from '@/utils/chatCache'

const MAX_SWIPE_TRANSLATION = 60
const SWIPE_REPLY_THRESHOLD_RATIO = 0.35

export function DirectMessageScreen() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const { conversationId } = useRoute<any>().params as { conversationId: string }
  const queryClient = useQueryClient()
  const userId = useAuthStore((state) => state.user?.id)
  const insets = useSafeAreaInsets()
  const [replyTarget, setReplyTarget] = useState<ChatConversationMessage | null>(null)
  const flatListRef = useRef<FlatList<ChatConversationMessage>>(null)
  const conversationsQuery = useQuery({
    queryKey: chatConversationsQueryKey(),
    queryFn: fetchChatConversations,
  })
  const conversation = conversationsQuery.data?.items.find((item) => item.id === conversationId)
  const title = conversation ? chatConversationTitle(conversation, userId) : ''
  const participant = conversation?.participants.find((item) => item.id !== userId)
  const { query, items, onEndReached, unavailable } = useChatConversationMessages({
    conversationId: conversation ? conversationId : '',
    modern: true,
  })

  const deleteMutation = useMutation({
    mutationFn: (messageId: string) => deleteChatMessage(messageId),
    onSuccess: (_data, messageId) => {
      removeChatMessageFromCache(queryClient, conversationId, messageId)
      void queryClient.invalidateQueries({ queryKey: chatConversationsQueryKey() })
      void queryClient.invalidateQueries({ queryKey: chatUnreadConversationsQueryKey() })
    },
  })

  function confirmDelete(message: ChatConversationMessage) {
    Alert.alert(t('chat.deleteMessageTitle'), t('chat.deleteMessageConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('chat.delete'),
        style: 'destructive',
        onPress: () =>
          deleteMutation.mutate(message.id, {
            onError: (error: any) =>
              Alert.alert(t('common.error'), error.response?.data?.error || error.message || t('common.tryAgain')),
          }),
      },
    ])
  }

  async function send(body: { content?: string; attachmentUrl?: string }) {
    const created = await sendChatConversationMessage(conversationId, {
      ...body,
      ...(replyTarget ? { replyToMessageId: replyTarget.id } : {}),
    })
    setReplyTarget(null)
    prependChatMessageToCache(queryClient, chatMessagesQueryKey(conversationId), created)
    flatListRef.current?.scrollToOffset({ offset: 0, animated: true })
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: chatMessagesQueryKey(conversationId) }),
      queryClient.invalidateQueries({ queryKey: chatConversationsQueryKey() }),
    ])
    return created
  }

  function handleJumpToOriginal(messageId: string) {
    const index = (items as ChatConversationMessage[]).findIndex((message) => message.id === messageId)
    if (index === -1) return
    try {
      flatListRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true })
    } catch {
      // The failure callback provides the approximate offset for unmeasured rows.
    }
  }

  const stale = conversationsQuery.isFetched && conversationsQuery.data !== undefined && !conversation
  if (stale || unavailable) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.unavailableHeader}>
          <TouchableOpacity
            style={styles.back}
            onPress={() => navigation.goBack()}
            accessibilityLabel={t('common.back')}
          >
            <Icon name="arrow-left" size={20} color={colors.primary} />
          </TouchableOpacity>
        </View>
        <EmptyState
          title={t('chat.conversationUnavailable')}
          subtitle={t('chat.conversationUnavailableSubtitle')}
          centerSubtitle
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView testID="direct-message-screen" style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.back} onPress={() => navigation.goBack()} accessibilityLabel={t('common.back')}>
          <Icon name="arrow-left" size={20} color={colors.primary} />
        </TouchableOpacity>
        {!!title && <Avatar name={title} avatarUrl={participant?.avatarUrl ?? null} size={38} />}
        <Text style={styles.headerTitle} numberOfLines={1}>
          {title}
        </Text>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? -insets.bottom : 0}
      >
        {conversationsQuery.isLoading || query.isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <FlatList
            testID="direct-message-list"
            style={styles.flex}
            ref={flatListRef}
            data={items as ChatConversationMessage[]}
            inverted
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.5}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              flatListRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: true })
            }}
            renderItem={({ item }) => (
              <DirectMessageRow
                message={item}
                isOwn={item.authorId === userId}
                onSwipeToReply={setReplyTarget}
                onPressReplyQuote={handleJumpToOriginal}
                onDelete={() => confirmDelete(item)}
                onPressAttachment={() =>
                  navigation.navigate('ImageViewer', {
                    urls: [getUploadUrl(item.attachmentUrl!)],
                    initialIndex: 0,
                  })
                }
              />
            )}
            ListFooterComponent={
              query.isFetchingNextPage ? (
                <ActivityIndicator color={colors.primary} style={styles.loadingMore} />
              ) : undefined
            }
            ListEmptyComponent={
              <EmptyState title={t('chat.emptyTitle')} subtitle={t('chat.emptySubtitle')} centerSubtitle />
            }
          />
        )}
        {replyTarget && (
          <View style={styles.replyPreviewRow}>
            <View style={styles.replyPreviewBar} />
            <View style={styles.replyPreviewTextWrap}>
              <Text style={styles.replyPreviewAuthor} numberOfLines={1}>
                {t('chat.replyingTo', { name: replyTarget.author.name })}
              </Text>
              <Text style={styles.replyPreviewSnippet} numberOfLines={1}>
                {replyTarget.content ??
                  (replyTarget.attachmentUrl && isVideoUrl(replyTarget.attachmentUrl)
                    ? t('chat.attachmentVideo')
                    : t('chat.attachmentPhoto'))}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.replyPreviewCancel}
              onPress={() => setReplyTarget(null)}
              accessibilityLabel={t('chat.cancelReply')}
            >
              <Icon name="x" size={14} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        )}
        <ChatComposer send={send} />
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

function DirectMessageRow({
  message,
  isOwn,
  onSwipeToReply,
  onPressReplyQuote,
  onDelete,
  onPressAttachment,
}: {
  message: ChatConversationMessage
  isOwn: boolean
  onSwipeToReply: (message: ChatConversationMessage) => void
  onPressReplyQuote: (messageId: string) => void
  onDelete: () => void
  onPressAttachment: () => void
}) {
  const { t } = useTranslation()
  const supported = isChatEncryptionSupported(message.encryption)
  const translateX = useSharedValue(0)
  const bubbleAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }))
  const replyIconAnimatedStyle = useAnimatedStyle(() => ({
    opacity: Math.min(Math.abs(translateX.value) / (MAX_SWIPE_TRANSLATION * SWIPE_REPLY_THRESHOLD_RATIO), 1),
  }))
  const panGesture = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .failOffsetY([-10, 10])
    .onUpdate((event) => {
      translateX.value = isOwn
        ? Math.max(-MAX_SWIPE_TRANSLATION, Math.min(0, event.translationX))
        : Math.max(0, Math.min(MAX_SWIPE_TRANSLATION, event.translationX))
    })
    .onEnd(() => {
      if (supported && Math.abs(translateX.value) > MAX_SWIPE_TRANSLATION * SWIPE_REPLY_THRESHOLD_RATIO) {
        runOnJS(onSwipeToReply)(message)
      }
      translateX.value = withSpring(0)
    })

  const replyAttachmentLabel = (attachmentUrl: string) =>
    isVideoUrl(attachmentUrl) ? t('chat.attachmentVideo') : t('chat.attachmentPhoto')

  return (
    <View style={[styles.messageRow, isOwn ? styles.messageRowOwn : styles.messageRowOther]}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.replyIconWrapper,
          isOwn ? styles.replyIconWrapperOwn : styles.replyIconWrapperOther,
          replyIconAnimatedStyle,
        ]}
      >
        <Icon name="corner-up-left" size={16} color={colors.primary} />
      </Animated.View>
      <GestureDetector gesture={panGesture}>
        <Animated.View style={[styles.messageContent, bubbleAnimatedStyle]}>
          <View style={[styles.bubble, isOwn ? styles.ownBubble : styles.otherBubble]}>
            {!supported ? (
              <Text style={[styles.messageText, isOwn && styles.ownMessageText]}>
                {t('chat.unsupportedEncryption')}
              </Text>
            ) : (
              <>
                {!!message.replyTo && (
                  <TouchableOpacity
                    style={styles.replyQuote}
                    activeOpacity={0.7}
                    onPress={() => onPressReplyQuote(message.replyTo!.id)}
                  >
                    <View style={[styles.replyQuoteBar, isOwn ? styles.replyQuoteBarOwn : styles.replyQuoteBarOther]} />
                    <View style={styles.replyQuoteTextWrap} testID="chat-reply-quote-text">
                      <Text
                        style={[
                          styles.replyQuoteAuthor,
                          isOwn ? styles.replyQuoteAuthorOwn : styles.replyQuoteAuthorOther,
                        ]}
                        numberOfLines={1}
                      >
                        {message.replyTo.authorName}
                      </Text>
                      <Text
                        style={[
                          styles.replyQuoteSnippet,
                          isOwn ? styles.replyQuoteSnippetOwn : styles.replyQuoteSnippetOther,
                        ]}
                        numberOfLines={1}
                      >
                        {message.replyTo.content ??
                          (message.replyTo.attachmentUrl ? replyAttachmentLabel(message.replyTo.attachmentUrl) : '')}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
                {!!message.attachmentUrl && (
                  <TouchableOpacity onPress={onPressAttachment} accessibilityLabel={t('postDetail.viewAttachment')}>
                    <MediaThumbnail
                      url={getUploadUrl(message.attachmentUrl, 'thumbnail')}
                      fallbackUrl={getUploadUrl(message.attachmentUrl)}
                      style={styles.attachment}
                    />
                  </TouchableOpacity>
                )}
                {!!message.content && (
                  <Text style={[styles.messageText, isOwn && styles.ownMessageText]}>{message.content}</Text>
                )}
              </>
            )}
            {isOwn && (
              <TouchableOpacity style={styles.delete} onPress={onDelete} accessibilityLabel={t('chat.deleteMessage')}>
                <Icon name="trash-2" size={14} color={colors.white} />
              </TouchableOpacity>
            )}
          </View>
          <Text style={[styles.time, isOwn && styles.timeOwn]}>{formatRelativeDate(message.createdAt)}</Text>
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  unavailableHeader: { padding: 12, backgroundColor: colors.surface },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, color: colors.textTitle, fontFamily: fonts.bold, fontSize: 17 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { padding: 16, gap: 10, flexGrow: 1 },
  loadingMore: { marginVertical: 10 },
  messageRow: { position: 'relative', maxWidth: '82%', gap: 3 },
  replyIconWrapper: {
    position: 'absolute',
    top: '50%',
    marginTop: -14,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyIconWrapperOwn: { right: 0 },
  replyIconWrapperOther: { left: 0 },
  messageContent: {},
  messageRowOwn: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  messageRowOther: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { minWidth: 54, borderRadius: radii.lg, paddingHorizontal: 13, paddingVertical: 9 },
  ownBubble: { backgroundColor: colors.primary, borderBottomRightRadius: radii.xsm },
  otherBubble: { backgroundColor: colors.surface, borderBottomLeftRadius: radii.xsm },
  messageText: { color: colors.textBody, fontFamily: fonts.regular, fontSize: 15, lineHeight: 20 },
  ownMessageText: { color: colors.white },
  replyQuote: {
    flexDirection: 'row',
    marginBottom: 6,
    borderRadius: radii.xsm,
    overflow: 'hidden',
  },
  replyQuoteBar: { width: 3, borderRadius: radii.xxs, marginRight: 6 },
  replyQuoteBarOwn: { backgroundColor: colors.white },
  replyQuoteBarOther: { backgroundColor: colors.primary },
  replyQuoteTextWrap: { minWidth: 0, flexShrink: 1 },
  replyQuoteAuthor: { fontFamily: fonts.bold, fontSize: 12 },
  replyQuoteAuthorOwn: { color: colors.white },
  replyQuoteAuthorOther: { color: colors.primary },
  replyQuoteSnippet: { fontFamily: fonts.regular, fontSize: 12, marginTop: 1 },
  replyQuoteSnippetOwn: { color: 'rgba(255,255,255,0.85)' },
  replyQuoteSnippetOther: { color: colors.textMuted },
  attachment: { width: 220, height: 220, borderRadius: radii.input, marginBottom: 6, overflow: 'hidden' },
  time: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 11 },
  timeOwn: { paddingRight: 4 },
  delete: { alignSelf: 'flex-end', marginTop: 5 },
  replyPreviewRow: {
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  replyPreviewBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: radii.xxs,
    backgroundColor: colors.primary,
  },
  replyPreviewTextWrap: { flex: 1 },
  replyPreviewAuthor: { fontFamily: fonts.bold, fontSize: 12, color: colors.primary },
  replyPreviewSnippet: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 1,
  },
  replyPreviewCancel: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
