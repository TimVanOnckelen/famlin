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

jest.mock('@/api/uploads', () => ({ uploadMedia: jest.fn(), systemFinishesUploads: jest.fn() }))
jest.mock('@/api/backgroundUpload', () => ({ cancelBackgroundUploads: jest.fn() }))
jest.mock('@famlin/api-client', () => ({ createPost: jest.fn(), getCurrentServerUrl: jest.fn() }))
jest.mock('@/utils/storage', () => ({ getToken: jest.fn() }))
jest.mock('@/utils/queryClient', () => ({ queryClient: { invalidateQueries: jest.fn() } }))

import { AxiosError } from 'axios'
import { createPost, getCurrentServerUrl } from '@famlin/api-client'
import { cancelBackgroundUploads } from '@/api/backgroundUpload'
import { systemFinishesUploads, uploadMedia } from '@/api/uploads'
import { getToken } from '@/utils/storage'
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
  jest.mocked(getToken).mockReset().mockResolvedValue('token')
  jest.mocked(uploadMedia).mockReset()
  jest.mocked(createPost).mockReset()
  jest.mocked(systemFinishesUploads).mockReturnValue(true)
  jest.mocked(getCurrentServerUrl).mockReturnValue(account.serverUrl)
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
    expect(createPost).toHaveBeenCalledWith({
      ...payload,
      idempotencyKey: `outbox-${entry.id}`,
      uploadedAssetUrls: ['/uploads/abc.jpg'],
    })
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

  it('sends one idempotency key on every attempt, so a retry is not a second post', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    jest.mocked(createPost).mockRejectedValueOnce(offline())
    await useOutboxStore.getState().drain(account)
    jest.mocked(createPost).mockResolvedValueOnce({ id: 'p1' } as any)
    await useOutboxStore.getState().drain(account)

    const keys = jest.mocked(createPost).mock.calls.map(([body]) => body.idempotencyKey)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toMatch(/^outbox-[A-Za-z0-9_-]+$/)
    expect(keys[1]).toBe(keys[0])
  })

  it('waits for a handed-over upload instead of uploading the file again', async () => {
    mockDisk.set('cache/photo.jpg', 'jpeg')
    let finish!: (url: string) => void
    const upload = new Promise<string>((resolve) => (finish = resolve))
    await useOutboxStore.getState().enqueue({
      ...account,
      payload: { ...payload, uploadedAssetUrls: ['/uploads/done.jpg'] },
      files: [{ uri: 'cache/photo.jpg', name: 'photo-1.jpg', type: 'image/jpeg', upload }],
    })
    jest.mocked(createPost).mockResolvedValueOnce({ id: 'p1' } as any)

    const draining = useOutboxStore.getState().drain(account)
    // Nothing is created while a photo is still on its way.
    await Promise.resolve()
    expect(createPost).not.toHaveBeenCalled()

    finish('/uploads/late.jpg')
    expect(await draining).toBe(1)
    expect(uploadMedia).not.toHaveBeenCalled()
    expect(jest.mocked(createPost).mock.calls[0][0].uploadedAssetUrls).toEqual([
      '/uploads/done.jpg',
      '/uploads/late.jpg',
    ])
  })

  it('uploads its own copy when a handed-over upload fails', async () => {
    mockDisk.set('cache/photo.jpg', 'jpeg')
    await useOutboxStore.getState().enqueue({
      ...account,
      payload,
      files: [{ uri: 'cache/photo.jpg', name: 'photo-0.jpg', type: 'image/jpeg', upload: Promise.reject(offline()) }],
    })
    jest.mocked(uploadMedia).mockResolvedValueOnce(['/uploads/retry.jpg'])
    jest.mocked(createPost).mockResolvedValueOnce({ id: 'p1' } as any)

    expect(await useOutboxStore.getState().drain(account)).toBe(1)
    expect(uploadMedia).toHaveBeenCalledTimes(1)
    expect(jest.mocked(createPost).mock.calls[0][0].uploadedAssetUrls).toEqual(['/uploads/retry.jpg'])
  })

  it('marks a refused photo, and can share the post without it', async () => {
    mockDisk.set('cache/a.jpg', 'a')
    mockDisk.set('cache/b.mov', 'b')
    await useOutboxStore.getState().enqueue({
      ...account,
      payload,
      files: [
        { uri: 'cache/a.jpg', name: 'a.jpg', type: 'image/jpeg' },
        { uri: 'cache/b.mov', name: 'b.mov', type: 'video/quicktime' },
      ],
    })
    jest.mocked(uploadMedia).mockResolvedValueOnce(['/uploads/a.jpg']).mockRejectedValueOnce(refused())

    await useOutboxStore.getState().drain(account)
    let [entry] = useOutboxStore.getState().entries
    expect(entry.status).toBe('failed')
    expect(entry.files.map((file) => !!file.failed)).toEqual([false, true])

    useOutboxStore.getState().retryWithoutFailedFiles(entry.id)
    ;[entry] = useOutboxStore.getState().entries
    expect(entry.status).toBe('pending')
    expect(entry.files).toHaveLength(1)

    jest.mocked(createPost).mockResolvedValueOnce({ id: 'p1' } as any)
    expect(await useOutboxStore.getState().drain(account)).toBe(1)
    expect(jest.mocked(createPost).mock.calls[0][0].uploadedAssetUrls).toEqual(['/uploads/a.jpg'])
  })

  it('never creates a post cancelled while its photos were uploading', async () => {
    mockDisk.set('cache/photo.jpg', 'jpeg')
    let finish!: (url: string) => void
    const upload = new Promise<string>((resolve) => (finish = resolve))
    await useOutboxStore.getState().enqueue({
      ...account,
      payload,
      files: [{ uri: 'cache/photo.jpg', name: 'photo-0.jpg', type: 'image/jpeg', upload }],
    })
    const draining = useOutboxStore.getState().drain(account)
    useOutboxStore.getState().discard(useOutboxStore.getState().entries[0].id)
    finish('/uploads/late.jpg')

    expect(await draining).toBe(0)
    expect(createPost).not.toHaveBeenCalled()
    expect(useOutboxStore.getState().entries).toHaveLength(0)
  })

  it('also sends a post queued while it is busy with another', async () => {
    let finish!: (url: string) => void
    const upload = new Promise<string>((resolve) => (finish = resolve))
    mockDisk.set('cache/photo.jpg', 'jpeg')
    await useOutboxStore.getState().enqueue({
      ...account,
      payload,
      files: [{ uri: 'cache/photo.jpg', name: 'photo-0.jpg', type: 'image/jpeg', upload }],
    })
    jest.mocked(createPost).mockResolvedValue({ id: 'p' } as any)
    const draining = useOutboxStore.getState().drain(account)
    await useOutboxStore.getState().enqueue({ ...account, payload: { ...payload, content: 'second' }, files: [] })
    // The second drain finds one already running and leaves it to that one.
    expect(await useOutboxStore.getState().drain(account)).toBe(0)
    finish('/uploads/x.jpg')

    expect(await draining).toBe(2)
    expect(useOutboxStore.getState().entries).toHaveLength(0)
  })

  it('keeps a post waiting when the session cannot be read (locked phone)', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    jest.mocked(getToken).mockRejectedValueOnce(new Error('User interaction is not allowed'))

    expect(await useOutboxStore.getState().drain(account)).toBe(0)
    expect(createPost).not.toHaveBeenCalled()
    expect(useOutboxStore.getState().entries[0].status).toBe('pending')
    expect(useOutboxStore.getState().sending).toBe(false)
  })

  it('starts every upload at once, so they are all under way when the author leaves', async () => {
    mockDisk.set('cache/a.jpg', 'a')
    mockDisk.set('cache/b.jpg', 'b')
    await useOutboxStore.getState().enqueue({
      ...account,
      payload,
      files: [
        { uri: 'cache/a.jpg', name: 'a.jpg', type: 'image/jpeg' },
        { uri: 'cache/b.jpg', name: 'b.jpg', type: 'image/jpeg' },
      ],
    })
    const finish: ((urls: string[]) => void)[] = []
    jest.mocked(uploadMedia).mockImplementation(() => new Promise((resolve) => finish.push(resolve)))
    jest.mocked(createPost).mockResolvedValueOnce({ id: 'p1' } as any)

    const draining = useOutboxStore.getState().drain(account)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(finish).toHaveLength(2)
    expect(jest.mocked(uploadMedia).mock.calls[0][2]).toEqual({ background: true })

    // Finishing out of order keeps the author's order.
    finish[1](['/uploads/b.jpg'])
    finish[0](['/uploads/a.jpg'])
    expect(await draining).toBe(1)
    expect(jest.mocked(createPost).mock.calls[0][0].uploadedAssetUrls).toEqual(['/uploads/a.jpg', '/uploads/b.jpg'])
  })

  const enqueueTwoPhotos = async () => {
    mockDisk.set('cache/a.jpg', 'a')
    mockDisk.set('cache/b.jpg', 'b')
    await useOutboxStore.getState().enqueue({
      ...account,
      payload,
      files: ['a', 'b'].map((n) => ({ uri: `cache/${n}.jpg`, name: `${n}.jpg`, type: 'image/jpeg' })),
    })
  }

  it('uploads one by one where the system does not take over, keeping what is done', async () => {
    jest.mocked(systemFinishesUploads).mockReturnValue(false)
    await enqueueTwoPhotos()
    let finish!: (urls: string[]) => void
    jest
      .mocked(uploadMedia)
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockRejectedValueOnce(offline())
    const draining = useOutboxStore.getState().drain(account)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(uploadMedia).toHaveBeenCalledTimes(1)
    finish(['/uploads/a.jpg'])
    expect(await draining).toBe(0)
    expect(useOutboxStore.getState().entries[0].files.map((file) => file.uploadedUrl)).toEqual([
      '/uploads/a.jpg',
      undefined,
    ])
  })

  it('sends nothing while the app points at another server (an open invite)', async () => {
    await enqueueTwoPhotos()
    jest.mocked(getCurrentServerUrl).mockReturnValue('https://evil.example')
    expect(await useOutboxStore.getState().drain(account)).toBe(0)
    expect(uploadMedia).not.toHaveBeenCalled()

    // Switched during the uploads: the post itself stays home too.
    jest.mocked(getCurrentServerUrl).mockReturnValue(account.serverUrl)
    jest.mocked(uploadMedia).mockImplementation(async () => {
      jest.mocked(getCurrentServerUrl).mockReturnValue('https://evil.example')
      return ['/uploads/x.jpg']
    })
    expect(await useOutboxStore.getState().drain(account)).toBe(0)
    expect(createPost).not.toHaveBeenCalled()
    expect(useOutboxStore.getState().entries[0].status).toBe('pending')
  })

  it.each([
    ['someone else signed in', 'other-token'],
    ['the session became unreadable', null],
  ])('keeps the post when %s during its uploads', async (_reason, token) => {
    await enqueueTwoPhotos()
    jest.mocked(uploadMedia).mockImplementation(async () => {
      jest.mocked(getToken).mockResolvedValue(token)
      return ['/uploads/x.jpg']
    })
    expect(await useOutboxStore.getState().drain(account)).toBe(0)
    expect(createPost).not.toHaveBeenCalled()
    expect(useOutboxStore.getState().entries[0].status).toBe('pending')
  })

  it('keeps a post waiting when the session has ended', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    const expired = new AxiosError('Request failed', 'ERR_BAD_REQUEST')
    expired.response = { status: 401, data: {} } as any
    jest.mocked(createPost).mockRejectedValueOnce(expired)
    await useOutboxStore.getState().drain(account)
    expect(useOutboxStore.getState().entries[0].status).toBe('pending')
  })

  it('tries again at once when asked to send while a request was failing', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    let fail!: (err: Error) => void
    jest
      .mocked(createPost)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
      .mockResolvedValueOnce({ id: 'p1' } as any)
    const draining = useOutboxStore.getState().drain(account)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await useOutboxStore.getState().drain(account)
    fail(offline())
    expect(await draining).toBe(1)
  })

  it('stops running uploads on sign-out', () => {
    useOutboxStore.getState().clear()
    expect(cancelBackgroundUploads).toHaveBeenCalled()
  })

  it('survives an app restart', async () => {
    await useOutboxStore.getState().enqueue({ ...account, payload, files: [] })
    useOutboxStore.setState({ entries: [], loaded: false })
    await useOutboxStore.getState().load()
    expect(useOutboxStore.getState().entries).toHaveLength(1)
  })
})
