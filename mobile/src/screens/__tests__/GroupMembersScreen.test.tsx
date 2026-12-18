import React from 'react'
import { render, screen } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fetchGroupMembers, fetchGroups, fetchServerInfo } from '@famlin/api-client'

import { GroupMembersScreen } from '@/screens/GroupMembersScreen'
import { useAuthStore } from '@/stores/authStore'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: { groupId: 'g1', groupName: 'Family' } }),
}))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: any) => children }))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/Avatar', () => ({ Avatar: () => null }))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  fetchGroupMembers: jest.fn(),
  fetchGroups: jest.fn(),
  fetchServerInfo: jest.fn(),
}))

const members = [
  { id: 'u1', name: 'Alice', email: 'a@x', joinedAt: '2024-01-01', role: 'ADMIN' },
  { id: 'u2', name: 'Bob', email: 'b@x', joinedAt: '2024-01-01', role: 'MEMBER' },
]

function renderScreen(myRole: 'ADMIN' | 'MEMBER', features: string[]) {
  resetServerFeatureCache()
  useAuthStore.setState({ user: { id: 'u2', isAdmin: false } as any })
  ;(fetchGroupMembers as jest.Mock).mockResolvedValue(members)
  ;(fetchServerInfo as jest.Mock).mockResolvedValue({ features })
  ;(fetchGroups as jest.Mock).mockResolvedValue([{ id: 'g1', myRole }])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  return render(
    <QueryClientProvider client={client}>
      <GroupMembersScreen />
    </QueryClientProvider>
  )
}

describe('GroupMembersScreen', () => {
  it('shows the role badge and management actions to a family admin', async () => {
    await renderScreen('ADMIN', ['familyAdmins'])
    expect(await screen.findAllByText('familyAdmin.actions')).toHaveLength(2)
    expect(screen.getByText('familyAdmin.roleAdmin')).toBeTruthy()
    expect(screen.getByText('familyAdmin.manage')).toBeTruthy()
  })

  it('hides management for a plain member', async () => {
    await renderScreen('MEMBER', ['familyAdmins'])
    expect(await screen.findByText('Alice')).toBeTruthy()
    expect(screen.queryByText('familyAdmin.manage')).toBeNull()
    expect(screen.queryByText('familyAdmin.actions')).toBeNull()
  })

  it('hides management when the server lacks the feature', async () => {
    await renderScreen('ADMIN', [])
    expect(await screen.findByText('Alice')).toBeTruthy()
    expect(screen.queryByText('familyAdmin.manage')).toBeNull()
  })
})
