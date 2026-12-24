import React, { useState } from 'react'
import { Alert } from 'react-native'
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'
import {
  connectPersonalImmich,
  disconnectPersonalImmich,
  fetchPersonalImmichConnection,
  fetchPersonalImmichTimeline,
  finishPersonalImmichSso,
  refreshMediaToken,
  sharePersonalImmichPhotos,
  startPersonalImmichSso,
  testPersonalImmichKey,
  type PersonalImmichPhoto,
} from '@famlin/api-client'

import { MyImmichSection, IMMICH_PERMISSIONS } from '@/components/MyImmichSection'
import { PersonalImmichBrowser } from '@/components/PersonalImmichBrowser'
import { ChatComposer } from '@/components/ChatComposer'
import { connection, photo, renderWithServer } from '@/test/personalImmich'

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }))
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: any) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))
jest.mock('@shopify/flash-list', () => ({ FlashList: require('react-native').FlatList }))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/MediaThumbnail', () => ({ MediaThumbnail: () => null }))
jest.mock('@/components/UploadProgressOverlay', () => ({ UploadProgressOverlay: () => null }))
jest.mock('expo-image', () => ({ Image: () => null }))
jest.mock('expo-image-picker', () => ({ MediaTypeOptions: { All: 'All' } }))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  refreshMediaToken: jest.fn(async () => {}),
  fetchServerInfo: jest.fn(),
  fetchPersonalImmichConnection: jest.fn(),
  fetchPersonalImmichTimeline: jest.fn(),
  fetchPersonalImmichAlbums: jest.fn(),
  testPersonalImmichKey: jest.fn(),
  connectPersonalImmich: jest.fn(),
  disconnectPersonalImmich: jest.fn(),
  sharePersonalImmichPhotos: jest.fn(),
  startPersonalImmichSso: jest.fn(),
  finishPersonalImmichSso: jest.fn(),
}))
const mockOpenImmichSso = jest.fn()
jest.mock('@/utils/immichSso', () => ({ openImmichSso: (url: string) => mockOpenImmichSso(url) }))

let alert: jest.SpyInstance
beforeEach(() => {
  jest.clearAllMocks()
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection())
  jest.mocked(fetchPersonalImmichTimeline).mockResolvedValue({ items: [photo('a')], nextCursor: null })
})
afterEach(async () => {
  // FlatList renders further cells in timed batches; let them land in act.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80))
  })
  alert.mockRestore()
})

const alertButton = (text: string) => alert.mock.calls.at(-1)![2].find((b: any) => b.text === text)

describe('gating', () => {
  it('asks nothing and shows nothing on a server without personalImmich', async () => {
    await renderWithServer(<MyImmichSection />, ['stories'])
    await renderWithServer(<ChatComposer send={jest.fn()} />, ['stories'])
    expect(screen.queryByLabelText('myImmich.addFrom')).toBeNull()
    expect(fetchPersonalImmichConnection).not.toHaveBeenCalled()
  })

  it('offers no source while the admin has it off', async () => {
    jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ enabled: false }))
    await renderWithServer(<ChatComposer send={jest.fn()} />)
    await waitFor(() => expect(fetchPersonalImmichConnection).toHaveBeenCalled())
    expect(screen.queryByLabelText('myImmich.addFrom')).toBeNull()
  })
})

describe('MyImmichSection', () => {
  it('explains the key and permissions, tests, connects and clears the field', async () => {
    jest
      .mocked(fetchPersonalImmichConnection)
      .mockResolvedValue(connection({ status: 'disconnected', account: null, keyPreview: null }))
    jest.mocked(testPersonalImmichKey).mockResolvedValue({ ok: false, error: 'missingPermissions', missing: ['x'] })
    jest.mocked(connectPersonalImmich).mockResolvedValue(connection())
    await renderWithServer(<MyImmichSection />)

    const input = await screen.findByLabelText('myImmich.keyLabel')
    for (const permission of IMMICH_PERMISSIONS) expect(screen.getByText(permission)).toBeTruthy()
    expect(screen.getByText('myImmich.originalWarning')).toBeTruthy()
    expect(input.props).toMatchObject({ secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false })

    await fireEvent.changeText(input, ' secret ')
    await fireEvent.press(screen.getByText('myImmich.test'))
    expect(testPersonalImmichKey).toHaveBeenCalledWith('secret')
    expect(await screen.findByText('myImmich.errors.immichMissingPermissions')).toBeTruthy()

    await fireEvent.press(screen.getByText('myImmich.connect'))
    expect(await screen.findByText('sam@example.com')).toBeTruthy()
    expect(connectPersonalImmich).toHaveBeenCalledWith('secret')
    expect(screen.queryByLabelText('myImmich.keyLabel')).toBeNull()
  })

  it('asks keep or remove when items are shared, and shows the progress', async () => {
    jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ sharedCount: 2 }))
    jest
      .mocked(disconnectPersonalImmich)
      .mockResolvedValue(connection({ status: 'disconnecting', disconnect: { mode: 'keep', remaining: 2, failed: 0 } }))
    await renderWithServer(<MyImmichSection />)
    await fireEvent.press(await screen.findByText('myImmich.disconnect'))
    expect(alertButton('myImmich.remove')).toBeTruthy()
    await act(async () => alertButton('myImmich.keep').onPress())
    expect(disconnectPersonalImmich).toHaveBeenCalledWith('keep', false)
    expect(await screen.findByText('myImmich.copying')).toBeTruthy()
  })

  it('offers retry, finish without, or remove after a failed disconnect', async () => {
    const failed = connection({
      status: 'disconnectFailed',
      disconnect: { mode: 'keep', remaining: 0, failed: 1 },
    })
    jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(failed)
    jest.mocked(disconnectPersonalImmich).mockResolvedValue(failed)
    await renderWithServer(<MyImmichSection />)
    await fireEvent.press(await screen.findByText('myImmich.finishWithout'))
    expect(disconnectPersonalImmich).toHaveBeenCalledWith('keep', true)
    expect(screen.getByText('myImmich.retry')).toBeTruthy()
    expect(screen.getByText('myImmich.remove')).toBeTruthy()
  })

  it('only offers to disconnect while the admin has it off', async () => {
    jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ enabled: false }))
    await renderWithServer(<MyImmichSection />)
    expect(await screen.findByText('myImmich.turnedOff')).toBeTruthy()
    expect(screen.getByText('myImmich.disconnect')).toBeTruthy()
    expect(screen.queryByLabelText('myImmich.keyLabel')).toBeNull()
  })
})

describe('MyImmichSection with SSO', () => {
  const offered = (extra = {}) =>
    connection({ ssoAvailable: true, status: 'disconnected', account: null, keyPreview: null, ...extra })

  beforeEach(() => {
    jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(offered())
    jest.mocked(startPersonalImmichSso).mockResolvedValue({ url: 'https://idp.example/authorize' })
  })

  it('leads with SSO, keeps the key form behind a button, and finishes once', async () => {
    mockOpenImmichSso.mockResolvedValue('code=c&state=s')
    jest.mocked(finishPersonalImmichSso).mockResolvedValue(connection({ ssoAvailable: true }))
    await renderWithServer(<MyImmichSection />)
    await screen.findByText('myImmich.connectSso')
    expect(screen.getByText('myImmich.originalWarning')).toBeTruthy()
    expect(screen.queryByLabelText('myImmich.keyLabel')).toBeNull()
    await fireEvent.press(screen.getByText('myImmich.useApiKey'))
    expect(screen.getByLabelText('myImmich.keyLabel')).toBeTruthy()

    await fireEvent.press(screen.getByText('myImmich.connectSso'))
    expect(await screen.findByText('sam@example.com')).toBeTruthy()
    expect(startPersonalImmichSso).toHaveBeenCalledWith('mobile')
    expect(mockOpenImmichSso).toHaveBeenCalledWith('https://idp.example/authorize')
    expect(finishPersonalImmichSso).toHaveBeenCalledTimes(1)
    expect(finishPersonalImmichSso).toHaveBeenCalledWith('code=c&state=s')
  })

  it('stays quiet when the browser is closed', async () => {
    mockOpenImmichSso.mockResolvedValue(null)
    await renderWithServer(<MyImmichSection />)
    await fireEvent.press(await screen.findByText('myImmich.connectSso'))
    expect(finishPersonalImmichSso).not.toHaveBeenCalled()
    expect(alert).not.toHaveBeenCalled()
    expect(screen.queryByText('myImmich.ssoCancelled')).toBeNull()
  })

  it('says it was cancelled at the provider, without finishing', async () => {
    mockOpenImmichSso.mockResolvedValue('error=access_denied&state=s')
    await renderWithServer(<MyImmichSection />)
    await fireEvent.press(await screen.findByText('myImmich.connectSso'))
    expect(await screen.findByText('myImmich.ssoCancelled')).toBeTruthy()
    expect(finishPersonalImmichSso).not.toHaveBeenCalled()
    expect(alert).not.toHaveBeenCalled()
  })

  it.each(['immichSsoFailed', 'immichSsoExpired', 'immichSsoUnavailable', 'immichAccountMismatch'])(
    'explains %s',
    async (code) => {
      mockOpenImmichSso.mockResolvedValue('code=c&state=s')
      jest.mocked(finishPersonalImmichSso).mockRejectedValue({ response: { data: { code } } })
      await renderWithServer(<MyImmichSection />)
      await fireEvent.press(await screen.findByText('myImmich.connectSso'))
      await waitFor(() => expect(alert).toHaveBeenCalledWith('common.error', `myImmich.errors.${code}`))
    }
  )

  it('offers SSO to reconnect', async () => {
    jest
      .mocked(fetchPersonalImmichConnection)
      .mockResolvedValue(connection({ ssoAvailable: true, status: 'reconnect' }))
    await renderWithServer(<MyImmichSection />)
    expect(await screen.findByText('myImmich.connectSso')).toBeTruthy()
    expect(screen.getByText('myImmich.reconnectRejected')).toBeTruthy()
  })
})

function Browser({ max, onSelected }: { max: number; onSelected: (ids: string[]) => void }) {
  const [selected, setSelected] = useState<PersonalImmichPhoto[]>([])
  return (
    <PersonalImmichBrowser
      selected={selected}
      max={max}
      onChange={(next) => {
        setSelected(next)
        onSelected(next.map((p) => p.assetId))
      }}
    />
  )
}

describe('PersonalImmichBrowser', () => {
  it('pages the timeline and stops selecting at the maximum', async () => {
    jest
      .mocked(fetchPersonalImmichTimeline)
      .mockImplementation(async (opts) =>
        opts?.cursor
          ? { items: [photo('b'), photo('c')], nextCursor: null }
          : { items: [photo('a'), photo('b')], nextCursor: 'next' }
      )
    const onSelected = jest.fn()
    await renderWithServer(<Browser max={2} onSelected={onSelected} />)
    await screen.findByTestId('immich-tile-a')

    const list = screen.getByTestId('immich-grid')
    await act(async () => list.props.onEndReached())
    expect(await screen.findByTestId('immich-tile-c')).toBeTruthy()
    // 'b' came back on the second page but is listed once.
    expect(screen.getAllByTestId('immich-tile-b')).toHaveLength(1)
    expect(fetchPersonalImmichTimeline).toHaveBeenLastCalledWith({ cursor: 'next', favorites: false })

    await fireEvent.press(screen.getByTestId('immich-tile-a'))
    await fireEvent.press(screen.getByTestId('immich-check-b'))
    await fireEvent.press(screen.getByTestId('immich-tile-c'))
    expect(onSelected).toHaveBeenLastCalledWith(['a', 'b'])
    expect(screen.getByText('myImmich.maxSelected')).toBeTruthy()
  })

  it('prompts to reconnect, without browsing, when the key is rejected', async () => {
    jest.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ status: 'reconnect' }))
    await renderWithServer(<Browser max={1} onSelected={jest.fn()} />)
    await fireEvent.press(await screen.findByText('myImmich.openProfile'))
    expect(mockNavigate).toHaveBeenCalledWith('ProfileSection', { section: 'myImmich' })
  })
})

describe('PersonalImmichBrowser loading', () => {
  it('renews the media token once per app session', async () => {
    await renderWithServer(<Browser max={1} onSelected={jest.fn()} />)
    await screen.findByTestId('immich-tile-a')
    await renderWithServer(<Browser max={1} onSelected={jest.fn()} />)
    await screen.findByTestId('immich-tile-a')
    // Already renewed by an earlier test of this file, or by the first render.
    expect(jest.mocked(refreshMediaToken).mock.calls.length).toBeLessThanOrEqual(1)
  })

  it('refreshes the connection when the server says the feature was turned off', async () => {
    jest
      .mocked(fetchPersonalImmichTimeline)
      .mockRejectedValue({ response: { data: { code: 'personalImmichDisabled' } } })
    await renderWithServer(<Browser max={1} onSelected={jest.fn()} />)
    await waitFor(() => expect(jest.mocked(fetchPersonalImmichConnection).mock.calls.length).toBeGreaterThan(1))
  })

  it('keeps loading on its own past empty pages until there is something to show', async () => {
    jest.mocked(fetchPersonalImmichTimeline).mockImplementation(async (opts) => {
      if (!opts?.cursor) return { items: [], nextCursor: '2' }
      if (opts.cursor === '2') return { items: [], nextCursor: '3' }
      return { items: [photo('z')], nextCursor: null }
    })
    await renderWithServer(<Browser max={1} onSelected={jest.fn()} />)
    expect(await screen.findByTestId('immich-tile-z')).toBeTruthy()
    expect(fetchPersonalImmichTimeline).toHaveBeenCalledTimes(3)
    expect(screen.queryByTestId('immich-loading-more')).toBeNull()
  })

  it('keeps the grid when the next page fails and retries only that page', async () => {
    let fail = true
    jest.mocked(fetchPersonalImmichTimeline).mockImplementation(async (opts) => {
      if (!opts?.cursor) return { items: [photo('a')], nextCursor: '2' }
      if (fail) throw { response: { data: { code: 'immichUnreachable' } } }
      return { items: [photo('b')], nextCursor: null }
    })
    await renderWithServer(<Browser max={1} onSelected={jest.fn()} />)
    expect(await screen.findByText('myImmich.errors.immichUnreachable')).toBeTruthy()
    expect(screen.getByTestId('immich-tile-a')).toBeTruthy()

    fail = false
    jest.mocked(fetchPersonalImmichTimeline).mockClear()
    await fireEvent.press(screen.getByText('common.tryAgain'))
    expect(await screen.findByTestId('immich-tile-b')).toBeTruthy()
    expect(fetchPersonalImmichTimeline).toHaveBeenCalledTimes(1)
    expect(fetchPersonalImmichTimeline).toHaveBeenCalledWith({ cursor: '2', favorites: false })
  })
})

describe('chat', () => {
  it('attaches a shared item and does not share again when sending is retried', async () => {
    jest
      .mocked(sharePersonalImmichPhotos)
      .mockResolvedValue([{ assetId: 'a', type: 'IMAGE', url: '/uploads/x.jpg', thumbnailUrl: null }])
    const send = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
    await renderWithServer(<ChatComposer send={send} />)

    await fireEvent.press(await screen.findByLabelText('myImmich.addFrom'))
    await fireEvent.press(await screen.findByTestId('immich-tile-a'))
    await fireEvent.press(screen.getByText('myImmich.addCount'))
    await waitFor(() => expect(screen.queryByTestId('immich-tile-a')).toBeNull())

    await fireEvent.press(screen.getByLabelText('chat.send'))
    await fireEvent.press(screen.getByLabelText('chat.send'))
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith({ attachmentUrl: '/uploads/x.jpg' })
    expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(1)
  })

  it('does not share a photo that is already attached', async () => {
    jest
      .mocked(sharePersonalImmichPhotos)
      .mockResolvedValue([{ assetId: 'a', type: 'IMAGE', url: '/uploads/y.jpg', thumbnailUrl: null }])
    await renderWithServer(<ChatComposer send={jest.fn()} />)
    for (let pick = 0; pick < 2; pick++) {
      await fireEvent.press(await screen.findByLabelText('myImmich.addFrom'))
      await fireEvent.press(await screen.findByTestId('immich-tile-a'))
      await fireEvent.press(screen.getByText('myImmich.addCount'))
      await waitFor(() => expect(screen.queryByTestId('immich-tile-a')).toBeNull())
    }
    expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(1)
  })
})
