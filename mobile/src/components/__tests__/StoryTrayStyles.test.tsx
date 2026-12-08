import React from 'react'
import { StyleSheet } from 'react-native'
import { render, screen } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fetchStoryHighlights, fetchStoryTray } from '@famlin/api-client'

import { StoryTray } from '@/components/StoryTray'
import { applyThemeTokens } from '@/themes'
import { applyFixtureTheme } from '@/themes/fixtureThemes'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/Avatar', () => ({ Avatar: () => null }))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  fetchStoryTray: jest.fn(),
  fetchStoryHighlights: jest.fn(),
}))

const author = (id: string, name: string, hasUnseen: boolean) => ({
  author: { id, name, avatarUrl: null },
  hasUnseen,
  stories: [{ id: `s-${id}`, imageUrl: `/uploads/${id}.jpg`, seen: !hasUnseen }],
})

function renderTray() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  client.setQueryData(['server-info', 'https://family.example'], { version: '0.9.0', features: ['stories'] })
  return render(
    <QueryClientProvider client={client}>
      <StoryTray groupIds={[]} enabled />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  resetServerFeatureCache()
  jest.mocked(fetchStoryTray).mockResolvedValue({
    authors: [author('a', 'Rita van Dijk', true), author('b', 'Opa Henk', false)],
  } as never)
  jest.mocked(fetchStoryHighlights).mockResolvedValue({ items: [], nextCursor: null } as never)
})
afterEach(() => {
  applyThemeTokens('famlin', 'light')
  jest.clearAllMocks()
})

it('social: tall 100x170 cards, radius 10, first name on the card', async () => {
  applyFixtureTheme('social', 'light')
  await renderTray()
  expect(await screen.findByText('Rita')).toBeTruthy()
  expect(screen.getByText('Opa')).toBeTruthy()
  const card = screen.getByLabelText('stories.openUnseen')
  expect(StyleSheet.flatten(card.props.style)).toMatchObject({ width: 100, height: 170, borderRadius: 10 })
})

it('glass: gradient ring for unseen, quiet ring for seen, first names under circles', async () => {
  applyFixtureTheme('glass', 'light')
  await renderTray()
  expect(await screen.findByText('Rita')).toBeTruthy()
  expect(screen.getAllByTestId('ring-unseen')).toHaveLength(1)
  // "Your story" (no story yet) and the seen author.
  expect(screen.getAllByTestId('ring-seen')).toHaveLength(2)
})

it('bevel: 64px raised tiles with a sunken avatar well', async () => {
  applyFixtureTheme('classic95', 'light')
  await renderTray()
  expect(await screen.findByText('Rita')).toBeTruthy()
  const tile = screen.getByLabelText('stories.openUnseen')
  expect(StyleSheet.flatten(tile.props.style)).toMatchObject({ width: 64, borderWidth: 2 })
  expect(screen.getAllByTestId('bevel-inner').length).toBeGreaterThanOrEqual(3)
})

it('famlin keeps the round bubbles (no cards, rings or bevels)', async () => {
  await renderTray()
  expect(await screen.findByText('Rita')).toBeTruthy()
  expect(screen.queryByTestId('ring-unseen')).toBeNull()
  expect(screen.queryByTestId('bevel-inner')).toBeNull()
  const bubble = screen.getByLabelText('stories.openUnseen')
  expect(StyleSheet.flatten(bubble.props.style)).toMatchObject({ width: 70, alignItems: 'center' })
})
