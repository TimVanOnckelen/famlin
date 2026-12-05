import React, { useMemo, useRef, useState } from 'react'
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withSpring, runOnJS } from 'react-native-reanimated'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Icon } from '@/components/Icon'
import { Avatar } from '@/components/Avatar'
import { MediaThumbnail } from '@/components/MediaThumbnail'
import { ReactorStack } from '@/components/ReactorStack'
import { EmptyState } from '@/components/EmptyState'
import { ChatComposer } from '@/components/ChatComposer'
import {
  ChatMessage,
  chatConversationsQueryKey,
  chatMessagesQueryKey,
  fetchChatConversations,
  sendChatMessage,
  sendChatConversationMessage,
  fetchGroups,
  fetchGroupMembers,
  isChatEncryptionSupported,
} from '@famlin/api-client'
import { getUploadUrl } from '@/api/uploads'
import { formatRelativeDate } from '@/i18n/utils'
import { isVideoUrl } from '@/utils/media'
import { useAuthStore } from '@/stores/authStore'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { useChatConversationMessages } from '@/hooks/useChatConversationMessages'
import { prependChatMessageToCache } from '@/utils/chatCache'

// WhatsApp-style swipe-to-reply tuning: cap how far the bubble can be dragged
// and how far past that cap counts as a deliberate "reply" gesture rather
// than an accidental nudge.
const MAX_SWIPE_TRANSLATION = 60
const SWIPE_REPLY_THRESHOLD_RATIO = 0.35

export function ChatScreen() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const { groupId, groupName: routeGroupName } = route.params as { groupId: string; groupName?: string }
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const insets = useSafeAreaInsets()
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null)
  const flatListRef = useRef<FlatList<ChatMessage>>(null)
  const directMessagesSupport = useServerFeatureSupport('directMessages')
  const modern = directMessagesSupport === 'supported'

  // Group name/member count reuse whatever the app already fetches for group
  // info rather than rebuilding it: the groups list (same ['groups'] cache
  // FeedScreen populates) for the name when the caller didn't already pass
  // one, and the members endpoint (same one GroupMembersScreen uses) for the
  // count + header avatar stack.
  const { data: groups } = useQuery({
    queryKey: ['groups'],
    queryFn: fetchGroups,
    enabled: !routeGroupName,
  })
  const groupName = routeGroupName ?? groups?.find((g) => g.id === groupId)?.name ?? ''

  const { data: members } = useQuery({
    queryKey: ['groupMembers', groupId],
    queryFn: () => fetchGroupMembers(groupId),
  })

  const conversationsQuery = useQuery({
    queryKey: chatConversationsQueryKey(),
    queryFn: fetchChatConversations,
    enabled: modern,
  })
  const conversationId = conversationsQuery.data?.items.find(
    (conversation) => conversation.kind === 'FAMILY' && conversation.group?.id === groupId
  )?.id
  const messagesScope = modern
    ? ({ modern: true, conversationId: conversationId ?? '' } as const)
    : ({ modern: false, groupId } as const)
  const { query, items: feedMessages, onEndReached, unavailable } = useChatConversationMessages(messagesScope)
  const messages = feedMessages as ChatMessage[]
  const { isLoading, isFetchingNextPage } = query

  async function send(body: { content?: string; attachmentUrl?: string }) {
    if (modern && conversationId) {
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
    const created = await sendChatMessage(groupId, {
      ...body,
      replyToMessageId: replyTarget?.id,
    })
    setReplyTarget(null)
    prependChatMessageToCache(queryClient, ['chatMessages', groupId], created)
    flatListRef.current?.scrollToOffset({ offset: 0, animated: true })
    await queryClient.invalidateQueries({
      queryKey: modern ? chatMessagesQueryKey(conversationId ?? '') : ['chatMessages', groupId],
    })
    return created
  }

  function handleSwipeToReply(message: ChatMessage) {
    setReplyTarget(message)
  }

  // Best-effort "jump to the original message" — only ever looks at what's
  // already loaded (no fetch-more-pages-until-found; out of scope for v1).
  function handleJumpToOriginal(messageId: string) {
    const index = messages.findIndex((m) => m.id === messageId)
    if (index === -1) return
    try {
      flatListRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true })
    } catch {
      // scrollToIndex can throw synchronously when the target row hasn't been
      // measured yet — the async failure path is handled by
      // onScrollToIndexFailed below.
    }
  }

  // Inverted list + variable-height rows means scrollToIndex can't always
  // resolve a target's offset up front. Best-effort fallback to the
  // approximate offset instead of letting it throw.
  function handleScrollToIndexFailed(info: { index: number; averageItemLength: number }) {
    flatListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true })
  }

  // The read receipt only ever decorates the current user's single most
  // recent message — messages are newest-first, so the first own-authored
  // item in the list is it. Keep this simple, no per-message tracking.
  const latestOwnMessageId = useMemo(() => messages.find((m) => m.authorId === user?.id)?.id, [messages, user?.id])

  const stale = unavailable || (modern && conversationsQuery.isFetched && !conversationId)
  if (stale) {
    return (
      <SafeAreaView style={styles.container}>
        <EmptyState
          title={t('chat.conversationUnavailable')}
          subtitle={t('chat.conversationUnavailableSubtitle')}
          centerSubtitle
        />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backButton}
          accessibilityLabel={t('common.back')}
        >
          <Icon name="arrow-left" size={20} color={colors.primary} />
        </TouchableOpacity>
        {!!members && members.length > 0 && <ReactorStack reactors={members} />}
        <View style={styles.headerInfo}>
          <Text style={styles.headerGroupName} numberOfLines={1}>
            {groupName}
          </Text>
          {!!members && (
            <Text style={styles.headerMemberCount}>{t('groupMembers.count', { count: members.length })}</Text>
          )}
        </View>
      </View>

      <KeyboardAvoidingView
        testID="chat-keyboard-avoider"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
        keyboardVerticalOffset={Platform.OS === 'ios' ? -insets.bottom : 0}
      >
        {isLoading || (modern && !conversationId) ? (
          <View style={styles.initialLoading}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <FlatList
            testID="family-chat-list"
            style={styles.flex}
            ref={flatListRef}
            data={messages}
            inverted
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.5}
            onScrollToIndexFailed={handleScrollToIndexFailed}
            renderItem={({ item }) => (
              <ChatMessageRow
                message={item}
                isOwn={item.authorId === user?.id}
                showReadReceipt={item.id === latestOwnMessageId && (item.readBy?.length ?? 0) > 0}
                onPressAttachment={() =>
                  navigation.navigate('ImageViewer', { urls: [getUploadUrl(item.attachmentUrl!)], initialIndex: 0 })
                }
                onPressMilestone={() => {
                  if (item.refPostId) navigation.navigate('PostDetail', { postId: item.refPostId })
                }}
                onSwipeToReply={handleSwipeToReply}
                onPressReplyQuote={handleJumpToOriginal}
              />
            )}
            ListFooterComponent={
              isFetchingNextPage ? <ActivityIndicator style={styles.loadingMore} color={colors.primary} /> : undefined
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

function ChatMessageRow({
  message,
  isOwn,
  showReadReceipt,
  onPressAttachment,
  onPressMilestone,
  onSwipeToReply,
  onPressReplyQuote,
}: {
  message: ChatMessage
  isOwn: boolean
  showReadReceipt: boolean
  onPressAttachment: () => void
  onPressMilestone: () => void
  onSwipeToReply: (message: ChatMessage) => void
  onPressReplyQuote: (messageId: string) => void
}) {
  const { t } = useTranslation()
  const encryption = (message as ChatMessage & { encryption?: string }).encryption
  const encryptionSupported = !encryption || isChatEncryptionSupported(encryption)

  // Hooks must run unconditionally on every render — the SYSTEM_MILESTONE
  // early return below happens before any of this is used, but `kind` is
  // invariant for a given message id, so the branch a row instance takes
  // never actually changes across its lifetime.
  const translateX = useSharedValue(0)

  const bubbleAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }))
  const replyIconAnimatedStyle = useAnimatedStyle(() => ({
    opacity: Math.min(Math.abs(translateX.value) / (MAX_SWIPE_TRANSLATION * SWIPE_REPLY_THRESHOLD_RATIO), 1),
  }))

  if (message.kind === 'SYSTEM_MILESTONE') {
    return (
      <View style={styles.milestoneRow}>
        <TouchableOpacity
          style={styles.milestonePill}
          activeOpacity={message.refPostId ? 0.7 : 1}
          disabled={!message.refPostId}
          onPress={onPressMilestone}
        >
          <Icon name="gift" size={14} color={colors.milestoneText} />
          <Text style={styles.milestonePillText}>{message.content}</Text>
        </TouchableOpacity>
      </View>
    )
  }

  // Own messages sit at the right edge, so they swipe left to reveal the
  // reply icon where the bubble used to be; other people's messages swipe
  // right, revealing the icon just past their avatar — matching WhatsApp.
  const panGesture = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .failOffsetY([-10, 10])
    .onUpdate((event) => {
      translateX.value = isOwn
        ? Math.max(-MAX_SWIPE_TRANSLATION, Math.min(0, event.translationX))
        : Math.max(0, Math.min(MAX_SWIPE_TRANSLATION, event.translationX))
    })
    .onEnd(() => {
      if (encryptionSupported && Math.abs(translateX.value) > MAX_SWIPE_TRANSLATION * SWIPE_REPLY_THRESHOLD_RATIO) {
        runOnJS(onSwipeToReply)(message)
      }
      translateX.value = withSpring(0)
    })

  const replyToAttachmentLabel = (attachmentUrl: string) =>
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
      {!isOwn && <Avatar name={message.author.name} avatarUrl={message.author.avatarUrl} size={32} />}
      <GestureDetector gesture={panGesture}>
        <Animated.View
          style={[styles.bubbleColumn, isOwn ? styles.bubbleColumnOwn : styles.bubbleColumnOther, bubbleAnimatedStyle]}
        >
          {!isOwn && <Text style={styles.messageAuthor}>{message.author.name}</Text>}
          <View style={[styles.bubble, isOwn ? styles.bubbleOwn : styles.bubbleOther]}>
            {!encryptionSupported ? (
              <Text style={[styles.messageText, isOwn ? styles.messageTextOwn : styles.messageTextOther]}>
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
                          (message.replyTo.attachmentUrl ? replyToAttachmentLabel(message.replyTo.attachmentUrl) : '')}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
                {!!message.attachmentUrl && (
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={onPressAttachment}
                    accessibilityLabel={t('postDetail.viewAttachment')}
                  >
                    <MediaThumbnail
                      url={getUploadUrl(message.attachmentUrl, 'thumbnail')}
                      fallbackUrl={getUploadUrl(message.attachmentUrl)}
                      style={styles.attachmentImage}
                    />
                  </TouchableOpacity>
                )}
                {!!message.content && (
                  <Text style={[styles.messageText, isOwn ? styles.messageTextOwn : styles.messageTextOther]}>
                    {message.content}
                  </Text>
                )}
              </>
            )}
          </View>
          <Text style={[styles.messageTime, isOwn ? styles.messageTimeOwn : styles.messageTimeOther]}>
            {formatRelativeDate(message.createdAt)}
          </Text>
          {showReadReceipt && (
            <View style={styles.readReceiptRow}>
              <ReactorStack reactors={message.readBy} />
              <Text style={styles.readReceiptLabel}>{t('chat.readBy')}</Text>
            </View>
          )}
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerInfo: {
    flex: 1,
  },
  headerGroupName: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textTitle,
  },
  headerMemberCount: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 1,
  },
  initialLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    padding: 14,
    paddingBottom: 10,
    flexGrow: 1,
  },
  loadingMore: {
    marginVertical: 10,
  },
  milestoneRow: {
    alignItems: 'center',
    marginVertical: 10,
  },
  milestonePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.milestone,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.pill,
    maxWidth: '85%',
  },
  milestonePillText: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.milestoneText,
  },
  messageRow: {
    position: 'relative',
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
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
  replyIconWrapperOwn: {
    right: 0,
  },
  replyIconWrapperOther: {
    left: 40, // avatar size (32) + row gap (8) — sits where the bubble starts
  },
  messageRowOwn: {
    justifyContent: 'flex-end',
  },
  messageRowOther: {
    justifyContent: 'flex-start',
  },
  bubbleColumn: {
    maxWidth: '76%',
  },
  bubbleColumnOwn: {
    alignItems: 'flex-end',
  },
  bubbleColumnOther: {
    alignItems: 'flex-start',
  },
  messageAuthor: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.textMuted,
    marginBottom: 3,
    marginLeft: 4,
  },
  bubble: {
    borderRadius: radii.xs,
    paddingHorizontal: 13,
    paddingVertical: 10,
    overflow: 'hidden',
  },
  bubbleOwn: {
    backgroundColor: colors.primary,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    borderBottomLeftRadius: radii.card,
    borderBottomRightRadius: radii.xs,
  },
  bubbleOther: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
    borderBottomRightRadius: radii.card,
    borderBottomLeftRadius: radii.xs,
  },
  attachmentImage: {
    width: 200,
    height: 200,
    borderRadius: radii.input,
    marginBottom: 6,
  },
  replyQuote: {
    flexDirection: 'row',
    marginBottom: 6,
    borderRadius: radii.xsm,
    overflow: 'hidden',
  },
  replyQuoteBar: {
    width: 3,
    borderRadius: radii.xxs,
    marginRight: 6,
  },
  replyQuoteBarOwn: {
    backgroundColor: colors.surface,
  },
  replyQuoteBarOther: {
    backgroundColor: colors.primary,
  },
  replyQuoteTextWrap: {
    minWidth: 0,
    flexShrink: 1,
  },
  replyQuoteAuthor: {
    fontFamily: fonts.bold,
    fontSize: 12,
  },
  replyQuoteAuthorOwn: {
    color: colors.white,
  },
  replyQuoteAuthorOther: {
    color: colors.primary,
  },
  replyQuoteSnippet: {
    fontFamily: fonts.regular,
    fontSize: 12,
    marginTop: 1,
  },
  replyQuoteSnippetOwn: {
    color: 'rgba(255,255,255,0.85)',
  },
  replyQuoteSnippetOther: {
    color: colors.textMuted,
  },
  messageText: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 21,
  },
  messageTextOwn: {
    color: colors.white,
  },
  messageTextOther: {
    color: colors.textBody,
  },
  messageTime: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 3,
  },
  messageTimeOwn: {
    marginRight: 4,
  },
  messageTimeOther: {
    marginLeft: 4,
  },
  readReceiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    marginRight: 4,
  },
  readReceiptLabel: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.textMuted,
  },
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
  replyPreviewTextWrap: {
    flex: 1,
  },
  replyPreviewAuthor: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.primary,
  },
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
  attachmentPreviewRow: {
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  attachmentPreview: {
    width: 64,
    height: 64,
    borderRadius: radii.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  attachmentPreviewImage: {
    width: '100%',
    height: '100%',
  },
  attachmentUploadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachmentRemoveButton: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputContainer: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    paddingBottom: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  input: {
    flex: 1,
    backgroundColor: colors.bg,
    borderRadius: radii.xxl,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.textTitle,
    borderWidth: 1,
    borderColor: colors.border,
    maxHeight: 100,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: colors.border,
  },
})
