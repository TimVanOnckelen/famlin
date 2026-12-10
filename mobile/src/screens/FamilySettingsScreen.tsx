import React, { useEffect, useState } from 'react'
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  TextInput,
  ScrollView,
  Switch,
  Share,
  ActivityIndicator,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { ScreenHeader } from '@/components/ScreenHeader'
import {
  addFamilyCircleMember,
  createFamilyCircle,
  createFamilyInvite,
  deleteFamilyCircle,
  fetchFamilyCircles,
  fetchFamilyInvites,
  fetchFamilySettings,
  fetchGroupMembers,
  removeFamilyCircleMember,
  revokeFamilyInvite,
  updateFamilyCircle,
  updateFamilySettings,
} from '@famlin/api-client'
import type { FamilyCircle } from '@famlin/api-client'

const EXPIRY_DAYS = [undefined, 7, 30]

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  )
}

function Button({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  return (
    <TouchableOpacity style={[styles.button, danger && styles.buttonDanger]} onPress={onPress}>
      <Text style={[styles.buttonText, danger && styles.buttonTextDanger]}>{label}</Text>
    </TouchableOpacity>
  )
}

export function FamilySettingsScreen() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const { groupId, groupName } = useRoute<any>().params as { groupId: string; groupName: string }
  const queryClient = useQueryClient()
  const onError = () => Alert.alert(t('common.error'), t('familyAdmin.actionFailed'))
  const invalidate = (key: string) => () => queryClient.invalidateQueries({ queryKey: [key, groupId] })

  const { data: settings } = useQuery({
    queryKey: ['familySettings', groupId],
    queryFn: () => fetchFamilySettings(groupId),
  })
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [chitchat, setChitchat] = useState(false)
  const [stories, setStories] = useState(false)
  const [postTypes, setPostTypes] = useState<string[]>([])
  useEffect(() => {
    if (!settings) return
    setName(settings.name)
    setDescription(settings.description ?? '')
    setChitchat(settings.chitchatEnabled)
    setStories(settings.storiesEnabled)
    setPostTypes(settings.allowedPostTypes.length ? settings.allowedPostTypes : settings.postTypes)
  }, [settings])

  const saveSettings = useMutation({
    mutationFn: () =>
      updateFamilySettings(groupId, {
        name: name.trim(),
        description: description.trim() || null,
        chitchatEnabled: chitchat,
        storiesEnabled: stories,
        // Every type allowed is stored as [] so later-registered types stay allowed.
        allowedPostTypes: settings && postTypes.length === settings.postTypes.length ? [] : postTypes,
      }),
    onSuccess: () => {
      invalidate('familySettings')()
      queryClient.invalidateQueries({ queryKey: ['groups'] })
      Alert.alert(t('familyAdmin.settingsSaved'))
    },
    onError,
  })

  const { data: invites } = useQuery({
    queryKey: ['familyInvites', groupId],
    queryFn: () => fetchFamilyInvites(groupId),
  })
  const [expiryIndex, setExpiryIndex] = useState(0)
  const createInvite = useMutation({
    mutationFn: () => createFamilyInvite(groupId, { expiresInDays: EXPIRY_DAYS[expiryIndex] }),
    onSuccess: (invite) => {
      invalidate('familyInvites')()
      void Share.share({ message: invite.link }).catch(() => {})
    },
    onError,
  })
  const revokeInvite = useMutation({
    mutationFn: (id: string) => revokeFamilyInvite(groupId, id),
    onSuccess: invalidate('familyInvites'),
    onError,
  })

  const { data: circles } = useQuery({
    queryKey: ['familyCircles', groupId],
    queryFn: () => fetchFamilyCircles(groupId),
  })
  const { data: members } = useQuery({
    queryKey: ['groupMembers', groupId],
    queryFn: () => fetchGroupMembers(groupId),
  })
  const [newCircle, setNewCircle] = useState('')
  const [openCircleId, setOpenCircleId] = useState<string | null>(null)
  const [circleName, setCircleName] = useState('')
  const refreshCircles = () => {
    invalidate('familyCircles')()
    queryClient.invalidateQueries({ queryKey: ['circles'] })
  }
  const createCircle = useMutation({
    mutationFn: () => createFamilyCircle(groupId, { name: newCircle.trim() }),
    onSuccess: () => {
      setNewCircle('')
      refreshCircles()
    },
    onError,
  })
  const renameCircle = useMutation({
    mutationFn: (id: string) => updateFamilyCircle(groupId, id, { name: circleName.trim() }),
    onSuccess: refreshCircles,
    onError,
  })
  const toggleCircleMember = useMutation({
    mutationFn: ({ circleId, userId, isMember }: { circleId: string; userId: string; isMember: boolean }) =>
      isMember ? removeFamilyCircleMember(groupId, circleId, userId) : addFamilyCircleMember(groupId, circleId, userId),
    onSuccess: refreshCircles,
    onError,
  })
  const deleteCircle = useMutation({
    mutationFn: ({ id, deleteContent }: { id: string; deleteContent: boolean }) =>
      deleteFamilyCircle(groupId, id, deleteContent),
    onSuccess: () => {
      setOpenCircleId(null)
      refreshCircles()
    },
    onError,
  })

  function confirmDelete(circle: FamilyCircle) {
    const run = (deleteContent: boolean) =>
      deleteCircle.mutate(
        { id: circle.id, deleteContent },
        {
          onError: (err: any) => {
            if (err?.response?.status !== 409) return onError()
            const count = (err.response.data?.postCount ?? 0) + (err.response.data?.wikiPageCount ?? 0)
            Alert.alert(t('familyAdmin.circleNotEmptyTitle'), t('familyAdmin.circleNotEmpty', { count }), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('familyAdmin.deleteWithContent'), style: 'destructive', onPress: () => run(true) },
            ])
          },
        }
      )
    Alert.alert(t('familyAdmin.deleteCircle'), t('familyAdmin.deleteCircleConfirm', { name: circle.name }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: () => run(false) },
    ])
  }

  function toggleCircle(circle: FamilyCircle) {
    const opening = openCircleId !== circle.id
    setOpenCircleId(opening ? circle.id : null)
    setCircleName(circle.name)
  }

  if (!settings) {
    return (
      <SafeAreaView style={styles.container}>
        <ScreenHeader title={groupName} onBack={() => navigation.goBack()} centered />
        <ActivityIndicator style={styles.loading} color={colors.primary} />
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScreenHeader title={groupName} onBack={() => navigation.goBack()} centered />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Section title={t('familyAdmin.settings')}>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder={t('familyAdmin.name')}
            placeholderTextColor={colors.textMuted}
          />
          <TextInput
            style={[styles.input, styles.multiline]}
            value={description}
            onChangeText={setDescription}
            placeholder={t('familyAdmin.description')}
            placeholderTextColor={colors.textMuted}
            multiline
          />
          <View style={styles.switchRow}>
            <Text style={styles.rowLabel}>{t('familyAdmin.chat')}</Text>
            <Switch value={chitchat} onValueChange={setChitchat} />
          </View>
          <View style={styles.switchRow}>
            <Text style={styles.rowLabel}>{t('familyAdmin.stories')}</Text>
            <Switch value={stories} onValueChange={setStories} />
          </View>
          <Text style={styles.subTitle}>{t('familyAdmin.postTypes')}</Text>
          {settings.postTypes.map((type) => (
            <View key={type} style={styles.switchRow}>
              <Text style={styles.rowLabel}>{t(`newPost.postType.${type.toLowerCase()}`, type)}</Text>
              <Switch
                value={postTypes.includes(type)}
                onValueChange={(on) => setPostTypes((prev) => (on ? [...prev, type] : prev.filter((x) => x !== type)))}
              />
            </View>
          ))}
          <Button label={t('common.save')} onPress={() => saveSettings.mutate()} />
        </Section>

        <Section title={t('familyAdmin.invites')}>
          {invites?.map((invite) => (
            <View key={invite.id} style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.rowLabel}>{invite.email ?? t('familyAdmin.inviteLink')}</Text>
                <Text style={styles.muted}>
                  {invite.usedBy
                    ? t('familyAdmin.inviteUsed', { name: invite.usedBy.name })
                    : invite.expiresAt
                      ? t('familyAdmin.inviteExpires', { date: new Date(invite.expiresAt).toLocaleDateString() })
                      : t('familyAdmin.inviteNoExpiry')}
                </Text>
              </View>
              {!invite.usedBy && (
                <>
                  <TouchableOpacity onPress={() => void Share.share({ message: invite.link }).catch(() => {})}>
                    <Text style={styles.link}>{t('familyAdmin.share')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => revokeInvite.mutate(invite.id)}>
                    <Text style={[styles.link, styles.danger]}>{t('familyAdmin.revoke')}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          ))}
          <View style={styles.chips}>
            {EXPIRY_DAYS.map((days, i) => (
              <TouchableOpacity
                key={i}
                style={[styles.chip, i === expiryIndex && styles.chipActive]}
                onPress={() => setExpiryIndex(i)}
              >
                <Text style={[styles.chipText, i === expiryIndex && styles.chipTextActive]}>
                  {days ? t('familyAdmin.expiryDays', { count: days }) : t('familyAdmin.inviteNoExpiry')}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <Button label={t('familyAdmin.createInvite')} onPress={() => createInvite.mutate()} />
        </Section>

        <Section title={t('familyAdmin.circles')}>
          {circles?.map((circle) => (
            <View key={circle.id}>
              <TouchableOpacity style={styles.row} onPress={() => toggleCircle(circle)}>
                <Text style={[styles.rowLabel, styles.flex]}>{circle.name}</Text>
                <Text style={styles.muted}>{t('familyAdmin.circleMembers', { count: circle.memberCount })}</Text>
              </TouchableOpacity>
              {openCircleId === circle.id && (
                <View style={styles.circleBody}>
                  <TextInput style={styles.input} value={circleName} onChangeText={setCircleName} />
                  <Button label={t('familyAdmin.rename')} onPress={() => renameCircle.mutate(circle.id)} />
                  {members?.map((member) => {
                    const isMember = !!circle.members?.some((m) => m.id === member.id)
                    return (
                      <View key={member.id} style={styles.switchRow}>
                        <Text style={styles.rowLabel}>{member.name}</Text>
                        <Switch
                          value={isMember}
                          onValueChange={() =>
                            toggleCircleMember.mutate({ circleId: circle.id, userId: member.id, isMember })
                          }
                        />
                      </View>
                    )
                  })}
                  <Button danger label={t('familyAdmin.deleteCircle')} onPress={() => confirmDelete(circle)} />
                </View>
              )}
            </View>
          ))}
          <TextInput
            style={styles.input}
            value={newCircle}
            onChangeText={setNewCircle}
            placeholder={t('familyAdmin.newCircle')}
            placeholderTextColor={colors.textMuted}
          />
          <Button label={t('familyAdmin.createCircle')} onPress={() => newCircle.trim() && createCircle.mutate()} />
        </Section>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  loading: { marginTop: 40 },
  content: { padding: 16, gap: 16 },
  section: { backgroundColor: colors.surface, borderRadius: radii.card, padding: 14, gap: 10 },
  sectionTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: colors.textMuted,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  subTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.textTitle, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.input,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textTitle,
  },
  multiline: { minHeight: 70, textAlignVertical: 'top' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  flex: { flex: 1 },
  rowLabel: { fontFamily: fonts.bold, fontSize: 15, color: colors.textTitle },
  muted: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textMuted },
  link: { fontFamily: fonts.bold, fontSize: 14, color: colors.primary },
  danger: { color: colors.danger },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: {
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontFamily: fonts.bold, fontSize: 13, color: colors.textTitle },
  chipTextActive: { color: colors.white },
  circleBody: { gap: 10, paddingBottom: 8 },
  button: { backgroundColor: colors.primary, borderRadius: radii.input, paddingVertical: 12, alignItems: 'center' },
  buttonDanger: { backgroundColor: colors.dangerBg },
  buttonText: { fontFamily: fonts.extrabold, fontSize: 15, color: colors.white },
  buttonTextDanger: { color: colors.danger },
})
