import type { TFunction } from 'i18next'
import type { IntegrationLabel } from '@famlin/api-client'

// Appends "· via <name>" to an author or time line when the post or comment
// was created with an API token, so the family can tell the member didn't
// write it by hand. Unchanged for everything else.
export function withVia(text: string, item: { via?: IntegrationLabel | null }, t: TFunction): string {
  if (!item.via) return text
  const label = item.via.name ? t('common.viaName', { name: item.via.name }) : t('common.viaIntegration')
  return `${text} · ${label}`
}
