import crypto from 'node:crypto'

// whsec_<base64url of 32 random bytes> — shown to the admin once.
export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(32).toString('base64url')}`
}

// HMAC-SHA256 over "<timestamp>.<raw body>", hex. The timestamp is part of
// the signed string so a captured request can't be replayed later without the
// receiver noticing the stale X-Famlin-Timestamp.
export function signWebhookBody(secret: string, timestamp: number | string, rawBody: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`
}
