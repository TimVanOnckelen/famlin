import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { SHORTCUTS } from './shortcuts'

// Phase 2's feed-only shortcuts, registered at module load so the "?" help
// dialog picks them up with no change needed in shortcuts.ts itself (see the
// comment there).
SHORTCUTS.push(
  { keys: ['j'], labelKey: 'shortcuts.nextPost' },
  { keys: ['k'], labelKey: 'shortcuts.prevPost' },
  { keys: ['o'], labelKey: 'shortcuts.openPost' },
  { keys: ['l'], labelKey: 'shortcuts.likePost' },
  { keys: ['f'], labelKey: 'shortcuts.favoritePost' }
)

// Gmail/Linear-style list navigation for the feed: j/k move focus between
// post cards (registered via the returned `registerCard`), o or Enter opens
// the focused post (or its trip/album page — the caller's onOpen decides),
// l toggles a LOVE reaction, f toggles favorite. "Focused" is real DOM focus
// (document.activeElement), not separate state — so Tab lands on the same
// cards j/k do, and whichever is now focused is what o/l/f act on.
//
// The feed is virtualized (FeedPage), so the next card may not be in the DOM
// yet: `ensureVisible(index)` scrolls it into the rendered window first, and
// focus follows once the card registers. The hook tracks which card
// holds focus (itself or a control inside it), so the virtualizer can keep
// that card mounted while it scrolls out of view — otherwise unmounting it
// would drop focus to <body> and j/k would restart from the top
// (`getFocusedIndex` exposes it).
//
// Same guards as useKeyboardShortcuts: ignored while typing in a field, while
// any modal is open (every modal shares the `.modal-overlay` class), or
// while a modifier key is held.
export function useFeedKeyboardNav({
  postIds,
  onOpen,
  onLike,
  onFavorite,
  ensureVisible,
}: {
  postIds: string[]
  onOpen: (postId: string) => void
  onLike: (postId: string) => void
  onFavorite: (postId: string) => void
  ensureVisible?: (index: number) => void
}) {
  const cardsRef = useRef(new Map<string, HTMLElement>())
  const focusedIdRef = useRef<string | null>(null)
  const postIdsRef = useRef(postIds)
  const handlersRef = useRef({ onOpen, onLike, onFavorite, ensureVisible })
  useLayoutEffect(() => {
    postIdsRef.current = postIds
    handlersRef.current = { onOpen, onLike, onFavorite, ensureVisible }
  })

  function registerCard(id: string, el: HTMLElement | null) {
    if (el) cardsRef.current.set(id, el)
    else cardsRef.current.delete(id)
  }

  useEffect(() => {
    function cardIdContaining(node: Node | null): string | null {
      if (!node) return null
      for (const [id, el] of cardsRef.current) {
        if (el.contains(node)) return id
      }
      return null
    }

    function onFocusIn(e: FocusEvent) {
      focusedIdRef.current = cardIdContaining(e.target as Node | null)
    }

    function focusedPostId(): string | null {
      const active = document.activeElement
      for (const [id, el] of cardsRef.current) {
        if (el === active) return id
      }
      return null
    }

    let pendingFrame: number | null = null

    function focusElement(el: HTMLElement) {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      el.focus({ preventScroll: true })
      // jsdom (unit tests) has no scrollIntoView implementation at all.
      el.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' })
    }

    function focusCard(id: string, index: number) {
      if (pendingFrame !== null) cancelAnimationFrame(pendingFrame)
      pendingFrame = null
      const el = cardsRef.current.get(id)
      if (el) return focusElement(el)
      const ensure = handlersRef.current.ensureVisible
      if (!ensure) return
      ensure(index)
      // The virtualizer mounts the card on its next render; wait a few frames.
      let tries = 0
      const waitForCard = () => {
        const mounted = cardsRef.current.get(id)
        if (mounted) {
          pendingFrame = null
          focusElement(mounted)
        } else if (++tries < 10) {
          pendingFrame = requestAnimationFrame(waitForCard)
        } else {
          pendingFrame = null
        }
      }
      pendingFrame = requestAnimationFrame(waitForCard)
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return

      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return

      if (document.querySelector('.modal-overlay')) return

      const ids = postIdsRef.current
      if (ids.length === 0) return

      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (key !== 'j' && key !== 'k' && key !== 'o' && key !== 'l' && key !== 'f' && e.key !== 'Enter') return

      const currentId = focusedPostId()
      const currentIndex = currentId ? ids.indexOf(currentId) : -1

      if (key === 'j') {
        e.preventDefault()
        const next = Math.min(currentIndex + 1, ids.length - 1)
        focusCard(ids[next], next)
      } else if (key === 'k') {
        if (currentIndex <= 0) return
        e.preventDefault()
        focusCard(ids[currentIndex - 1], currentIndex - 1)
      } else if ((key === 'o' || e.key === 'Enter') && currentId) {
        e.preventDefault()
        handlersRef.current.onOpen(currentId)
      } else if (key === 'l' && currentId) {
        e.preventDefault()
        handlersRef.current.onLike(currentId)
      } else if (key === 'f' && currentId) {
        e.preventDefault()
        handlersRef.current.onFavorite(currentId)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn)
      if (pendingFrame !== null) cancelAnimationFrame(pendingFrame)
    }
  }, [])

  // Index (in postIds) of the card holding focus, or -1. Stable identity.
  const getFocusedIndex = useCallback(
    () => (focusedIdRef.current ? postIdsRef.current.indexOf(focusedIdRef.current) : -1),
    []
  )

  return { registerCard, getFocusedIndex }
}
