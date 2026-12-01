// Pure helpers for the Webhooks page (kept free of React so node:test can run them).

export type DeliveryStatus = 'pending' | 'success' | 'failed'

// The i18n key suffix describing one delivery attempt: a failed attempt that
// will be retried reads as "retrying", not as a final failure.
export function deliveryStatusKey(delivery: { status: DeliveryStatus; willRetry: boolean }): string {
  if (delivery.status === 'failed' && delivery.willRetry) return 'retrying'
  return delivery.status
}

// Error codes the backend records per attempt; anything else falls back to
// the raw code so a newer server's codes still show something.
export const KNOWN_ERROR_CODES = [
  'timeout',
  'blocked_address',
  'dns_failed',
  'redirect',
  'http_status',
  'connection_failed',
  'webhook_disabled',
] as const

export function isKnownErrorCode(code: string): boolean {
  return (KNOWN_ERROR_CODES as readonly string[]).includes(code)
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}
