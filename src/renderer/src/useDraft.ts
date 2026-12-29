import { useEffect, useRef, useState, type RefObject } from 'react'
import { freeLayoutName, LAYOUT_LIMITS, layoutOf, type LayoutConfig, type OverlayLayout } from '../../shared/overlay'
import type { LibraryApi, Settings } from '../../shared/types'
import { isUnsaved, keepDraft, moveDrafts, openDrafts, saveDraft, savedDraft, type Draft } from './draft'
import { record, type History } from './history'
import type { Run, Success } from './useLibrary'

export const LAYOUTS_FULL = `You can keep ${LAYOUT_LIMITS.count} layouts. Delete one to add another.`

/** Changes the saved settings from what they are by then. */
export type Write = (next: (now: Settings) => Partial<Settings>, success?: Success) => Promise<boolean>

let writes = 0
let lastWrite: Promise<unknown> = Promise.resolve()

/** One after another, so that none puts back what another has just changed. An Undo can come after the page has closed. */
const writer = (api: LibraryApi, run: Run): Write => (next, success) => run(`overlay:${writes++}`, () => {
  const turn = lastWrite.then(async () => {
    const patch = next((await api.getSnapshot()).settings)
    return (patch.overlayLayouts?.length ?? 0) > LAYOUT_LIMITS.count ? { ok: false as const, error: LAYOUTS_FULL } : api.updateSettings(patch)
  })
  lastWrite = turn.catch(() => undefined)
  return turn
}, success)

/** The look that the page edits, apart from the saved one until Save. `gesture`: counts presses, so that a whole drag is one step. */
export function useDraft(api: LibraryApi, settings: Settings, run: Run, gesture: RefObject<number>) {
  const [history, setHistory] = useState(() => openDrafts(settings))
  const draft = history.now
  const unsaved = isUnsaved(draft, settings)
  const layout = settings.overlayLayouts?.find(({ id }) => id === draft.layout)
  const write = writer(api, run)

  const put = (next: (now: Draft) => Draft) => {
    const press = gesture.current
    setHistory((all) => record(all, next(all.now), press))
  }

  // The app can end at any time after its window has gone.
  const latest = useRef<Draft>(undefined)
  latest.current = unsaved ? draft : undefined
  useEffect(() => { if (!unsaved) keepDraft(undefined) }, [unsaved])
  useEffect(() => {
    const listening = new AbortController()
    const { signal } = listening
    document.addEventListener('visibilitychange', () => { if (document.hidden) keepDraft(latest.current) }, { signal })
    window.addEventListener('pagehide', () => keepDraft(latest.current), { signal })
    return () => {
      listening.abort()
      keepDraft(undefined)
    }
  }, [])

  return {
    history,
    /** What is on the page now. */
    look: draft.look,
    /** The one that Save changes. */
    layout,
    unsaved,
    write,
    change: (patch: Partial<LayoutConfig>) => put(({ look, ...rest }) => ({ ...rest, look: layoutOf({ ...look, ...patch }) })),
    step: (next: History<Draft> | undefined) => { if (next) setHistory(next) },
    /** Can be undone. */
    discard: () => put(() => savedDraft(settings)),
    async save(): Promise<boolean> {
      if (unsaved && !(await write((now) => saveDraft(now, draft)))) return false
      // Bringing a deleted layout back must not tie it to what was saved without it.
      if (!layout) setHistory((all) => moveDrafts(all, draft.layout, undefined))
      return true
    },
    async saveAs(name: string): Promise<void> {
      const id = crypto.randomUUID()
      const saved = await write((now) => {
        const { overlayLayouts = [] } = now
        return saveDraft({ ...now, overlayLayouts: [...overlayLayouts, { id, name: freeLayoutName(name, overlayLayouts), config: draft.look }] }, { look: draft.look, layout: id })
      })
      if (saved) setHistory((all) => moveDrafts(all, draft.layout, id))
    },
    /** Puts a saved layout in use at once. */
    async use({ id, config }: OverlayLayout): Promise<void> {
      const next: Draft = { look: config, layout: id }
      if (await write((now) => saveDraft(now, next))) put(() => next)
    }
  }
}
