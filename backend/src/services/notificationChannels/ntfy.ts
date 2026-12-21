import { prisma } from '../../db.js'
import i18n from '../../i18n/index.js'
import type { ServerSettings } from '../settings.js'
import type { NotificationChannel, NotifyType, Recipient } from './types.js'
import { resolveBrandSettings } from '../branding/index.js'
import { mapWithConcurrency } from '../../utils/concurrency.js'
import { PUSH_PREF_FIELD } from './push.js'
import { notificationLink } from './email.js'

// ntfy (https://ntfy.sh) as an alternative to Expo push for self-hosters: the
// server publishes each notification to the member's own topic on the
// admin's ntfy server, and the member reads it in the ntfy app (Android,
// iOS, web) — no Expo, Google or Apple account of the deployment involved.
// It follows the member's push preferences, so it reaches them exactly when
// a push would; a member can use both.
//
// The server URL is an admin setting, never a member's: the server only ever
// publishes to the one address the admin chose, so a member can't make it
// send requests anywhere else.

const NTFY_TIMEOUT_MS = 10_000
const NTFY_MAX_CONCURRENCY = 5

// ntfy tags render as emoji in front of the title (ntfy's emoji short codes).
const NTFY_TAGS: Partial<Record<NotifyType, string>> = {
  new_post: 'house',
  new_comment: 'speech_balloon',
  mention: 'speech_balloon',
  new_like_post: 'heart',
  new_like_comment: 'heart',
  on_this_day: 'calendar',
  new_media_assets: 'camera',
  new_chat_message: 'speech_balloon',
  new_direct_message: 'envelope',
  trip_checkin: 'round_pushpin',
  album_photo: 'camera',
  new_story: 'sparkles',
  story_reply: 'speech_balloon',
  story_reaction: 'heart',
  gift_list_invite: 'gift',
  gift_draw: 'gift',
  gift_list_updated: 'gift',
}

export interface NtfyMessage {
  topic: string
  title: string
  message: string
  click?: string
  tags?: string[]
}

export type NtfyPublishResult = { ok: true } | { ok: false; error: 'ntfyUnreachable' | 'ntfyRejected'; status?: number }

// One JSON publish (POST to the server root, https://docs.ntfy.sh/publish/#publish-as-json).
// Never throws.
export async function publishToNtfy(
  settings: Pick<ServerSettings, 'ntfyServerUrl' | 'ntfyAccessToken'>,
  body: NtfyMessage
): Promise<NtfyPublishResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (settings.ntfyAccessToken) headers.Authorization = `Bearer ${settings.ntfyAccessToken}`
  try {
    const res = await fetch(`${settings.ntfyServerUrl.replace(/\/+$/, '')}/`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(NTFY_TIMEOUT_MS),
    })
    // Drain the body so the connection can be reused.
    await res.arrayBuffer().catch(() => undefined)
    return res.ok ? { ok: true } : { ok: false, error: 'ntfyRejected', status: res.status }
  } catch {
    return { ok: false, error: 'ntfyUnreachable' }
  }
}

export function ntfyTitle(settings: ServerSettings): string {
  return resolveBrandSettings(settings).name || i18n.getFixedT(settings.defaultLanguage)('notifications.pushTitle')
}

export const ntfyChannel: NotificationChannel = {
  id: 'ntfy',

  isEnabled(settings) {
    return settings.ntfyEnabled && !!settings.ntfyServerUrl
  },

  wants(recipient: Recipient, type: NotifyType) {
    return !!recipient.ntfyTopic && recipient[PUSH_PREF_FIELD[type]]
  },

  async send({ type, recipients, message, settings, postId }) {
    const title = ntfyTitle(settings)
    // Tapping the notification opens the web app, when the admin set the
    // address members reach it at (same link as notification emails).
    let click: string | null = null
    if (settings.publicUrl) {
      const post = postId
        ? await prisma.post.findUnique({ where: { id: postId }, select: { id: true, type: true } })
        : null
      click = notificationLink(settings.publicUrl, post, type)
    }
    const tag = NTFY_TAGS[type]

    await mapWithConcurrency(recipients, NTFY_MAX_CONCURRENCY, async (recipient) => {
      if (!recipient.ntfyTopic) return
      const result = await publishToNtfy(settings, {
        topic: recipient.ntfyTopic,
        title,
        message,
        ...(click ? { click } : {}),
        ...(tag ? { tags: [tag] } : {}),
      })
      // Never log the topic: on a public server it is what reads the messages.
      if (!result.ok) console.error(`ntfy publish failed (${result.error}${result.status ? ` ${result.status}` : ''})`)
    })
  },
}
