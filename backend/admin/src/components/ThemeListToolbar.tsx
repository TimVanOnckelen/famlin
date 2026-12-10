import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@famlin/ui/button'
import { Input } from '@famlin/ui/input'
import { SelectField } from '@famlin/ui/common/select-field'
import { Icon } from './Icon'
import { THEME_LIST_PAGE } from '../lib/themes'

// Search field, a filter select and a summary, above a theme list that can
// grow long (many catalogs, many themes).
export function ThemeListToolbar<F extends string>({
  search,
  onSearch,
  searchLabel,
  filter,
  onFilter,
  filters,
  filterLabel,
  summary,
  actions,
}: {
  search: string
  onSearch: (value: string) => void
  searchLabel: string
  filter: F
  onFilter: (value: F) => void
  filters: { value: F; label: string }[]
  filterLabel: string
  summary: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="content-toolbar theme-list-toolbar">
      <div className="search-field">
        <span className="search-icon">
          <Icon name="search" size={15} />
        </span>
        <Input
          className="pl-9"
          type="search"
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
      </div>
      <SelectField
        aria-label={filterLabel}
        className="w-full sm:w-auto sm:min-w-40"
        value={filter}
        onValueChange={(value) => onFilter(value as F)}
        items={filters.map((f) => ({ value: f.value, label: <>{f.label}</> }))}
      />
      <span className="text-sm text-muted-foreground" role="status">
        {summary}
      </span>
      {actions && <span className="theme-list-actions">{actions}</span>}
    </div>
  )
}

// "Show all N": long lists start with THEME_LIST_PAGE rows.
export function ShowAllButton({ total, onClick }: { total: number; onClick: () => void }) {
  const { t } = useTranslation()
  if (total <= THEME_LIST_PAGE) return null
  return (
    <div>
      <Button type="button" variant="secondary" size="sm" onClick={onClick}>
        {t('themes.showAll', { count: total })}
      </Button>
    </div>
  )
}
