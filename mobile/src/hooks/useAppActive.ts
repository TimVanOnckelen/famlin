import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

function isActive(state: string | null | undefined) {
  return state !== 'background' && state !== 'inactive'
}

export function useAppActive() {
  const [active, setActive] = useState(isActive(AppState.currentState))

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setActive(isActive(state))
    })
    return () => subscription.remove()
  }, [])

  return active
}
