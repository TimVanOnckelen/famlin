import { act, render } from '@testing-library/react'
import { useState } from 'react'
import { useFeedKeyboardNav } from '@/hooks/useFeedKeyboardNav'

// Mimics the virtualized feed: only the cards listed in `mounted` are in the
// DOM, and ensureVisible "scrolls" by mounting the requested one.
function Harness({ ids, initiallyMounted }: { ids: string[]; initiallyMounted: string[] }) {
  const [mounted, setMounted] = useState(initiallyMounted)
  const { registerCard } = useFeedKeyboardNav({
    postIds: ids,
    onOpen: () => {},
    onLike: () => {},
    onFavorite: () => {},
    ensureVisible: (index) => setMounted((prev) => [...prev, ids[index]]),
  })
  return (
    <div>
      {ids
        .filter((id) => mounted.includes(id))
        .map((id) => (
          <div key={id} data-testid={id} tabIndex={0} ref={(el) => registerCard(id, el)} />
        ))}
    </div>
  )
}

function press(key: string) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
}

describe('useFeedKeyboardNav', () => {
  it('scrolls a card that is not mounted yet into view before focusing it', async () => {
    const { getByTestId } = render(<Harness ids={['a', 'b', 'c']} initiallyMounted={['a']} />)
    act(() => getByTestId('a').focus())

    await act(async () => {
      press('j')
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
    })

    expect(document.activeElement).toBe(getByTestId('b'))
  })

  it('moves straight to a card that is already mounted', () => {
    const { getByTestId } = render(<Harness ids={['a', 'b']} initiallyMounted={['a', 'b']} />)
    act(() => getByTestId('a').focus())
    act(() => press('j'))
    expect(document.activeElement).toBe(getByTestId('b'))
  })
})
