import { api } from './client'

// ntfy (https://ntfy.sh), the alternative to Expo push for self-hosters
// (server feature `ntfyNotifications`): the server publishes every
// notification the member would get as a push to their own topic on the
// admin's ntfy server, and the member reads it in the ntfy app. The topic is
// set with updateMe({ ntfyTopic }).
export interface NtfyConfig {
  /** Whether the admin turned ntfy on. */
  enabled: boolean
  /** The ntfy server to subscribe on; null while disabled. */
  serverUrl: string | null
  /** The member's own topic; null = not subscribed. */
  topic: string | null
}

export async function fetchNtfyConfig(): Promise<NtfyConfig> {
  // requires-feature: ntfyNotifications
  const res = await api.get<NtfyConfig>('/notifications/ntfy')
  return res.data
}

// Publishes a test notification to the member's topic. Rejects with the
// server's `code` (`ntfyDisabled`, `ntfyTopicMissing`, `ntfyUnreachable`,
// `ntfyRejected`) in the axios error's response body.
export async function sendNtfyTest(): Promise<void> {
  // requires-feature: ntfyNotifications
  await api.post('/notifications/ntfy/test')
}

// What ntfy accepts as a topic name (mirrors ntfyTopicSchema on the server).
export const NTFY_TOPIC_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

const TOPIC_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

// A hard-to-guess topic: on a public server the topic name is the only thing
// keeping others from reading it. Takes the random bytes from the caller
// (crypto.getRandomValues on web, expo-crypto on mobile) so this package
// needs no platform API; 20 characters from 36 ≈ 103 bits.
export function ntfyTopicFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 20) throw new Error('ntfyTopicFromBytes needs at least 20 random bytes')
  let suffix = ''
  for (let i = 0; i < 20; i++) suffix += TOPIC_ALPHABET[bytes[i] % TOPIC_ALPHABET.length]
  return `famlin-${suffix}`
}

// The topic's page on the ntfy server (the ntfy web app subscribes from it).
export function ntfyTopicUrl(serverUrl: string, topic: string): string {
  return `${serverUrl.replace(/\/+$/, '')}/${encodeURIComponent(topic)}`
}

// The ntfy:// deep link that makes the ntfy app subscribe to the topic
// (https://docs.ntfy.sh/subscribe/phone/#ntfy-links); `secure=false` for a
// server reached over plain http.
export function ntfySubscribeLink(serverUrl: string, topic: string): string | null {
  let url: URL
  try {
    url = new URL(serverUrl)
  } catch {
    return null
  }
  const path = url.pathname.replace(/\/+$/, '')
  const link = `ntfy://${url.host}${path}/${encodeURIComponent(topic)}`
  return url.protocol === 'http:' ? `${link}?secure=false` : link
}
