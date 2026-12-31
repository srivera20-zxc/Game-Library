import { useCallback, useEffect, useRef, useState } from 'react'
import type { LibraryApi, LibrarySnapshot, Result } from '../../shared/types'

export type LibraryState =
  | { phase: 'loading' }
  | { phase: 'failed'; error: string }
  | { phase: 'ready'; snapshot: LibrarySnapshot }

export function useLibrary(api: LibraryApi): [LibraryState, () => void] {
  const [state, setState] = useState<LibraryState>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    let pushed = false
    const unsubscribe = api.onSnapshot((snapshot) => {
      pushed = true
      setState({ phase: 'ready', snapshot })
    })
    api.getSnapshot().then(
      // A pushed snapshot is newer than the one asked for at startup.
      (snapshot) => live && !pushed && setState({ phase: 'ready', snapshot }),
      (error: unknown) => live && !pushed && setState({ phase: 'failed', error: messageOf(error) })
    )
    return () => {
      live = false
      unsubscribe()
    }
  }, [api, attempt])

  const retry = useCallback(() => {
    setState({ phase: 'loading' })
    setAttempt((n) => n + 1)
  }, [])
  return [state, retry]
}

export interface ToastAction {
  label: string
  onSelect: () => void
}

export interface Toast {
  id: number
  kind: 'error' | 'info'
  text: string
  actions?: ToastAction[]
  /** Its Undo takes back the last request with this key, so it goes away with the next one. */
  undoes?: string
}

export type Success = string | Pick<Toast, 'text' | 'actions'>

/** Runs a request, tracks that it is in progress, and reports a failure on screen. */
export type Run = (key: string, request: () => Promise<Result & { actions?: ToastAction[] }>, success?: Success) => Promise<boolean>

export function useRequests() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const active = useRef(new Set<string>())
  const nextId = useRef(0)

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((toast) => toast.id !== id)), [])

  const run = useCallback<Run>(
    async (key, request, success) => {
      if (active.current.has(key)) return false
      setToasts((all) => (all.some(({ undoes }) => undoes === key) ? all.filter(({ undoes }) => undoes !== key) : all))
      const show = (kind: Toast['kind'], text: string, actions?: ToastAction[], undoes?: string) => {
        const id = nextId.current++
        // An Undo belongs to one change, so two of those stay even when they read the same.
        setToasts((all) => [...all.filter((toast) => toast.actions || toast.text !== text), { id, kind, text, actions, ...(undoes && { undoes }) }].slice(-3))
        if (kind === 'info') setTimeout(() => dismiss(id), actions ? 12_000 : 5000)
      }
      active.current.add(key)
      setPending(new Set(active.current))
      try {
        const result = await request()
        if (!result.ok) show('error', result.error)
        else if (result.note) show('info', [typeof success === 'string' ? success : success?.text, result.note].filter(Boolean).join(' '), result.actions, result.actions && key)
        else if (typeof success === 'string') show('info', success)
        else if (success) show('info', success.text, success.actions)
        return result.ok
      } catch (error) {
        show('error', messageOf(error))
        return false
      } finally {
        active.current.delete(key)
        setPending(new Set(active.current))
      }
    },
    [dismiss]
  )
  return { toasts, dismiss, pending, run }
}

/** Electron wraps errors from the main process in its own prefix. */
function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : ''
  return text.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '') || 'Something went wrong. Try again.'
}
