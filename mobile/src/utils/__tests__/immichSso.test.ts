import { Platform } from 'react-native'
import * as Linking from 'expo-linking'
import * as WebBrowser from 'expo-web-browser'

import { openImmichSso } from '@/utils/immichSso'

jest.mock('expo-linking', () => ({ addEventListener: jest.fn() }))
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }))

const open = jest.mocked(WebBrowser.openAuthSessionAsync)
const remove = jest.fn()
let deepLink: (event: { url: string }) => void
const os = Platform.OS

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(Linking.addEventListener).mockImplementation((_type, listener) => {
    deepLink = listener
    return { remove } as never
  })
})
afterEach(() => {
  Platform.OS = os
})

it('returns the query untouched and stops listening', async () => {
  open.mockResolvedValue({ type: 'success', url: 'famlin://immich-sso?code=a%2Fb&state=s' })
  await expect(openImmichSso('https://idp.example')).resolves.toBe('code=a%2Fb&state=s')
  expect(open).toHaveBeenCalledWith('https://idp.example', 'famlin://immich-sso')
  expect(remove).toHaveBeenCalled()
})

it('is null when the browser is closed', async () => {
  Platform.OS = 'ios'
  open.mockResolvedValue({ type: 'cancel' } as never)
  await expect(openImmichSso('https://idp.example')).resolves.toBeNull()
})

it('takes the deep link Android delivers around a dismissed tab', async () => {
  Platform.OS = 'android'
  open.mockImplementation(async () => {
    setTimeout(() => {
      deepLink({ url: 'famlin://connect?server=x' })
      deepLink({ url: 'famlin://immich-sso?code=c' })
    }, 10)
    return { type: 'dismiss' } as never
  })
  await expect(openImmichSso('https://idp.example')).resolves.toBe('code=c')
})
