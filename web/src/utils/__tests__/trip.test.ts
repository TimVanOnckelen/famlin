import { describe, expect, it } from 'vitest'
import {
  computeTripDayNumber,
  currentTripDayNumber,
  splitTripComments,
  sortCheckins,
  formatTripDateRange,
  TripCheckinEntry,
} from '@/utils/trip'
import { makeComment } from '@/test/fixtures'

describe('computeTripDayNumber', () => {
  // Timestamps are built from local date parts so these hold in any time zone.
  const local = (d: number, h: number, m = 0) => new Date(2026, 6, d, h, m).toISOString()

  it('returns day 1 for the start date itself', () => {
    expect(computeTripDayNumber('2026-07-03', local(3, 9))).toBe(1)
  })

  it('keeps a late-evening check-in on the same day (issue #629)', () => {
    // 17:00 and 21:00 on the start date are both day 1, whatever the UTC
    // date of 21:00 is for a traveler west of UTC.
    expect(computeTripDayNumber('2026-07-03', local(3, 17))).toBe(1)
    expect(computeTripDayNumber('2026-07-03', local(3, 21))).toBe(1)
    expect(computeTripDayNumber('2026-07-03', local(3, 23, 59))).toBe(1)
  })

  it('counts whole local calendar days, not 24h periods', () => {
    expect(computeTripDayNumber('2026-07-03', local(4, 0, 5))).toBe(2)
  })

  it('handles a check-in several days after the start', () => {
    expect(computeTripDayNumber('2026-07-03', local(14, 14, 20))).toBe(12)
  })

  it('clamps to day 1 for a check-in before startDate', () => {
    expect(computeTripDayNumber('2026-07-03', local(2, 22, 30))).toBe(1)
  })
})

describe('currentTripDayNumber', () => {
  it('recomputes the running day against the local date', () => {
    const now = new Date(2026, 6, 3, 21, 0)
    expect(currentTripDayNumber({ startDate: '2026-07-03', dayNumber: 2 }, now)).toBe(1)
    expect(currentTripDayNumber({ startDate: '2026-07-01', dayNumber: 3 }, now)).toBe(3)
  })

  it('stays null when the server reports the trip as not running', () => {
    expect(currentTripDayNumber({ startDate: '2026-07-03', dayNumber: null }, new Date(2026, 6, 5))).toBeNull()
  })
})

describe('splitTripComments', () => {
  const startDate = '2026-07-03'

  it('buckets top-level check-ins into the timeline with a derived day number', () => {
    const checkin = makeComment({
      id: 'ci-1',
      createdAt: new Date(2026, 6, 6, 14, 20).toISOString(),
      metadata: { kind: 'trip_checkin', place: 'Bologna', photoUrls: [], checkinId: 'ci-1' },
    })
    const { checkins, tripComments } = splitTripComments([checkin], startDate)

    expect(checkins).toHaveLength(1)
    expect(checkins[0].dayNumber).toBe(4)
    expect(checkins[0].comment.id).toBe('ci-1')
    expect(tripComments).toHaveLength(0)
  })

  it('buckets top-level non-check-in comments into the trip-level comments section', () => {
    const comment = makeComment({ id: 'com-1', content: 'Have a great trip!' })
    const { checkins, tripComments } = splitTripComments([comment], startDate)

    expect(checkins).toHaveLength(0)
    expect(tripComments).toEqual([comment])
  })

  it('attaches a reply to a check-in as part of that check-in entry, not the trip-level section', () => {
    const checkin = makeComment({
      id: 'ci-1',
      createdAt: new Date(2026, 6, 6, 14, 20).toISOString(),
      metadata: { kind: 'trip_checkin', place: 'Bologna', photoUrls: [], checkinId: 'ci-1' },
    })
    const reply = makeComment({ id: 'reply-1', parentId: 'ci-1', content: 'Looks amazing!' })
    const { checkins, tripComments } = splitTripComments([checkin, reply], startDate)

    expect(checkins).toHaveLength(1)
    expect(checkins[0].replies).toEqual([reply])
    expect(tripComments).toHaveLength(0)
  })

  it('lists replies to replies in the top-level thread', () => {
    const checkin = makeComment({
      id: 'ci-1',
      metadata: { kind: 'trip_checkin', checkinId: 'ci-1', place: 'Bologna', photoUrls: [] },
    })
    const reply = makeComment({ id: 'reply-1', parentId: 'ci-1' })
    const nested = makeComment({ id: 'reply-2', parentId: 'reply-1' })
    const deeper = makeComment({ id: 'reply-3', parentId: 'reply-2' })
    const { checkins, tripComments, repliesByParent } = splitTripComments([checkin, reply, nested, deeper], startDate)

    expect(checkins[0].replies.map((c) => c.id)).toEqual(['reply-1', 'reply-2', 'reply-3'])
    expect([...repliesByParent.keys()]).toEqual(['ci-1'])
    expect(tripComments).toHaveLength(0)
  })

  it('attaches a reply to a trip-level comment without promoting it to a top-level check-in', () => {
    const comment = makeComment({ id: 'com-1', content: 'Have a great trip!' })
    const reply = makeComment({ id: 'reply-1', parentId: 'com-1', content: 'Thanks!' })
    const { checkins, tripComments, repliesByParent } = splitTripComments([comment, reply], startDate)

    expect(checkins).toHaveLength(0)
    expect(tripComments).toEqual([comment])
    expect(repliesByParent.get('com-1')).toEqual([reply])
  })
})

describe('sortCheckins', () => {
  function entry(id: string, createdAt: string): TripCheckinEntry {
    return { comment: makeComment({ id, createdAt }), dayNumber: 1, replies: [] }
  }

  it('sorts oldest first when newestFirst is false', () => {
    const entries = [entry('b', '2026-07-05T00:00:00Z'), entry('a', '2026-07-03T00:00:00Z')]
    expect(sortCheckins(entries, false).map((e) => e.comment.id)).toEqual(['a', 'b'])
  })

  it('sorts newest first when newestFirst is true', () => {
    const entries = [entry('a', '2026-07-03T00:00:00Z'), entry('b', '2026-07-05T00:00:00Z')]
    expect(sortCheckins(entries, true).map((e) => e.comment.id)).toEqual(['b', 'a'])
  })
})

describe('formatTripDateRange', () => {
  // Minimal stub — real translations are exercised by the component tests.
  const t = (key: string, opts?: Record<string, unknown>) => `${key}:${JSON.stringify(opts)}`

  it('uses the same-month key when start and end share a month', () => {
    const result = formatTripDateRange(t as never, 'en', '2026-07-03', '2026-07-14')
    expect(result).toContain('feed.trip.dateRangeSameMonth')
    expect(result).toContain('"startDay":3')
    expect(result).toContain('"endDay":14')
  })

  it('uses the different-month key when start and end fall in different months', () => {
    const result = formatTripDateRange(t as never, 'en', '2026-07-28', '2026-08-02')
    expect(result).toContain('feed.trip.dateRangeDifferentMonth')
  })
})
