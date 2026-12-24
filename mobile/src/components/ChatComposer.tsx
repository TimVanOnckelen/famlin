import React, { useState } from 'react'
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useNavigation } from '@react-navigation/native'
import { getUploadUrl, type SendChatMessageBody } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { Icon } from '@/components/Icon'
import { MediaThumbnail } from '@/components/MediaThumbnail'
import { UploadProgressOverlay } from '@/components/UploadProgressOverlay'
import { PersonalImmichSharePicker } from '@/components/PersonalImmichPicker'
import { usePersonalImmich } from '@/hooks/usePersonalImmich'
import { isVideoUrl } from '@/utils/media'
import { useChatMessageComposer } from '@/hooks/useChatMessageComposer'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'

export function ChatComposer({ send }: { send: (body: SendChatMessageBody) => Promise<unknown> }) {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const composer = useChatMessageComposer({ send })
  const navigation = useNavigation<any>()
  const { showSource } = usePersonalImmich()
  const [showMyImmich, setShowMyImmich] = useState(false)

  return (
    <View>
      {!!composer.attachment && (
        <View style={styles.previewRow}>
          <View style={styles.preview}>
            <MediaThumbnail url={composer.attachment.uri} style={styles.previewImage} />
            {composer.uploading && (
              <UploadProgressOverlay progress={composer.uploadProgress} style={styles.uploadOverlay} />
            )}
            <TouchableOpacity
              style={styles.remove}
              onPress={composer.removeAttachment}
              accessibilityLabel={t('postDetail.removeAttachment')}
            >
              <Icon name="x" size={12} color={colors.white} />
            </TouchableOpacity>
          </View>
        </View>
      )}
      <View
        testID="chat-composer-input"
        style={[styles.inputContainer, { paddingBottom: Math.max(10, insets.bottom) }]}
      >
        <TouchableOpacity
          style={styles.attach}
          onPress={composer.pickAttachment}
          disabled={composer.uploading}
          accessibilityLabel={t('chat.addAttachment')}
        >
          <Icon name="image" size={18} color={colors.textMuted} />
        </TouchableOpacity>
        {showSource && (
          <TouchableOpacity
            style={styles.attach}
            onPress={() => setShowMyImmich(true)}
            disabled={composer.uploading || composer.sending}
            accessibilityLabel={t('myImmich.addFrom')}
          >
            <Icon name="cloud" size={18} color={colors.textMuted} />
          </TouchableOpacity>
        )}
        <TextInput
          style={styles.input}
          placeholder={t('chat.placeholder')}
          placeholderTextColor={colors.textMuted}
          value={composer.text}
          onChangeText={composer.setText}
          multiline
          accessibilityLabel={t('chat.placeholder')}
        />
        <TouchableOpacity
          style={[styles.send, !composer.canSend && styles.sendDisabled]}
          onPress={composer.submit}
          disabled={!composer.canSend}
          accessibilityLabel={t('chat.send')}
        >
          <Icon name="send" size={18} color={colors.white} />
        </TouchableOpacity>
      </View>
      {showSource && (
        <PersonalImmichSharePicker
          visible={showMyImmich}
          max={1}
          attachedUrls={composer.attachment?.uploadedUrl ? [composer.attachment.uploadedUrl] : []}
          onCancel={() => setShowMyImmich(false)}
          onReconnect={() => {
            setShowMyImmich(false)
            navigation.navigate('ProfileSection', { section: 'myImmich' })
          }}
          onShared={([item]) => {
            if (item) composer.attachUploaded(getUploadUrl(item.url), isVideoUrl(item.url), item.url)
            setShowMyImmich(false)
          }}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  previewRow: {
    paddingHorizontal: 16,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  preview: { width: 74, height: 74, borderRadius: radii.input, overflow: 'hidden' },
  previewImage: { width: 74, height: 74 },
  uploadOverlay: { ...StyleSheet.absoluteFill },
  remove: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  attach: { width: 36, height: 38, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    maxHeight: 120,
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 19,
    backgroundColor: colors.bg,
    color: colors.textBody,
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 20,
  },
  send: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  sendDisabled: { opacity: 0.45 },
})
