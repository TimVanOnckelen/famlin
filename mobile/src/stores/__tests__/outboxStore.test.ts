// An in-memory stand-in for expo-file-system's File/Directory.
const mockDisk = new Map<string, string>()

jest.mock('expo-file-system', () => {
  const join = (parts: any[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/')
  class File {
    uri: string
    constructor(...parts: any[]) {
      this.uri = join(parts)
    }
    get exists() {
      return mockDisk.has(this.uri)
    }
    create() {
      mockDisk.set(this.uri, '')
    }
    write(text: string) {
      mockDisk.set(this.uri, text)
    }
    async text() {
      return mockDisk.get(this.uri) ?? ''
    }
    delete() {
      mockDisk.delete(this.uri)
    }
    async copy(destination: File) {
      mockDisk.set(destination.uri, mockDisk.get(this.uri) ?? 'bytes')
    }
  }
  class Directory {
    uri: string
    constructor(...parts: any[]) {
      this.uri = join(parts)
    }
    get exists() {
      return true
    }
    create() {}
    delete() {
      for (const key of [...mockDisk.keys()]) if (key.startsWith(this.uri)) mockDisk.delete(key)
    }
  }
  return { File, Directory, Paths: { document: 'doc' } }
})

jest.mock('@/api/uploads', () => ({ uploadMedia: jest.fn() }))
jest.mock('@famlin/api-client', () => ({ createPost: jest.fn() }))
jest.mock('@/utils/queryClient', () => ({ queryClient: { invalidateQueries: jest.fn() } }))

import { AxiosError } from 'axios'
import { createPost } from '@famlin/api-client'
import { uploadMedia } from '@/api/uploads'
import { canQueuePostType, isNetworkError, useOutboxStore } from '@/stores/outboxStore'

const account = { serverUrl: 'https://family.example', userId: 'u1' }
const payload = { groupId: 'g1', type: 'UPDATE' as const, content: 'From the mountains', uploadedAssetUrls: [] }

const offline = () => new AxiosError('Network Error', 'ERR_NETWORK')
const refused = () => {
  const err = new AxiosError('Request failed', 'ERR_BAD_REQUEST')
  err.response = { status: 403, data: { error: 'Not a member' } } as any
  return err
}

beforeEach(() => {
  mockDisk.clear()
  jest.clearAllMocks()
  useOutboxStore.setState({ entries: [], loaded: true, sending: false })
})

describe('outbox', () => {
  it('only queues post types made by a single create call', () => {
    expect(canQueuePostType('UPDATE')).toBe(true)
    expect(canQueuePostType('EVENT')).toBe(true)
    expect(canQueuePostType('ALBUM')).toBe(false)
    expect(canQueuePostType('TRIP')).toBe(false)
    expect(canQueuePostType('GIFT_LIST')).toBe(false)
  })

  it('tells a missing connection apart from a server refusal', () => {
    expect(isNetworkError(offline())).toBe(true)
    expect(isNetworkError(refused())).toBe(false)
    expect(isNetworkError(new Error('boom'))).toBe(false)
  })

  it('uploads the kept photos, then creates the post, and forgets it', async () => {
    mockDisk.set('cache/photo.jpg', 'jpeg')
    await useOutboxStore
      .getState()
      .enqueue({ ...account, payload, files: [{ uri: 'cache/photo.jpg', name: 'photo-0.jpg', type: 'image/jpeg' }] })
    const [entry] = useOutboxStore.getState().entries
    // A durable copy, not the picker's cache file.
    expect(entry.files[0].uri).toMatch(/^doc\/outbox\//)
    expect(mockDisk.has(entry.files[0].uri)).toBe(true)

    jest.mocked(uploadMedia).mockResolvedValueOnce(['/uploads/abc.jpg'])
    jest.mocked(createPost).mockResolvedValueOnce({ id: 'p1' } as any)

    expect(await useOutboxStore.getState().drain(account)).toBe(1)
    expect(createPost).toHaveBeenCalledWith({ ...payload, uploadedAssetUrls: ['/uploads/abc.jpg'] })
    expect(useOutboxStore.getState().entries).toHaveLength(0)
    expect(mockDisk.has(entry.files[0].uri)).toBe(false)
  })

  it('stays queued while offline and does not upload a photo twice', async () => {
    mockDisk.set('cache/photo.jpg', 'jpeg')
    await useOutboxStore
      .getState()
      .enqueue({ ...account, payload, files: [{ uri: 'cache/photo.jpg', name: 'photo-0.jpg', type: 'image/jpeg' }] })

    jest.mocked(uploadMedia).mockResolvedValueOnce(['/uploads/abc.jpg'])
    jest.mocked(createPost).mockRejectedValueOnce(offline())
    expect(await useOutboxStore.getState().drain(account)).toBe(0)
    const [entry] = useOutboxStore.getState().entries
    expect(entry.status).toBe('pending')
    expect(entry.files[0].uploadedUrl).toBe('/uploads/abc.jpg')

    jest.mocked(createPost).mockResolvedValueOnce({ id: 'p1' } as any)
    expect(await useOutboxStore.getState().drain(account)).toBe(1)
    expect(uploadMedia).toHaveBeenCalledTimes(1)
  })

  it('keeps a refused post for the author instead of retrying it forever', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    jest.mocked(createPost).mockRejectedValueOnce(refused())

    await useOutboxStore.getState().drain(account)
    const [entry] = useOutboxStore.getState().entries
    expect(entry).toMatchObject({ status: 'failed', error: 'Not a member' })

    await useOutboxStore.getState().drain(account)
    expect(createPost).toHaveBeenCalledTimes(1)

    useOutboxStore.getState().discard(entry.id)
    expect(useOutboxStore.getState().entries).toHaveLength(0)
  })

  it('never sends a post on another account or server', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    expect(await useOutboxStore.getState().drain({ ...account, userId: 'someone-else' })).toBe(0)
    expect(await useOutboxStore.getState().drain({ ...account, serverUrl: 'https://other.example' })).toBe(0)
    expect(createPost).not.toHaveBeenCalled()
  })

  it('survives an app restart', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    useOutboxStore.setState({ entries: [], loaded: false })
    await useOutboxStore.getState().load()
    expect(useOutboxStore.getState().entries).toHaveLength(1)
  })
})
