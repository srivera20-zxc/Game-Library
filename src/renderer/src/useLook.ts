import { useLayoutEffect, useSyncExternalStore } from 'react'
import { lookFor, type Look } from '../../shared/themes'
import type { Settings } from '../../shared/types'

const dark = window.matchMedia('(prefers-color-scheme: dark)')
const subscribe = (listener: () => void) => {
  dark.addEventListener('change', listener)
  return () => dark.removeEventListener('change', listener)
}

/** Shows the chosen theme and accent. The main process has already put them in the page, for the first picture. */
export function useLook(settings: Settings): Look {
  const windowsIsDark = useSyncExternalStore(subscribe, () => dark.matches)
  const { theme, accent } = lookFor(settings, windowsIsDark)
  useLayoutEffect(() => {
    Object.assign(document.documentElement.dataset, { theme, accent })
  }, [theme, accent])
  return { theme, accent }
}
