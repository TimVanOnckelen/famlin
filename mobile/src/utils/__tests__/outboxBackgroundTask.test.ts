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
  initApiBaseUrl: jest.fn().mockResolvedValue(undefined),
  setLanguageResolver: jest.fn(),
  setStorageAdapter: jest.fn(),
}))
jest.mock('@/i18n', () => ({ default: { language: 'en' }, initI18nLanguage: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/utils/storage', () => ({
  getToken: jest.fn(),
  getServerUrl: jest.fn(),
  getCachedUser: jest.fn(),
  mobileStorageAdapter: {},
}))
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

import { getCachedUser, getServerUrl, getToken } from '@/utils/storage'
import { useOutboxStore } from '@/stores/outboxStore'
import { OUTBOX_TASK, syncOutboxTask } from '@/utils/outboxBackgroundTask'

const [name, runTask] = jest.mocked(TaskManager.defineTask).mock.calls[0] as unknown as [string, () => Promise<number>]
const account = { serverUrl: 'https://family.example', userId: 'u1' }
const originalOS = Platform.OS

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  Platform.OS = 'android'
  jest.mocked(getToken).mockResolvedValue('token')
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
