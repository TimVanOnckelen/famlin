import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchPersonalImmichAlbumPhotos,
  fetchPersonalImmichAlbums,
  fetchPersonalImmichTimeline,
  getUploadUrl,
  refreshMediaToken,
  type PersonalImmichAlbum,
  type PersonalImmichPhoto,
  type PersonalImmichPhotoPage,
} from '@famlin/api-client'
import {
  isStaleConnectionError,
  personalImmichError,
  PERSONAL_IMMICH_CONNECTION_KEY,
  usePersonalImmich,
} from '@/hooks/usePersonalImmich'
import { paths } from '@/utils/routes'
import { Icon } from './Icon'
import { ShimmerImage } from './ShimmerImage'
import './PersonalImmichBrowser.css'

const TABS = ['timeline', 'albums', 'favorites'] as const

// Refetching would reload every page scrolled past.
const LIBRARY_QUERY = { staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false, retry: false }

// A media token fetched before the server was upgraded can't load personal
// thumbnails, so it is renewed once per page load before any are requested.
let tokenRefresh: Promise<void> | null = null

function useRefreshedMediaToken(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    tokenRefresh ??= refreshMediaToken()
    void tokenRefresh.then(() => setReady(true))
  }, [])
  return ready
}

interface GridProps {
  selected: string[]
  onToggle: (assetId: string) => void
  max: number
  // With a viewer (the Photos tab) a tile opens and a separate checkbox
  // selects; without one (the picker) the whole tile selects.
  onOpen?: (items: PersonalImmichPhoto[], index: number) => void
}

// The member's own Immich library, shared by the Photos tab and the picker.
export function PersonalImmichBrowser(props: GridProps) {
  const { t } = useTranslation()
  const { connection } = usePersonalImmich()
  const [tab, setTab] = useState<(typeof TABS)[number]>('timeline')
  const [album, setAlbum] = useState<PersonalImmichAlbum | null>(null)
  const tokenReady = useRefreshedMediaToken()

  if (!connection || !tokenReady) return <div className="immich-hint">{t('common.loading')}</div>
  if (connection.status === 'reconnect') {
    return (
      <div className="immich-notice" role="status">
        <p>{t('myImmich.reconnectPrompt')}</p>
        <Link className="btn btn-primary" to={paths.profile}>
          {t('myImmich.goToProfile')}
        </Link>
      </div>
    )
  }

  return (
    <div className="immich-browser">
      <div className="immich-tabs" role="group" aria-label={t('myImmich.viewLabel')}>
        {TABS.map((value) => (
          <button
            key={value}
            type="button"
            className={`filter-chip${tab === value ? ' filter-chip-active' : ''}`}
            aria-pressed={tab === value}
            onClick={() => {
              setTab(value)
              setAlbum(null)
            }}
          >
            {t(`myImmich.tabs.${value}`)}
          </button>
        ))}
      </div>

      {tab === 'albums' ? (
        album ? (
          <>
            <button type="button" className="immich-back" onClick={() => setAlbum(null)}>
              <Icon name="chevron-left" size={16} />
              {t('myImmich.tabs.albums')}
            </button>
            <h3 className="immich-album-title">{album.name}</h3>
            <PhotoGrid
              key={album.id}
              queryKey={['personal-immich', 'album', album.id]}
              fetchPage={(cursor) => fetchPersonalImmichAlbumPhotos(album.id, { cursor })}
              {...props}
            />
          </>
        ) : (
          <AlbumList onOpen={setAlbum} />
        )
      ) : (
        <PhotoGrid
          key={tab}
          queryKey={['personal-immich', tab]}
          fetchPage={(cursor) => fetchPersonalImmichTimeline({ cursor, favorites: tab === 'favorites' })}
          {...props}
        />
      )}
    </div>
  )
}

// A rejected or removed key is only learnt from a browse error.
function useRefreshStaleConnection(error: unknown) {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (isStaleConnectionError(error)) void queryClient.invalidateQueries({ queryKey: PERSONAL_IMMICH_CONNECTION_KEY })
  }, [error, queryClient])
}

function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="immich-notice" role="alert">
      <p>{personalImmichError(error, t)}</p>
      <button type="button" className="btn btn-secondary" onClick={onRetry}>
        {t('common.retry')}
      </button>
    </div>
  )
}

function AlbumList({ onOpen }: { onOpen: (album: PersonalImmichAlbum) => void }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['personal-immich', 'albums'],
    queryFn: fetchPersonalImmichAlbums,
    ...LIBRARY_QUERY,
  })
  useRefreshStaleConnection(query.error)

  if (query.isError) return <LoadError error={query.error} onRetry={() => void query.refetch()} />
  if (!query.data) return <div className="immich-hint">{t('common.loading')}</div>
  if (query.data.length === 0) return <div className="immich-hint">{t('myImmich.noAlbums')}</div>
  return (
    <div className="immich-albums">
      {query.data.map((album) => (
        <button key={album.id} type="button" className="immich-album" onClick={() => onOpen(album)}>
          <span className="immich-album-cover">
            {album.thumbnailUrl ? (
              <ShimmerImage src={getUploadUrl(album.thumbnailUrl)} loading="lazy" />
            ) : (
              <Icon name="image" size={28} />
            )}
          </span>
          <span className="immich-album-name">{album.name}</span>
          <span className="immich-album-meta">
            {t('myImmich.itemCount', { count: album.assetCount })}
            {album.sharedWithMe && ` · ${t('myImmich.sharedWithMe')}`}
          </span>
        </button>
      ))}
    </div>
  )
}

function PhotoGrid({
  queryKey,
  fetchPage,
  selected,
  onToggle,
  max,
  onOpen,
}: GridProps & {
  queryKey: string[]
  fetchPage: (cursor: string | undefined) => Promise<PersonalImmichPhotoPage>
}) {
  const { t, i18n } = useTranslation()
  const sentinelRef = useRef<HTMLDivElement>(null)
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    ...LIBRARY_QUERY,
  })
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query
  useRefreshStaleConnection(query.error)

  // Only the next page, and only once the end of the grid is on screen: a
  // library can hold tens of thousands of photos.
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || !hasNextPage || isFetchingNextPage || isError) return
    if (typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void fetchNextPage()
      },
      { rootMargin: '200px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage])

  // Toggling a selection must not regroup a large library.
  const { items, months } = useMemo(() => {
    // Photos added in Immich while scrolling shift the pages, repeating items.
    const items = [
      ...new Map(query.data?.pages.flatMap((page) => page.items.map((item) => [item.assetId, item] as const))).values(),
    ]
    const months: { label: string; entries: { photo: PersonalImmichPhoto; index: number }[] }[] = []
    items.forEach((photo, index) => {
      const label = new Date(photo.takenAt).toLocaleDateString(i18n.language, { year: 'numeric', month: 'long' })
      if (months[months.length - 1]?.label !== label) months.push({ label, entries: [] })
      months[months.length - 1].entries.push({ photo, index })
    })
    return { items, months }
  }, [query.data, i18n.language])
  const full = selected.length >= max

  if (isError && !query.data) return <LoadError error={query.error} onRetry={() => void query.refetch()} />
  if (!query.data) return <div className="immich-hint">{t('common.loading')}</div>

  return (
    <>
      {items.length === 0 && !hasNextPage && <div className="immich-hint">{t('myImmich.empty')}</div>}
      {months.map((month) => (
        <section key={`${month.label}-${month.entries[0].index}`} aria-label={month.label}>
          <h3 className="immich-month">{month.label}</h3>
          <div className="immich-grid">
            {month.entries.map(({ photo, index }) => {
              const isSelected = selected.includes(photo.assetId)
              const label = t(photo.type === 'VIDEO' ? 'myImmich.videoLabel' : 'myImmich.photoLabel', {
                date: new Date(photo.takenAt).toLocaleString(i18n.language, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })
              return (
                <div key={photo.assetId} className={`immich-tile${isSelected ? ' immich-tile-selected' : ''}`}>
                  <button
                    type="button"
                    className="immich-tile-main"
                    aria-label={label}
                    aria-pressed={onOpen ? undefined : isSelected}
                    disabled={!onOpen && !isSelected && full}
                    onClick={() => (onOpen ? onOpen(items, index) : onToggle(photo.assetId))}
                  >
                    <ShimmerImage src={getUploadUrl(photo.thumbnailUrl)} loading="lazy" />
                    {photo.type === 'VIDEO' && (
                      <span className="immich-tile-video" aria-hidden>
                        <Icon name="play" size={11} filled />
                        {photo.durationSeconds != null && formatDuration(photo.durationSeconds)}
                      </span>
                    )}
                  </button>
                  {onOpen ? (
                    <button
                      type="button"
                      className="immich-tile-check"
                      aria-label={t('myImmich.select', { name: label })}
                      aria-pressed={isSelected}
                      disabled={!isSelected && full}
                      onClick={() => onToggle(photo.assetId)}
                    >
                      {isSelected && <Icon name="check" size={14} strokeWidth={3} />}
                    </button>
                  ) : (
                    isSelected && (
                      <span className="immich-tile-check immich-tile-check-on" aria-hidden>
                        <Icon name="check" size={14} strokeWidth={3} />
                      </span>
                    )
                  )}
                </div>
              )
            })}
          </div>
        </section>
      ))}
      {isError && <LoadError error={query.error} onRetry={() => void fetchNextPage()} />}
      {hasNextPage && !isError && (
        <>
          <div ref={sentinelRef} aria-hidden />
          <button
            type="button"
            className="btn btn-secondary immich-more"
            disabled={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
          >
            {isFetchingNextPage ? t('common.loading') : t('myImmich.loadMore')}
          </button>
        </>
      )}
    </>
  )
}

function formatDuration(seconds: number): string {
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
