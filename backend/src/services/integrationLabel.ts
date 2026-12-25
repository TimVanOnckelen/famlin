// Posts and comments created with an API token carry a "via ..." label, so the
// family can tell an integration or AI assistant wrote them (issue #665).

// What clients get: null = written by the member themselves, a null name =
// the token has no public name and clients show a generic label.
export type IntegrationLabel = { name: string | null }

// The columns to store on a Post or Comment row being created.
export function integrationColumns(via: IntegrationLabel | null | undefined) {
  return { viaIntegration: !!via, viaIntegrationName: via?.name ?? null }
}

// Swaps the two raw columns for the serialized `via` field.
export function withIntegrationLabel<T extends { viaIntegration: boolean; viaIntegrationName: string | null }>(row: T) {
  const { viaIntegration, viaIntegrationName, ...rest } = row
  const via: IntegrationLabel | null = viaIntegration ? { name: viaIntegrationName } : null
  return { ...rest, via }
}
