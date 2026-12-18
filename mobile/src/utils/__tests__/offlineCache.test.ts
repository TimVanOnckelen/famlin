import type { PersistedClient } from '@tanstack/react-query-persist-client'

jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: { cache: 'cache' } }))

import { shouldPersistQuery, trimPersistedClient } from '@/utils/offlineCache'

const success = { status: 'success' } as any

describe('shouldPersistQuery', () => {
  it('keeps only what the feed needs to show offline', () => {
    expect(shouldPersistQuery({ queryKey: ['posts', 'all', 'all-circles'], state: success })).toBe(true)
    expect(shouldPersistQuery({ queryKey: ['groups'], state: success })).toBe(true)
    expect(shouldPersistQuery({ queryKey: ['circles', 'g1'], state: success })).toBe(true)
    expect(shouldPersistQuery({ queryKey: ['chat-messages', 'c1'], state: success })).toBe(false)
    expect(shouldPersistQuery({ queryKey: ['server-info', 'x'], state: success })).toBe(false)
  })

  it('never persists a failed or pending query', () => {
    expect(shouldPersistQuery({ queryKey: ['posts'], state: { status: 'error' } as any })).toBe(false)
    expect(shouldPersistQuery({ queryKey: ['posts'], state: { status: 'pending' } as any })).toBe(false)
  })
})

describe('trimPersistedClient', () => {
  it('keeps only the first page of an infinite query', () => {
    const client = {
      timestamp: 1,
      buster: 'b',
      clientState: {
        mutations: [],
        queries: [
          {
            queryKey: ['posts'],
            queryHash: 'posts',
            state: { data: { pages: [{ items: [1] }, { items: [2] }], pageParams: [undefined, 'c1'] } },
          },
          { queryKey: ['groups'], queryHash: 'groups', state: { data: [{ id: 'g1' }] } },
        ],
      },
    } as unknown as PersistedClient

    const trimmed = trimPersistedClient(client)
    expect(trimmed.clientState.queries[0].state.data).toEqual({ pages: [{ items: [1] }], pageParams: [undefined] })
    expect(trimmed.clientState.queries[1].state.data).toEqual([{ id: 'g1' }])
    // The input is left untouched; the live cache keeps every page.
    expect((client.clientState.queries[0].state.data as any).pages).toHaveLength(2)
  })
})
