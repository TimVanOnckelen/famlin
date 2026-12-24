import { AppState } from 'react-native'

jest.mock('@/api/client', () => ({ initApiBaseUrl: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/i18n', () => ({ initI18nLanguage: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/utils/storage', () => ({
  getToken: jest.fn().mockResolvedValue('token'),
  setToken: jest.fn().mockResolvedValue(undefined),
  getServerUrl: jest.fn().mockResolvedValue('https://family.example'),
  setServerUrl: jest.fn().mockResolvedValue(undefined),
  getLanguage: jest.fn().mockResolvedValue('nl'),
  setLanguage: jest.fn().mockResolvedValue(undefined),
}))

import { initI18nLanguage } from '@/i18n'
import { setLanguage, setServerUrl, setToken } from '@/utils/storage'
import { readStoredSession } from '@/utils/storedSession'

let changeState: (state: string) => void
beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener: any) => {
    changeState = (state) => {
      AppState.currentState = state as any
      listener(state)
    }
    return { remove: jest.fn() } as any
  })
})
afterEach(() => {
  AppState.currentState = 'active'
})

it('waits for the app to be opened when the phone is locked', async () => {
  AppState.currentState = 'background'
  jest.mocked(initI18nLanguage).mockRejectedValueOnce(new Error('locked'))
  let token: string | null | undefined
  const reading = readStoredSession(async () => 'token').then((value) => (token = value))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(token).toBeUndefined()
  changeState('active')
  await reading
  expect(token).toBe('token')
})

it('keeps the session when only the language is unreadable in an open app', async () => {
  AppState.currentState = 'active'
  jest.spyOn(console, 'warn').mockImplementationOnce(() => {})
  jest.mocked(initI18nLanguage).mockRejectedValueOnce(new Error('corrupt'))
  expect(await readStoredSession(async () => 'token')).toBe('token')
})

it('makes items from an older version readable in the background', async () => {
  await readStoredSession(async () => 'token')
  expect(setToken).toHaveBeenCalledWith('token')
  expect(setServerUrl).toHaveBeenCalledWith('https://family.example')
  expect(setLanguage).toHaveBeenCalledWith('nl')
})
