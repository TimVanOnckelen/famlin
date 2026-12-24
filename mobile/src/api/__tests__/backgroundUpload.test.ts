const mockTasks: any[] = []
const mockMissing = new Set<string>()
const mockCache: any[] = []
const mockBodies: any[] = []
const mockDeleted: string[] = []

jest.mock('expo-file-system', () => {
  const join = (parts: any[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/')
  class File {
    uri: string
    constructor(...parts: any[]) {
      this.uri = join(parts)
    }
    get exists() {
      return !mockMissing.has(this.uri)
    }
    modificationTime = 0
    async copy() {}
    delete() {
      mockDeleted.push(this.uri)
    }
  }
  class Directory {
    uri: string
    exists = true
    constructor(...parts: any[]) {
      this.uri = join(parts)
    }
    get name() {
      return this.uri.split('/').pop()
    }
    list() {
      return this.uri === 'cache/uploads' ? mockBodies : mockCache
    }
    create() {}
    delete() {
      mockDeleted.push(this.uri)
    }
  }
  class UploadTask {
    resolve!: (result: any) => void
    reject!: (err: Error) => void
    cancel = jest.fn(() => this.reject(new Error('cancelled')))
    file: File
    url: string
    options: any
    constructor(...args: [File, string, any]) {
      ;[this.file, this.url, this.options] = args
      mockTasks.push(this)
    }
    uploadAsync() {
      return new Promise((resolve, reject) => {
        this.resolve = resolve
        this.reject = reject
      })
    }
  }
  return { File, Directory, UploadTask, UploadType: { MULTIPART: 1 }, Paths: { cache: new Directory('cache') } }
})

jest.mock('@famlin/api-client', () => ({ fetchServerInfo: jest.fn() }))

import axios, { AxiosError } from 'axios'
import { fetchServerInfo } from '@famlin/api-client'
import { Directory, File } from 'expo-file-system'
import {
  backgroundUploadAdapter,
  cancelBackgroundUploads,
  cleanUpOldUploads,
  UploadResentError,
} from '@/api/backgroundUpload'
import { isNetworkError } from '@/stores/outboxStore'

jest.mock('@/api/uploads', () => ({ uploadMedia: jest.fn(), systemFinishesUploads: jest.fn() }))

const file = { uri: 'file:///a.jpg', name: 'Été "1".jpg', type: 'image/jpeg' }
const client = axios.create({ baseURL: 'https://family.example/api', headers: { 'Content-Type': 'application/json' } })
const post = (onProgress?: (fraction: number) => void) =>
  client.post('/uploads', undefined, {
    adapter: backgroundUploadAdapter(file, onProgress),
    headers: { Authorization: 'Bearer t' },
  })

async function started() {
  for (let i = 0; i < 20 && mockTasks.length === 0; i++) await Promise.resolve()
  return mockTasks[0]
}

beforeEach(() => {
  jest.useFakeTimers()
  mockTasks.length = 0
  mockCache.length = 0
  mockBodies.length = 0
  mockDeleted.length = 0
  mockMissing.clear()
  jest
    .mocked(fetchServerInfo)
    .mockReset()
    .mockResolvedValue({} as any)
})
afterEach(() => jest.useRealTimers())

it('hands the file to the background session and parses the answer', async () => {
  const onProgress = jest.fn()
  const response = post(onProgress)
  const task = await started()
  expect(task.url).toBe('https://family.example/api/uploads')
  expect(task.options).toMatchObject({ sessionType: 'background', mimeType: 'image/jpeg' })
  expect(task.options.headers.Authorization).toBe('Bearer t')
  // The native side adds its own multipart boundary.
  expect(Object.keys(task.options.headers).map((key) => key.toLowerCase())).not.toContain('content-type')
  expect(task.file.uri).toMatch(/\/_t_ _1_\.jpg$/)

  task.options.onProgress({ bytesSent: 5, totalBytes: 10 })
  expect(onProgress).toHaveBeenCalledWith(0.5)
  task.resolve({ status: 200, body: '{"urls":["/uploads/x.jpg"]}', headers: {} })
  expect((await response).data).toEqual({ urls: ['/uploads/x.jpg'] })
})

it('reports a refusal like any other request', async () => {
  const response = post().catch((err) => err)
  ;(await started()).resolve({ status: 413, body: '{"error":"Too large"}', headers: {} })
  const err = await response
  expect(err.response.status).toBe(413)
  expect(err.response.data.error).toBe('Too large')
  expect(isNetworkError(err)).toBe(false)
})

it('fails straight away without a connection instead of waiting in the session', async () => {
  jest.mocked(fetchServerInfo).mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'))
  const err = await post().catch((e) => e)
  expect(isNetworkError(err)).toBe(true)
  expect(mockTasks).toHaveLength(0)
})

it('gives up as offline when nothing is sent for a minute', async () => {
  const response = post().catch((err) => err)
  const task = await started()
  jest.advanceTimersByTime(55_000)
  task.options.onProgress({ bytesSent: 1, totalBytes: 10 })
  jest.advanceTimersByTime(55_000)
  expect(task.cancel).not.toHaveBeenCalled()
  jest.advanceTimersByTime(5_000)
  expect(task.cancel).toHaveBeenCalled()
  expect(isNetworkError(await response)).toBe(true)
})

it('waits for the server to process a file that was sent completely', async () => {
  const response = post()
  const task = await started()
  task.options.onProgress({ bytesSent: 10, totalBytes: 10 })
  jest.advanceTimersByTime(300_000)
  expect(task.cancel).not.toHaveBeenCalled()
  task.resolve({ status: 200, body: '{"urls":[]}', headers: {} })
  await response
})

it('does not mistake a missing file for a missing connection', async () => {
  mockMissing.add(file.uri)
  expect(isNetworkError(await post().catch((err) => err))).toBe(false)
})

it('does not give up on a file that waits for its turn behind another', async () => {
  const first = post()
  const task = await started()
  const second = post()
  for (let i = 0; i < 20; i++) await Promise.resolve()
  const queued = mockTasks[1]
  for (let sent = 1; sent <= 5; sent++) {
    task.options.onProgress({ bytesSent: sent, totalBytes: 10 })
    jest.advanceTimersByTime(50_000)
  }
  expect(queued.cancel).not.toHaveBeenCalled()
  task.resolve({ status: 200, body: '{"urls":[]}', headers: {} })
  await first
  queued.resolve({ status: 200, body: '{"urls":[]}', headers: {} })
  await second
})

it('stops when iOS starts sending a finished file again', async () => {
  const response = post().catch((err) => err)
  const task = await started()
  task.options.onProgress({ bytesSent: 10, totalBytes: 10 })
  task.options.onProgress({ bytesSent: 1, totalBytes: 10 })
  expect(task.cancel).toHaveBeenCalledTimes(1)
  expect(await response).toBeInstanceOf(UploadResentError)
})

it('cancels running uploads and removes their copies on sign-out', async () => {
  const response = post().catch((err) => err)
  const task = await started()
  const recent = new File('cache/uploads/body')
  ;(recent as any).modificationTime = Date.now()
  mockBodies.push(recent)
  cancelBackgroundUploads()
  expect(task.cancel).toHaveBeenCalled()
  expect(isNetworkError(await response)).toBe(true)
  expect(mockDeleted).toContain('cache/uploads/body')
})

it('never starts an upload that was still being prepared at sign-out', async () => {
  const response = post().catch((err) => err)
  await Promise.resolve()
  cancelBackgroundUploads()
  expect(isNetworkError(await response)).toBe(true)
  expect(mockTasks).toHaveLength(0)
})

it('cleans up after a killed app at launch, but not what iOS may still send', () => {
  const recent = new File('cache/uploads/recent')
  ;(recent as any).modificationTime = Date.now()
  mockBodies.push(recent, new File('cache/uploads/old'))
  mockCache.push(new Directory('cache/upload-staging-1'), new Directory('cache/images'))
  cleanUpOldUploads()
  expect(mockDeleted).toEqual(['cache/upload-staging-1', 'cache/uploads/old'])
})
