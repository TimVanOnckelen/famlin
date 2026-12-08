import React from 'react'
import { StyleSheet } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'

import { StyledPostActions } from '@/components/StyledPostActions'
import { applyThemeTokens } from '@/themes'
import { applyFixtureTheme } from '@/themes/fixtureThemes'
import { colors } from '@/constants/colors'

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: { count?: number }) => (o?.count !== undefined ? `${key}:${o.count}` : key),
  }),
}))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/Avatar', () => ({ Avatar: () => null }))

/* eslint-disable @typescript-eslint/no-explicit-any */

// The nearest ancestor (or the node itself) that carries a bevel edge.
function edgeOf(node: any) {
  let n = node
  while (n) {
    const s = StyleSheet.flatten(n.props?.style)
    if (s?.borderTopColor) return s
    n = n.parent
  }
  return {} as Record<string, unknown>
}

const post = (over: object = {}) =>
  ({
    id: 'p',
    likeCount: 7,
    commentCount: 4,
    myReaction: null,
    favoritedByMe: false,
    recentReactors: [],
    ...over,
  }) as never

const handlers = () => ({
  onLike: jest.fn(),
  onLikeLong: jest.fn(),
  onComments: jest.fn(),
  onFavorite: jest.fn(),
  onShowReactors: jest.fn(),
})

afterEach(() => applyThemeTokens('famlin', 'light'))

it('bevel: "Love 7" / "Comment 4" / "Favorite" raised buttons, pressed while on', async () => {
  applyFixtureTheme('classic95', 'light')
  const h = handlers()
  const { getByText } = await render(<StyledPostActions post={post({ myReaction: 'LOVE' })} {...h} />)
  expect(getByText('feed.love 7')).toBeTruthy()
  expect(getByText('feed.commentAction 4')).toBeTruthy()
  const love = edgeOf(getByText('feed.love 7'))
  expect(love.borderTopColor).toBe(colors.bevelShadow)
  const comment = edgeOf(getByText('feed.commentAction 4'))
  expect(comment.borderTopColor).toBe(colors.bevelLight)
  await fireEvent.press(getByText('feed.love 7'))
  await fireEvent.press(getByText('feed.commentAction 4'))
  await fireEvent.press(getByText('feed.favorite'))
  expect([h.onLike, h.onComments, h.onFavorite].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
})

it('glass: grey pills, the loved one tinted, favorite at the end', async () => {
  applyFixtureTheme('glass', 'light')
  const h = handlers()
  const { getByText, getByLabelText } = await render(<StyledPostActions post={post({ myReaction: 'LOVE' })} {...h} />)
  const loved = StyleSheet.flatten(getByText('7').parent!.props.style)
  expect(loved).toMatchObject({ height: 44, borderRadius: 999 })
  const comments = StyleSheet.flatten(getByText('4').parent!.props.style)
  expect(comments.backgroundColor).toBeTruthy()
  expect(comments.backgroundColor).not.toBe(loved.backgroundColor)
  await fireEvent.press(getByLabelText('feed.favorite'))
  expect(h.onFavorite).toHaveBeenCalledTimes(1)
})

it('social: counts line plus three equal Love / Comment / Favorite buttons', async () => {
  applyFixtureTheme('social', 'light')
  const h = handlers()
  const { getByText } = await render(<StyledPostActions post={post()} {...h} />)
  expect(getByText('feed.comments:4')).toBeTruthy()
  const love = getByText('feed.love').parent!
  expect(StyleSheet.flatten(love.props.style)).toMatchObject({ flex: 1, minHeight: 44 })
  await fireEvent.press(getByText('feed.love'))
  expect(h.onLike).toHaveBeenCalledTimes(1)
})
