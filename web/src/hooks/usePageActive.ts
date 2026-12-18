import { useEffect, useState } from 'react'

function pageIsActive() {
  return document.visibilityState === 'visible' && document.hasFocus()
}

export function usePageActive() {
  const [active, setActive] = useState(pageIsActive)

  useEffect(() => {
    const update = () => setActive(pageIsActive())
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  return active
}
