import { useNavigation } from '@react-navigation/native'
import { useQuery } from '@tanstack/react-query'
import {
  chatUnreadConversationsQueryKey,
  fetchChatConversationUnreadCounts,
  fetchChatUnreadCounts,
  fetchGroups,
} from '@famlin/api-client'

import { Group } from '@/types'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { chatEntryTarget, chatUnreadTotal } from '@/utils/chatNavigation'

// Chat's entry point and unread total, shared by the Chat tab (MainTabs) and
// chrome that offers chat elsewhere (Social's header button). Shares the
// ['groups']/['chat-unread'] caches FeedScreen already populates.
export function useChatEntry() {
  const navigation = useNavigation<any>()
  const directMessagesSupport = useServerFeatureSupport('directMessages')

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

  // The chat tab has no screen of its own inside the tab navigator — Chat/
  // ChatGroupPicker are sibling stack screens (see App.tsx), same precedent
  // as FeedScreen's own openChat(): a single chat-enabled group jumps
  // straight in, more than one goes through the picker.
  function openChat() {
    const target = chatEntryTarget(directMessagesSupport, chatGroups)
    if (!target) return
    if (target.route === 'Chat') navigation.navigate(target.route, target.params)
    else navigation.navigate(target.route)
  }

  return { showChat, unreadTotal, openChat }
}
