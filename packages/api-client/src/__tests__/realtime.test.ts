import { afterEach, describe, expect, it, vi } from 'vitest'
import { setApiBaseUrl } from '../client'
import { connectRealtime, parseSseBlocks } from '../realtime'
import { setStorageAdapter, TOKEN_KEY } from '../storage'

describe('parseSseBlocks', () => {
  it('returns complete blocks and keeps the unfinished remainder', () => {
    const { events, rest } = parseSseBlocks(': ping\n\nevent: notification\ndata: {"type":"a"}\n\nevent: notif')
    expect(events).toEqual([{ event: 'notification', data: '{"type":"a"}' }])
    expect(rest).toBe('event: notif')
  })
})

describe('connectRealtime', () => {
  afterEach(() => vi.unstubAllGlobals())

  function useSession() {
    const store = new Map([[TOKEN_KEY, 'session-token']])
    setStorageAdapter({
      getItem: async (key) => store.get(key) ?? null,
      setItem: async (key, value) => void store.set(key, value),
      removeItem: async (key) => void store.delete(key),
    })
    setApiBaseUrl('https://famlin.test')
  }

  it('sends the session token and hands over each signal', async () => {
    useSession()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const encode = (text: string) => controller.enqueue(new TextEncoder().encode(text))
        encode('retry: 5000\n\nevent: ready\ndata: {}\n\nevent: notifi')
        encode('cation\ndata: {"type":"new_comment","postId":"p1"}\n\n')
      },
    })
    const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const signals: unknown[] = []
    const statuses: boolean[] = []
    const stop = connectRealtime({ onSignal: (s) => signals.push(s), onStatus: (c) => statuses.push(c) })
    await vi.waitFor(() => expect(signals).toEqual([{ type: 'new_comment', postId: 'p1' }]))
    stop()
    expect(fetchMock.mock.calls[0][0]).toBe('https://famlin.test/api/events')
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer session-token')
    expect(statuses[0]).toBe(true)
  })

  it('does not retry once the server refuses the session or has no stream', async () => {
    useSession()
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 404 }))
    vi.stubGlobal('fetch', fetchMock)
    const stop = connectRealtime({ onSignal: () => {} })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    stop()
    vi.useRealTimers()
  })
})
