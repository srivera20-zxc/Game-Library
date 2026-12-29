import { DEFAULT_OVERLAY, isLayoutId, isSame, layoutOf, parseLayoutConfig, type LayoutConfig } from '../../shared/overlay'
import type { Settings } from '../../shared/types'
import type { History } from './history'

/** The look on the overlay page. Games and saved layouts get it only from Save. */
export interface Draft {
  look: LayoutConfig
  /** The id of the layout that Save changes too. Missing: only the overlay in use. */
  layout?: string | undefined
}

type Saved = Pick<Settings, 'overlay' | 'overlayLayouts' | 'overlayLayout'>

/** The overlay in use. It belongs to a layout only while the two are the same, because older settings do not say which one it was. */
export function savedDraft({ overlay = DEFAULT_OVERLAY, overlayLayouts = [], overlayLayout }: Saved): Draft {
  const look = layoutOf(overlay)
  const same = overlayLayouts.filter(({ config }) => isSame(config, look))
  return { look, layout: (same.find(({ id }) => id === overlayLayout) ?? same[0])?.id }
}

export const isUnsaved = ({ look }: Draft, { overlay = DEFAULT_OVERLAY }: Saved): boolean => !isSame(look, layoutOf(overlay))

/** What changes in the settings. The shortcut and the other switches stay as they are saved. */
export function saveDraft({ overlay = DEFAULT_OVERLAY, overlayLayouts = [] }: Saved, { look, layout }: Draft): Partial<Settings> {
  return {
    overlay: { ...overlay, ...look },
    ...(layout !== undefined && overlayLayouts.some(({ id }) => id === layout) && {
      overlayLayouts: overlayLayouts.map((one) => (one.id === layout ? { ...one, config: look } : one)),
      overlayLayout: layout
    })
  }
}

/** After this, going back and saving changes the layout `to`, and never `from`. */
export function moveDrafts({ past, now, future, ...rest }: History<Draft>, from: string | undefined, to: string | undefined): History<Draft> {
  const move = (draft: Draft): Draft => (draft.layout === from ? { ...draft, layout: to } : draft)
  return { ...rest, past: past.map(move), now: move(now), future: future.map(move) }
}

const KEY = 'game-library.overlay-draft'

/** For the next visit, when the app ends without a question. */
export function keepDraft(draft: Draft | undefined): void {
  if (draft) localStorage.setItem(KEY, JSON.stringify(draft))
  else localStorage.removeItem(KEY)
}

function keptDraft(): Draft | undefined {
  try {
    const { look, layout } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    const parsed = parseLayoutConfig(look)
    return parsed && { look: parsed, layout: isLayoutId(layout) ? layout : undefined }
  } catch {
    return undefined
  }
}

/** The page starts with what is saved, or with the draft that the app ended with. */
export function openDrafts(settings: Saved): History<Draft> {
  const saved = savedDraft(settings)
  const kept = keptDraft()
  return kept && isUnsaved(kept, settings) ? { past: [saved], now: kept, future: [] } : { past: [], now: saved, future: [] }
}
