import React from 'react'
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Alert } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Avatar } from '@/components/Avatar'
import { ScreenHeader } from '@/components/ScreenHeader'
import { EmptyState } from '@/components/EmptyState'
import { useAuthStore } from '@/stores/authStore'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { fetchGroupMembers, fetchGroups, removeFamilyMember, setMemberRole } from '@famlin/api-client'
import type { GroupMember } from '@famlin/api-client'

export function GroupMembersScreen() {
  const { t, i18n } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const { groupId, groupName } = route.params as { groupId: string; groupName: string }

  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const featureSupport = useServerFeatureSupport('familyAdmins')

  const { data: members, isLoading } = useQuery({
    queryKey: ['groupMembers', groupId],
    queryFn: () => fetchGroupMembers(groupId),
  })
  const { data: groups } = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })

  const viewerIsServerAdmin = !!user?.isAdmin
  const canManage =
    featureSupport === 'supported' && (viewerIsServerAdmin || groups?.find((g) => g.id === groupId)?.myRole === 'ADMIN')
  const adminCount = members?.filter((m) => m.role === 'ADMIN').length ?? 0

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['groupMembers', groupId] })
    queryClient.invalidateQueries({ queryKey: ['groups'] })
  }
  const onError = () => Alert.alert(t('common.error'), t('familyAdmin.actionFailed'))
  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: 'MEMBER' | 'ADMIN' }) =>
      setMemberRole(groupId, userId, role),
    onSuccess: refresh,
    onError,
  })
  const removeMutation = useMutation({
    mutationFn: (userId: string) => removeFamilyMember(groupId, userId),
    onSuccess: refresh,
    onError,
  })

  function confirm(title: string, message: string, onConfirm: () => void) {
    Alert.alert(title, message, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('familyAdmin.confirm'), style: 'destructive', onPress: onConfirm },
    ])
  }

  function openActions(member: GroupMember) {
    const isAdmin = member.role === 'ADMIN'
    const isSelf = member.id === user?.id
    const lastAdminSelf = isSelf && isAdmin && adminCount === 1
    // A family admin can't remove a server admin or another family admin.
    const canRemove = !isSelf && (viewerIsServerAdmin || (!isAdmin && !member.isAdmin))
    const toggleRole = () => roleMutation.mutate({ userId: member.id, role: isAdmin ? 'MEMBER' : 'ADMIN' })
    const buttons = [
      {
        text: isAdmin ? t('familyAdmin.demote') : t('familyAdmin.appoint'),
        onPress: () =>
          lastAdminSelf
            ? confirm(t('familyAdmin.demote'), t('familyAdmin.lastAdminWarning'), toggleRole)
            : toggleRole(),
      },
      ...(canRemove
        ? [
            {
              text: t('familyAdmin.removeMember'),
              style: 'destructive' as const,
              onPress: () =>
                confirm(
                  t('familyAdmin.removeMember'),
                  t('familyAdmin.removeMemberConfirm', { name: member.name }),
                  () => removeMutation.mutate(member.id)
                ),
            },
          ]
        : []),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]
    Alert.alert(member.name, undefined, buttons)
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader
        title={groupName}
        onBack={() => navigation.goBack()}
        centered
        right={
          canManage ? (
            <TouchableOpacity
              style={styles.headerAction}
              onPress={() => navigation.navigate('FamilySettings', { groupId, groupName })}
            >
              <Text style={styles.headerActionText}>{t('familyAdmin.manage')}</Text>
            </TouchableOpacity>
          ) : undefined
        }
      />

      <FlatList
        data={members || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          members && members.length > 0 ? (
            <Text style={styles.countLabel}>{t('groupMembers.count', { count: members.length })}</Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <View style={styles.memberRow}>
            <Avatar name={item.name} avatarUrl={item.avatarUrl} size={44} />
            <View style={styles.memberInfo}>
              <Text style={styles.memberName}>{item.name}</Text>
              <Text style={styles.memberEmail}>{item.email}</Text>
              {item.role === 'ADMIN' && <Text style={styles.roleBadge}>{t('familyAdmin.roleAdmin')}</Text>}
            </View>
            {canManage ? (
              <TouchableOpacity onPress={() => openActions(item)} hitSlop={8}>
                <Text style={styles.actionsText}>{t('familyAdmin.actions')}</Text>
              </TouchableOpacity>
            ) : (
              <Text style={styles.joinedAt}>
                {t('groupMembers.joined', {
                  date: new Date(item.joinedAt).toLocaleDateString(i18n.language),
                })}
              </Text>
            )}
          </View>
        )}
        ListEmptyComponent={!isLoading ? <EmptyState title={t('groupMembers.empty')} /> : undefined}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  list: {
    padding: 16,
    gap: 10,
  },
  countLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: colors.textMuted,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: 14,
  },
  memberInfo: {
    flex: 1,
  },
  memberName: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.textTitle,
  },
  memberEmail: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 2,
  },
  roleBadge: {
    alignSelf: 'flex-start',
    marginTop: 4,
    fontFamily: fonts.extrabold,
    fontSize: 11,
    color: colors.primary,
    textTransform: 'uppercase',
  },
  headerAction: {
    width: 90,
    alignItems: 'flex-end',
  },
  headerActionText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.primary,
  },
  actionsText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.primary,
  },
  joinedAt: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.textMuted,
    textAlign: 'right',
    maxWidth: 90,
  },
})
