import { useNavigation } from '@react-navigation/native'
import { useQuery } from '@tanstack/react-query'
import { fetchGroups } from '@famlin/api-client'

import { Group } from '@/types'
import { useFeedFilterStore } from '@/stores/feedFilterStore'

// Search is per family: the one the feed is narrowed to, else the first.
// `available` is false for a user in no family (nothing to search).
export function useOpenSearch() {
  const navigation = useNavigation<any>()
  const filter = useFeedFilterStore((s) => s.groupIds)
  const { data: groups } = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  const list: Group[] = groups ?? []
  const group = (filter.length === 1 ? list.find((g) => g.id === filter[0]) : undefined) ?? list[0]
  return {
    available: list.length > 0,
    openSearch: () => navigation.navigate('Search', { groupId: group?.id, groupName: group?.name }),
  }
}
