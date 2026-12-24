import React from 'react'
import { Alert, StyleSheet } from 'react-native'
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'
import { File } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import {
  createPost,
  fetchAlbumPosts,
  fetchGroups,
  fetchPersonalImmichConnection,
  fetchPersonalImmichTimeline,
  getGroupMediaAlbums,
  getGroupMediaPeople,
  getGroupPhotoTimeline,
  sharePersonalImmichPhotos,
} from '@famlin/api-client'

import { PhotosScreen } from '@/screens/PhotosScreen'
import { NewPostScreen } from '@/screens/NewPostScreen'
import { StoryComposerScreen } from '@/screens/StoryComposerScreen'
import { connection, photo, renderWithServer } from '@/test/personalImmich'

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
const mockNavigate = jest.fn()
let mockParams: object | undefined
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
  useIsFocused: () => true,
}))
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: any) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))
jest.mock('@shopify/flash-list', () => ({ FlashList: require('react-native').FlatList }))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/Logo', () => ({ BrandLogo: () => null }))
jest.mock('@/components/Avatar', () => ({ Avatar: () => null }))
jest.mock('@/components/KeyboardAware', () => ({ KeyboardAwareScrollView: ({ children }: any) => children }))
jest.mock('@/components/LocationPickerModal', () => ({ LocationPickerModal: () => null }))
jest.mock('@/components/style/FloatingTabBar', () => ({ useTabBarClearance: () => 0 }))
jest.mock('expo-image', () => ({ Image: () => null }))
jest.mock('expo-image-picker', () => ({ MediaTypeOptions: { All: 'All', Images: 'Images' } }))
jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(), VideoView: 'VideoView' }))
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }))
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(), isAvailableAsync: jest.fn() }))
jest.mock('expo-file-system', () => {
  const File = Object.assign(
    jest.fn().mockImplementation((_dir: unknown, name: string) => ({
      uri: `file:///cache/${name}`,
      exists: false,
      delete: jest.fn(),
    })),
    { downloadFileAsync: jest.fn(async (_url: string, destination: unknown) => destination) }
  )
  return { File, Directory: jest.fn(), Paths: { cache: '/cache' } }
})
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  refreshMediaToken: jest.fn(async () => {}),
  fetchServerInfo: jest.fn(),
  fetchGroups: jest.fn(),
  fetchMyCircles: jest.fn(async () => []),
  fetchAlbumPosts: jest.fn(),
  getGroupMediaAlbums: jest.fn(),
  getGroupMediaPeople: jest.fn(),
  getGroupPhotoTimeline: jest.fn(),
  createPost: jest.fn(),
  fetchPersonalImmichConnection: jest.fn(),
  fetchPersonalImmichTimeline: jest.fn(),
  sharePersonalImmichPhotos: jest.fn(),
}))

const shared = [{ assetId: 'a', type: 'IMAGE' as const, url: '/uploads/x.jpg', thumbnailUrl: null }]

let alert: jest.SpyInstance
beforeEach(() => {
  jest.clearAllMocks()
  mockParams = undefined
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  jest
    .mocked(fetchGroups)
    .mockResolvedValue([{ id: 'g1', name: 'Family', allowedPostTypes: ['UPDATE'], storiesEnabled: true }] as never)
  jest.mocked(fetchAlbumPosts).mockResolvedValue({ items: [], nextCursor: null })
  jest.mocked(getGroupMediaAlbums).mockResolvedValue([])
  jest.mocked(getGroupMediaPeople).mockResolvedValue([])
  jest.mocked(getGroupPhotoTimeline).mockResolvedValue({ items: [], nextCursor: null })
  jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection())
  jest.mocked(fetchPersonalImmichTimeline).mockResolvedValue({ items: [photo('a')], nextCursor: null })
  jest.mocked(sharePersonalImmichPhotos).mockResolvedValue(shared)
})
afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80))
  })
  alert.mockRestore()
})

// Which of these testIDs and texts come first on screen.
function inRenderOrder(node: unknown, wanted: string[]): string[] {
  if (typeof node === 'string') return wanted.filter((value) => value === node)
  if (Array.isArray(node)) return node.flatMap((child) => inRenderOrder(child, wanted))
  const element = node as { props?: { testID?: string }; children?: unknown } | null
  if (!element) return []
  const own = wanted.filter((value) => value === element.props?.testID)
  return [...own, ...inRenderOrder(element.children ?? [], wanted)]
}

describe('PhotosScreen', () => {
  it('looks as before and asks for no library without the feature', async () => {
    await renderWithServer(<PhotosScreen />, ['stories'])
    expect(await screen.findByText('photos.emptyTitle')).toBeTruthy()
    expect(screen.queryByText('myImmich.family')).toBeNull()
    expect(fetchPersonalImmichConnection).not.toHaveBeenCalled()
    expect(fetchPersonalImmichTimeline).not.toHaveBeenCalled()
  })

  it('switches to My Immich and shares a selection into a new post', async () => {
    await renderWithServer(<PhotosScreen />)
    await fireEvent.press(await screen.findByText('myImmich.title'))
    await fireEvent.press(await screen.findByTestId('immich-check-a'))
    // Above the grid, so the tab's new-post button can't cover it.
    expect(inRenderOrder(screen.toJSON(), ['immich-grid', 'myImmich.shareCount'])).toEqual([
      'myImmich.shareCount',
      'immich-grid',
    ])
    expect(StyleSheet.flatten(screen.getByTestId('immich-grid').props.contentContainerStyle).paddingBottom).toBe(110)
    await fireEvent.press(screen.getByText('myImmich.shareCount'))
    expect(sharePersonalImmichPhotos).toHaveBeenCalledWith(['a'])
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('NewPost', { attachedUrls: ['/uploads/x.jpg'] }))
  })

  it('opens the viewer when a tile is tapped with nothing selected', async () => {
    jest.mocked(fetchPersonalImmichTimeline).mockResolvedValue({ items: [photo('v', 'VIDEO')], nextCursor: null })
    await renderWithServer(<PhotosScreen />)
    await fireEvent.press(await screen.findByText('myImmich.title'))
    await fireEvent.press(await screen.findByTestId('immich-tile-v'))
    expect(mockNavigate).toHaveBeenCalledWith('ImageViewer', {
      urls: [expect.stringContaining('/api/personal-immich/assets/v/video.mp4')],
      initialIndex: 0,
    })
  })
})

describe('NewPostScreen', () => {
  async function postTwice() {
    jest
      .mocked(createPost)
      .mockRejectedValueOnce({ response: { data: { error: 'nope' } } })
      .mockResolvedValueOnce({ id: 'p1' } as never)
    // Posting is off until the families have loaded.
    await screen.findByText('Family')
    await fireEvent.press(await screen.findByText('newPost.postButton'))
    await waitFor(() => expect(alert).toHaveBeenCalled())
    await fireEvent.press(screen.getByText('newPost.postButton'))
    await waitFor(() => expect(createPost).toHaveBeenCalledTimes(2))
    expect(createPost).toHaveBeenLastCalledWith(expect.objectContaining({ uploadedAssetUrls: ['/uploads/x.jpg'] }))
  }

  it('starts with the media shared from the Photos tab and never shares it again', async () => {
    mockParams = { attachedUrls: ['/uploads/x.jpg'] }
    await renderWithServer(<NewPostScreen />)
    await postTwice()
    expect(sharePersonalImmichPhotos).not.toHaveBeenCalled()
  })

  it('attaches from the picker, sharing once across a retried post', async () => {
    await renderWithServer(<NewPostScreen />)
    await fireEvent.press(await screen.findByText('newPost.postType.update'))
    await fireEvent.press(await screen.findByText('myImmich.title'))
    await fireEvent.press(await screen.findByTestId('immich-tile-a'))
    await fireEvent.press(screen.getByText('myImmich.addCount'))
    await waitFor(() => expect(screen.queryByTestId('immich-tile-a')).toBeNull())
    await postTwice()
    expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(1)
  })

  it('keeps the picker open and explains a refused share', async () => {
    jest.mocked(sharePersonalImmichPhotos).mockRejectedValue({ response: { data: { code: 'videoTooLong' } } })
    await renderWithServer(<NewPostScreen />)
    await fireEvent.press(await screen.findByText('newPost.postType.update'))
    await fireEvent.press(await screen.findByText('myImmich.title'))
    await fireEvent.press(await screen.findByTestId('immich-tile-a'))
    await fireEvent.press(screen.getByText('myImmich.addCount'))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('common.error', 'myImmich.errors.videoTooLong'))
    expect(screen.getByTestId('immich-tile-a')).toBeTruthy()
  })
})

describe('StoryComposerScreen', () => {
  it('loads one library photo as a local file, without sharing it', async () => {
    jest
      .mocked(fetchPersonalImmichTimeline)
      .mockResolvedValue({ items: [photo('v', 'VIDEO'), photo('a'), photo('b')], nextCursor: null })
    await renderWithServer(<StoryComposerScreen />)
    await fireEvent.press(await screen.findByText('myImmich.title'))
    await fireEvent.press(await screen.findByTestId('immich-tile-a'))
    expect(screen.queryByTestId('immich-tile-v')).toBeNull()
    await fireEvent.press(screen.getByTestId('immich-tile-b'))
    await fireEvent.press(screen.getByText('myImmich.addCount'))
    await waitFor(() => expect(screen.getByLabelText('stories.addText')).toBeTruthy())
    expect(File.downloadFileAsync).toHaveBeenCalledWith(
      expect.stringContaining('/api/personal-immich/assets/b/preview.jpg'),
      expect.objectContaining({ uri: 'file:///cache/immich-story-b.jpg' })
    )
    expect(sharePersonalImmichPhotos).not.toHaveBeenCalled()
    expect(Sharing.shareAsync).not.toHaveBeenCalled()
  })
})
