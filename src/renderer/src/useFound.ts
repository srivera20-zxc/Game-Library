import { useCallback, useEffect, useRef, useState } from 'react'
import type { DealPage, DealQuery, Deal, Found, Shop } from '../../shared/deals'
import type { LibraryApi } from '../../shared/types'

const NO_ANSWER = { ok: false, error: 'Something went wrong. Try again.' } as const

/** Asks again when `key` changes. Without a key it asks nothing. */
export function useFound<T>(key: string | undefined, ask: () => Promise<Found<T>>): { found?: Found<T>; retry: () => void } {
  const [state, setState] = useState<{ key: string; found: Found<T> }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (key === undefined) return
    let current = true
    void ask().catch(() => NO_ANSWER).then((found) => current && setState({ key, found }))
    return () => {
      current = false
    }
  }, [key, attempt])
  const retry = useCallback(() => {
    setState(undefined)
    setAttempt((n) => n + 1)
  }, [])
  return { retry, ...(state && state.key === key && { found: state.found }) }
}

/** The text a moment after the last key, so that not every letter is a request. */
export function useSettled(text: string, ms = 450): string {
  const [settled, setSettled] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), ms)
    return () => clearTimeout(timer)
  }, [text, ms])
  return settled
}

export interface FoundDeals {
  deals: Deal[]
  shops: Shop[]
  at?: number
  old?: string
  error?: string
  loading: boolean
  instead?: string
  /** Missing at the end. */
  more?: () => void
  retry: () => void
}

/** The deals for a query, page after page. */
export function useDeals(api: Pick<LibraryApi, 'findDeals'>, query: Omit<DealQuery, 'page'>): FoundDeals {
  const key = JSON.stringify(query)
  const [state, setState] = useState<{ key: string; pages: DealPage[]; at?: number; old?: string; error?: string; loading: boolean }>({ key, pages: [], loading: true })
  const shops = useRef<Shop[]>([])
  const latest = useRef(key)
  latest.current = key
  const load = async (page: number, before: DealPage[]) => {
    setState((now) => ({ ...now, key, pages: before, loading: true, error: undefined }))
    const found = await api.findDeals({ ...query, page }).catch(() => NO_ANSWER)
    if (latest.current !== key) return
    if (!found.ok) return setState({ key, pages: before, loading: false, error: found.error })
    shops.current = found.data.shops
    setState({ key, pages: [...before, found.data], loading: false, at: found.at, old: found.old })
  }
  useEffect(() => void load(0, []), [key])
  const { pages, ...rest } = state.key === key ? state : { pages: [], loading: true }
  const next = pages.at(-1)?.next
  return {
    ...rest,
    deals: pages.flatMap(({ deals }) => deals),
    shops: shops.current,
    instead: pages[0]?.instead,
    retry: () => void load(next ?? 0, pages),
    ...(next !== undefined && { more: () => void load(next, pages) })
  }
}
