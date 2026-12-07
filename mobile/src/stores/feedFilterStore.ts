import { create } from 'zustand'

interface FeedFilterState {
  /** The feed's selected family ids (empty = all), published by FeedScreen. */
  groupIds: string[]
  setGroupIds: (groupIds: string[]) => void
}

// Lets chrome that lives outside the feed screen (Social's header above the
// tab row, Glass's search button) open search for the family the feed is
// filtered to. Only FeedScreen writes it, and only under those styles.
export const useFeedFilterStore = create<FeedFilterState>((set) => ({
  groupIds: [],
  setGroupIds: (groupIds) => set({ groupIds }),
}))
