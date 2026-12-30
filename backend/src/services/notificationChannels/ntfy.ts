import i18n from '../../i18n/index.js'
import type { ServerSettings } from '../settings.js'
import type { NotificationChannel, NotifyType, Recipient } from './types.js'
import { resolveBrandSettings } from '../branding/index.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'
import { PUSH_PREF_FIELD } from './push.js'
import { resolveNotificationLink } from './email.js'

// ntfy (https://ntfy.sh), the self-hostable alternative to Expo push: each
// notification a member would get as a push is published to their own topic
// on the admin's ntfy server. The server URL is an admin setting, never a
// member's, so members can't make Famlin send requests anywhere else.

const NTFY_TIMEOUT_MS = 10_000
const NTFY_MAX_CONCURRENCY = 5

export interface NtfyMessage {
  topic: string
  title: string
  message: string
  click?: string
}

export type NtfyPublishResult = { ok: true } | { ok: false; error: 'ntfyUnreachable' | 'ntfyRejected'; status?: number }

// One JSON publish (https://docs.ntfy.sh/publish/#publish-as-json). Never throws.
export async function publishToNtfy(
  settings: Pick<ServerSettings, 'ntfyServerUrl' | 'ntfyAccessToken'>,
  body: NtfyMessage
): Promise<NtfyPublishResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (settings.ntfyAccessToken) headers.Authorization = `Bearer ${settings.ntfyAccessToken}`
  try {
    const res = await fetch(`${settings.ntfyServerUrl}/`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(NTFY_TIMEOUT_MS),
    })
    await res.arrayBuffer().catch(() => undefined)
    return res.ok ? { ok: true } : { ok: false, error: 'ntfyRejected', status: res.status }
  } catch {
    return { ok: false, error: 'ntfyUnreachable' }
  }
}

export function ntfyTitle(settings: ServerSettings, language?: string): string {
  return (
    resolveBrandSettings(settings).name ||
    i18n.getFixedT(language ?? settings.defaultLanguage)('notifications.pushTitle')
  )
}

export const ntfyChannel: NotificationChannel = {
  id: 'ntfy',

  isEnabled(settings) {
    return settings.ntfyEnabled
  },

  wants(recipient: Recipient, type: NotifyType) {
    return !!recipient.ntfyTopic && recipient[PUSH_PREF_FIELD[type]]
  },

  async send({ type, recipients, message, language, settings, postId }) {
    const title = ntfyTitle(settings, language)
    const click = await resolveNotificationLink(settings.publicUrl, postId, type)
    await mapWithConcurrency(recipients, NTFY_MAX_CONCURRENCY, async (recipient) => {
      if (!recipient.ntfyTopic) return
      const result = await publishToNtfy(settings, {
        topic: recipient.ntfyTopic,
        title,
        message,
        ...(click ? { click } : {}),
      })
      // Never log the topic: on a public server it is what reads the messages.
      if (!result.ok) console.error(`ntfy publish failed (${result.error}${result.status ? ` ${result.status}` : ''})`)
    })
  },
}
