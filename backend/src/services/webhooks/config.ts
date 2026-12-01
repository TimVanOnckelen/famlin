// Tunables of the webhook queue and sender. One mutable object (like
// `backupDeps`) so tests can shrink delays and limits instead of waiting.
export const webhookConfig = {
  // Delay before retry N (index 0 = the first retry): attempt 1 + 5 retries.
  retryDelaysMs: [30_000, 2 * 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000],
  // Consecutive deliveries that failed for good (all attempts exhausted)
  // after which a webhook is disabled. Test deliveries don't count.
  autoDisableAfter: 5,
  requestTimeoutMs: 5_000,
  // At most this much of the response is read before the rest is discarded.
  maxResponseBytes: 64 * 1024,
  pollIntervalMs: 10_000,
  // Rows claimed per worker tick, and how many are sent at once.
  batchSize: 25,
  concurrency: 5,
  // A row stuck in 'sending' (crash mid-send) goes back to the queue after this.
  staleSendingMs: 2 * 60_000,
}
