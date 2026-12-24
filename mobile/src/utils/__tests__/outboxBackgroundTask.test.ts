import { Platform } from 'react-native'
import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'

jest.mock('expo-background-task', () => ({
  registerTaskAsync: jest.fn().mockResolvedValue(undefined),
  unregisterTaskAsync: jest.fn().mockResolvedValue(undefined),
  BackgroundTaskResult: { Success: 1, Failed: 2 },
}))
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }))
jest.mock('@/api/client', () => ({
  getCurrentServerUrl: jest.fn(),
  initApiBaseUrl: jest.fn().mockResolvedValue(undefined),
  setLanguageResolver: jest.fn(),
  setStorageAdapter: jest.fn(),
}))
jest.mock('@/i18n', () => ({ default: { language: 'en' }, initI18nLanguage: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/utils/storage', () => ({
  deleteCachedUser: jest.fn().mockResolvedValue(undefined),
  getToken: jest.fn(),
  getServerUrl: jest.fn(),
  getCachedUser: jest.fn(),
  mobileStorageAdapter: {},
}))
jest.mock('@/utils/offlineCache', () => ({ stopOfflineCache: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/stores/outboxStore', () => {
  const { create } = jest.requireActual('zustand')
  return {
    useOutboxStore: create(() => ({
      sending: false,
      load: jest.fn().mockResolvedValue(undefined),
      drain: jest.fn().mockResolvedValue(1),
      hasPending: jest.fn().mockReturnValue(false),
    })),
  }
})

import { getCurrentServerUrl, initApiBaseUrl } from '@/api/client'
import { stopOfflineCache } from '@/utils/offlineCache'
import { deleteCachedUser, getCachedUser, getServerUrl, getToken } from '@/utils/storage'
import { useOutboxStore } from '@/stores/outboxStore'
import { OUTBOX_TASK, syncOutboxTask } from '@/utils/outboxBackgroundTask'

const [name, runTask] = jest.mocked(TaskManager.defineTask).mock.calls[0] as unknown as [string, () => Promise<number>]
const account = { serverUrl: 'https://family.example', userId: 'u1' }
const originalOS = Platform.OS

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  Platform.OS = 'android'
  jest.mocked(getToken).mockReset().mockResolvedValue('token')
  jest.mocked(getCurrentServerUrl).mockReturnValue(null)
  jest.mocked(getServerUrl).mockResolvedValue(account.serverUrl)
  jest.mocked(getCachedUser).mockResolvedValue({ serverUrl: account.serverUrl, user: { id: 'u1' } })
  jest.mocked(useOutboxStore.getState().hasPending).mockReturnValue(false)
  useOutboxStore.setState({ sending: false })
})
afterEach(async () => {
  await jest.runAllTimersAsync()
  jest.useRealTimers()
  Platform.OS = originalOS
})

it('is registered only while posts are waiting', async () => {
  expect(name).toBe(OUTBOX_TASK)
  await syncOutboxTask(true)
  expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledWith(OUTBOX_TASK, { minimumInterval: 15 })
  await syncOutboxTask(false)
  expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalledWith(OUTBOX_TASK)
})

it('sends the waiting posts of the signed-in account, then removes itself', async () => {
  expect(await runTask()).toBe(1)
  expect(useOutboxStore.getState().drain).toHaveBeenCalledWith(account)
  expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalled()
})

it('stays registered while posts are left', async () => {
  jest.mocked(useOutboxStore.getState().hasPending).mockReturnValue(true)
  await runTask()
  expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled()
})

it('sends nothing when signed out, and stays registered when the keychain is locked', async () => {
  jest.mocked(getToken).mockRejectedValueOnce(new Error('locked'))
  jest.spyOn(console, 'warn').mockImplementationOnce(() => {})
  expect(await runTask()).toBe(2)
  expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled()

  jest.mocked(getToken).mockResolvedValueOnce(null)
  await runTask()
  expect(useOutboxStore.getState().drain).not.toHaveBeenCalled()
  expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalled()
})

it('waits for a send the suspended app was already doing', async () => {
  useOutboxStore.setState({ sending: true })
  let finished = false
  const run = runTask().then(() => (finished = true))
  await jest.advanceTimersByTimeAsync(10)
  expect(finished).toBe(false)
  useOutboxStore.setState({ sending: false })
  await run
  expect(useOutboxStore.getState().drain).toHaveBeenCalledTimes(1)
})

it('on iOS never removes itself before the run has been reported', async () => {
  Platform.OS = 'ios'
  await runTask()
  await syncOutboxTask(false)
  expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled()
  await jest.advanceTimersByTimeAsync(1_000)
  expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalledTimes(1)
})

it('keeps the task when a post is queued as a run ends', async () => {
  Platform.OS = 'ios'
  await runTask()
  await syncOutboxTask(true)
  await jest.advanceTimersByTimeAsync(1_000)
  expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled()
})

it('never repoints an app that is already connected to a server', async () => {
  await runTask()
  expect(initApiBaseUrl).toHaveBeenCalledTimes(1)
  jest.mocked(getCurrentServerUrl).mockReturnValue('https://invite.example')
  await runTask()
  expect(initApiBaseUrl).toHaveBeenCalledTimes(1)
})

it('removes the cached feed and profile when the server ended the session', async () => {
  await runTask()
  expect(stopOfflineCache).not.toHaveBeenCalled()
  jest.mocked(getToken).mockResolvedValueOnce('token').mockResolvedValueOnce(null)
  await runTask()
  expect(stopOfflineCache).toHaveBeenCalled()
  expect(deleteCachedUser).toHaveBeenCalled()
})

it('removes itself when the last post went out while the app was watching', async () => {
  jest.mocked(useOutboxStore.getState().drain).mockImplementationOnce(async () => {
    await syncOutboxTask(true)
    await syncOutboxTask(false)
    return 1
  })
  await runTask()
  expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalled()
})

it('a late cleanup never touches a newer run', async () => {
  Platform.OS = 'ios'
  await runTask()
  let finish!: (posted: number) => void
  jest.mocked(useOutboxStore.getState().drain).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
  const second = runTask()
  await jest.advanceTimersByTimeAsync(1_000)
  expect(BackgroundTask.unregisterTaskAsync).not.toHaveBeenCalled()
  finish(1)
  await second
})
