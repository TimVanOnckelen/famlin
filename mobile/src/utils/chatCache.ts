import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { chatMessagesQueryKey, type ChatConversationMessagesPage } from '@famlin/api-client'

type ChatMessagesPage<T> = { items: T[]; nextCursor: string | null }

export function prependChatMessageToCache<T>(
  queryClient: QueryClient,
  queryKey: readonly string[],
  message: T
) {
  queryClient.setQueryData<InfiniteData<ChatMessagesPage<T>>>(
    queryKey,
    (current) => {
      if (!current) return current
      const [firstPage, ...rest] = current.pages
      if (!firstPage) return current
      return {
        ...current,
        pages: [{ ...firstPage, items: [message, ...firstPage.items] }, ...rest],
      }
    }
  )
}

export function removeChatMessageFromCache(queryClient: QueryClient, conversationId: string, messageId: string) {
  queryClient.setQueryData<InfiniteData<ChatConversationMessagesPage>>(
    chatMessagesQueryKey(conversationId),
    (current) => {
      if (!current) return current
      return {
        ...current,
        pages: current.pages.map((page) => ({
          ...page,
          items: page.items.filter((message) => message.id !== messageId),
        })),
      }
    }
  )
}
