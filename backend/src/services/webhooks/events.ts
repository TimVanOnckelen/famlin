// The events a webhook can subscribe to (issue #500). The order is the one the
// admin UI lists them in. `webhook.test` is only ever sent by the "Send test"
// button and is deliberately not subscribable.
export const WEBHOOK_EVENTS = [
  'post.created',
  'post.updated',
  'post.deleted',
  'comment.created',
  'reaction.added',
  'event.rsvp',
  'member.joined',
  'story.created',
] as const

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]
export type WebhookDeliveryEvent = WebhookEvent | 'webhook.test'

export function isWebhookEvent(value: string): value is WebhookEvent {
  return (WEBHOOK_EVENTS as readonly string[]).includes(value)
}
