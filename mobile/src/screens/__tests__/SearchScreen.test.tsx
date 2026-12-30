import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fetchGroups, fetchServerInfo, getGroupMediaAlbums, searchGroupPhotos, searchPosts } from '@famlin/api-client'

import { SearchScreen } from '@/screens/SearchScreen'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

const mockNavigate = jest.fn()

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts?.query ? `${key}:${opts.query}` : key),
    i18n: { language: 'en' },
  }),
}))
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: { groupId: 'g1', groupName: 'Family' } }),
}))
jest.mock('@/components/KeyboardAware', () => ({ KeyboardAvoidingSafeAreaView: ({ children }: any) => children }))
jest.mock('@/components/ScreenHeader', () => ({ ScreenHeader: () => null }))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/PostCard', () => {
  const { Text } = require('react-native')
  return { PostCard: ({ post }: any) => <Text>{post.content}</Text> }
})
jest.mock('expo-image', () => ({ Image: () => null }))
jest.mock('@/api/uploads', () => ({ getUploadUrl: (path: string) => `https://famlin.test${path}?token=t` }))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  fetchGroups: jest.fn(),
  fetchServerInfo: jest.fn(),
  getGroupMediaAlbums: jest.fn(),
  searchGroupPhotos: jest.fn(),
  searchPosts: jest.fn(),
}))

const photo = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  source: 'album',
  type: 'IMAGE',
  takenAt: '2024-06-01T10:00:00.000Z',
  width: 100,
  height: 100,
  thumbnailUrl: `/api/media/assets/l1/${id}/thumbnail.jpg`,
  previewUrl: `/api/media/assets/l1/${id}/preview.jpg`,
  originalUrl: `/api/media/assets/l1/${id}/original.jpg`,
  ...extra,
})

function renderScreen({ features, albums }: { features: string[]; albums: Array<{ provider: string }> }) {
  resetServerFeatureCache()
  ;(fetchServerInfo as jest.Mock).mockResolvedValue({ features })
  ;(getGroupMediaAlbums as jest.Mock).mockResolvedValue(
    albums.map((a, i) => ({ linkId: `l${i}`, albumName: 'Album', assetCount: 3, ...a }))
  )
  ;(searchPosts as jest.Mock).mockResolvedValue({ items: [], nextCursor: null })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  return render(
    <QueryClientProvider client={client}>
      <SearchScreen />
    </QueryClientProvider>
  )
}

async function searchPhotosFor(text: string) {
  await fireEvent.press(await screen.findByText('search.tabPhotos'))
  await fireEvent.changeText(screen.getByPlaceholderText('search.photosPlaceholder'), text)
}

describe('SearchScreen photo search', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })
  // FlatList renders further cells in timed batches (updateCellsBatchingPeriod,
  // 50ms); let those land inside act before the test unmounts.
  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
  })

  it('hides the Photos tab when the server lacks smartPhotoSearch', async () => {
    await renderScreen({ features: [], albums: [{ provider: 'immich' }] })
    // Let server-info settle; the album list is never even requested.
    await waitFor(() => expect(fetchServerInfo).toHaveBeenCalled())
    await screen.findByPlaceholderText('search.placeholder')
    expect(screen.queryByText('search.tabPhotos')).toBeNull()
    expect(getGroupMediaAlbums).not.toHaveBeenCalled()
  })

  it('hides the Photos tab when the family has no Immich album', async () => {
    await renderScreen({ features: ['smartPhotoSearch'], albums: [{ provider: 'local' }] })
    await waitFor(() => expect(getGroupMediaAlbums).toHaveBeenCalledWith('g1'))
    await screen.findByPlaceholderText('search.placeholder')
    expect(screen.queryByText('search.tabPhotos')).toBeNull()
  })

  it('shows photo results and opens the viewer with the post bar metadata', async () => {
    ;(searchGroupPhotos as jest.Mock).mockResolvedValue({
      items: [photo('a1', { postId: 'p1', postAssetUrl: '/api/media/assets/l1/a1/original.jpg' }), photo('a2')],
      nextCursor: null,
      searchable: true,
    })
    await renderScreen({ features: ['smartPhotoSearch'], albums: [{ provider: 'immich' }] })
    await searchPhotosFor('beach')
    expect(screen.getByText('search.photosHint')).toBeTruthy()

    const tile = await screen.findByTestId('photo-tile-a2', {}, { timeout: 2000 })
    expect(searchGroupPhotos).toHaveBeenCalledWith('g1', 'beach', { cursor: undefined })
    expect(screen.getByTestId('photo-tile-a1')).toBeTruthy()

    await fireEvent.press(tile)
    expect(mockNavigate).toHaveBeenCalledWith('ImageViewer', {
      urls: [
        'https://famlin.test/api/media/assets/l1/a1/preview.jpg?token=t',
        'https://famlin.test/api/media/assets/l1/a2/preview.jpg?token=t',
      ],
      items: [
        {
          postId: 'p1',
          assetUrl: '/api/media/assets/l1/a1/original.jpg',
          downloadUrl: 'https://famlin.test/api/media/assets/l1/a1/original.jpg?token=t',
        },
        { downloadUrl: 'https://famlin.test/api/media/assets/l1/a2/original.jpg?token=t' },
      ],
      initialIndex: 1,
    })
    expect(searchPosts).not.toHaveBeenCalled()
  })

  it('shows an empty state when nothing matches', async () => {
    ;(searchGroupPhotos as jest.Mock).mockResolvedValue({ items: [], nextCursor: null, searchable: true })
    await renderScreen({ features: ['smartPhotoSearch'], albums: [{ provider: 'immich' }] })
    await searchPhotosFor('giraffe')
    expect(await screen.findByText('search.photosEmptyTitle:giraffe', {}, { timeout: 2000 })).toBeTruthy()
  })

  it('explains when the server reports the family is not searchable', async () => {
    ;(searchGroupPhotos as jest.Mock).mockResolvedValue({ items: [], nextCursor: null, searchable: false })
    await renderScreen({ features: ['smartPhotoSearch'], albums: [{ provider: 'immich' }] })
    await searchPhotosFor('beach')
    expect(await screen.findByText('search.photosUnavailable', {}, { timeout: 2000 })).toBeTruthy()
  })

  it('shows an error state with a retry', async () => {
    ;(searchGroupPhotos as jest.Mock).mockRejectedValue(new Error('boom'))
    await renderScreen({ features: ['smartPhotoSearch'], albums: [{ provider: 'immich' }] })
    await searchPhotosFor('beach')
    expect(await screen.findByText('search.photosErrorTitle', {}, { timeout: 2000 })).toBeTruthy()
    // The style Button, so non-flat theme styles apply; pressing it refetches.
    ;(searchGroupPhotos as jest.Mock).mockResolvedValue({ items: [photo('a1')], nextCursor: null, searchable: true })
    await fireEvent.press(screen.getByText('common.tryAgain'))
    expect(await screen.findByTestId('photo-tile-a1')).toBeTruthy()
  })
})

describe('SearchScreen across families', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(fetchGroups as jest.Mock).mockResolvedValue([
      { id: 'g1', name: 'Family' },
      { id: 'g2', name: 'In-laws' },
    ])
  })
  afterEach(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
  })

  it('offers no "all families" choice on a server without searchAllFamilies', async () => {
    await renderScreen({ features: [], albums: [] })
    await screen.findByPlaceholderText('search.placeholder')
    expect(screen.queryByText('search.allFamilies')).toBeNull()
    expect(fetchGroups).not.toHaveBeenCalled()
  })

  it('searches every family once chosen, and shows the comment that matched', async () => {
    await renderScreen({ features: ['searchAllFamilies'], albums: [] })
    ;(searchPosts as jest.Mock).mockResolvedValue({
      items: [
        {
          id: 'p1',
          content: 'Holiday',
          searchMatch: { commentId: 'c1', excerpt: 'a lighthouse', author: { id: 'u2', name: 'Bob' } },
        },
      ],
      nextCursor: null,
    })
    await fireEvent.changeText(await screen.findByPlaceholderText('search.placeholder'), 'lighthouse')
    await waitFor(() => expect(searchPosts).toHaveBeenCalledWith({ groupId: 'g1', q: 'lighthouse', cursor: undefined }))
    await fireEvent.press(await screen.findByText('search.allFamilies'))
    await waitFor(() => expect(searchPosts).toHaveBeenCalledWith({ q: 'lighthouse', cursor: undefined }))
    expect(await screen.findByText('search.matchedComment')).toBeTruthy()
  })
})
