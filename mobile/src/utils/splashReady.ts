// One-shot "the app has drawn its first real screen" signal for the animated
// splash (components/AnimatedSplash). App.tsx calls markAppReady() once it is
// past its fonts/auth/brand loading gate; BrandedRoot listens so the splash
// covers that gate instead of a bare spinner. Module state, not a store: it
// fires once per cold start and must be importable before App is required.
let ready = false
const listeners = new Set<() => void>()

export function markAppReady(): void {
  if (ready) return
  ready = true
  listeners.forEach((listener) => listener())
  listeners.clear()
}

export function isAppReady(): boolean {
  return ready
}

/** Calls `listener` once the app is ready (immediately if it already is). */
export function onAppReady(listener: () => void): () => void {
  if (ready) {
    listener()
    return () => {}
  }
  listeners.add(listener)
  return () => listeners.delete(listener)
}
