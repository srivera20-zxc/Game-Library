import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OVERLAY, layoutOf, type LayoutConfig, type OverlayLayout } from '../../shared/overlay'
import type { Settings } from '../../shared/types'
import { isUnsaved, keepDraft, moveDrafts, openDrafts, saveDraft, savedDraft, type Draft } from './draft'
import { record, undo } from './history'

const look = (marginX: number): LayoutConfig => ({ ...layoutOf(DEFAULT_OVERLAY), marginX })
const layout = (id: string, marginX: number): OverlayLayout => ({ id, name: id.toUpperCase(), config: look(marginX) })
/** The overlay in use has the look of layout a. */
const settings = (more: Partial<Settings> = {}): Settings => ({ market: 'US', language: 'en-us', hdrOffAfter: true, gameLengths: true, overlay: { ...DEFAULT_OVERLAY, ...look(1) }, overlayLayouts: [layout('a', 1), layout('b', 2)], ...more })
const after = (from: Settings, draft: Draft): Settings => ({ ...from, ...saveDraft(from, draft) })

let kept: Record<string, string>
beforeEach(() => {
  kept = {}
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => { kept[key] = value }, removeItem: (key: string) => { delete kept[key] } })
})

describe('the layout in use', () => {
  it('is the one that looks like the overlay', () => {
    expect(savedDraft(settings())).toEqual({ look: look(1), layout: 'a' })
    expect(savedDraft(settings({ overlay: { ...DEFAULT_OVERLAY, ...look(9) } })).layout).toBeUndefined()
  })
  it('is the remembered one of two that look the same, and never one that looks different', () => {
    const twins = [layout('a', 1), layout('twin', 1), layout('b', 2)]
    expect(savedDraft(settings({ overlayLayouts: twins, overlayLayout: 'twin' })).layout).toBe('twin')
    expect(savedDraft(settings({ overlayLayouts: twins, overlayLayout: 'b' })).layout).toBe('a')
    expect(savedDraft(settings({ overlayLayouts: twins, overlayLayout: 'gone' })).layout).toBe('a')
  })
  it('is none before the user has saved anything', () => {
    const { overlay: _overlay, overlayLayouts: _layouts, ...fresh } = settings()
    expect(savedDraft(fresh)).toEqual({ look: layoutOf(DEFAULT_OVERLAY), layout: undefined })
    expect(isUnsaved(savedDraft(fresh), fresh)).toBe(false)
  })
})

describe('a draft', () => {
  it('is unsaved until it is changed back', () => {
    expect(isUnsaved({ look: look(5), layout: 'a' }, settings())).toBe(true)
    expect(isUnsaved({ look: look(1), layout: 'a' }, settings())).toBe(false)
  })
  it('changes the overlay in use and its own layout, and no other', () => {
    const now = after(settings(), { look: look(5), layout: 'a' })
    expect(now.overlay).toEqual({ ...DEFAULT_OVERLAY, ...look(5) })
    expect(now.overlayLayouts).toEqual([layout('a', 5), layout('b', 2)])
    expect(savedDraft(now)).toEqual({ look: look(5), layout: 'a' })
  })
  it('changes only the overlay without a layout, or when the layout is gone', () => {
    for (const layout of [undefined, 'gone']) expect(saveDraft(settings(), { look: look(5), layout })).toEqual({ overlay: { ...DEFAULT_OVERLAY, ...look(5) } })
  })
  it('keeps the shortcut and the switches that were changed in the meantime', () => {
    const switched = settings({ overlay: { ...DEFAULT_OVERLAY, ...look(1), shortcut: 'Alt+P', enabled: false, windowed: true } })
    expect(after(switched, { look: look(5), layout: 'a' }).overlay).toEqual({ ...DEFAULT_OVERLAY, ...look(5), shortcut: 'Alt+P', enabled: false, windowed: true })
  })
  it('leaves the old layout alone once it is saved as a new one, also after undo', () => {
    const drafts = record({ past: [], now: savedDraft(settings()), future: [] }, { look: look(5), layout: 'a' }, 1)
    const added = settings({ overlayLayouts: [...settings().overlayLayouts!, layout('new', 5)] })
    const saved = after(added, { look: look(5), layout: 'new' })
    const back = undo(moveDrafts(drafts, 'a', 'new'))!.now
    expect(back).toEqual({ look: look(1), layout: 'new' })
    expect(after(saved, back).overlayLayouts).toEqual([layout('a', 1), layout('b', 2), layout('new', 1)])
  })
  it('goes back to its own layout when the use of another one is undone', () => {
    const drafts = record({ past: [], now: savedDraft(settings()), future: [] }, { look: look(2), layout: 'b' }, 1)
    const used = after(settings(), drafts.now)
    expect(used.overlayLayouts).toEqual(settings().overlayLayouts)
    const back = undo(drafts)!.now
    expect(isUnsaved(back, used)).toBe(true)
    expect(after(used, back).overlayLayouts).toEqual(settings().overlayLayouts)
  })
})

describe('a draft that the app ended with', () => {
  it('is there on the next visit, one step after what is saved', () => {
    keepDraft({ look: look(5), layout: 'a' })
    expect(openDrafts(settings())).toEqual({ past: [{ look: look(1), layout: 'a' }], now: { look: look(5), layout: 'a' }, future: [] })
    keepDraft(undefined)
    expect(openDrafts(settings())).toEqual({ past: [], now: { look: look(1), layout: 'a' }, future: [] })
  })
  it('counts for nothing when it is saved by now, or damaged', () => {
    keepDraft({ look: look(1), layout: 'a' })
    expect(openDrafts(settings()).past).toEqual([])
    for (const damaged of ['{', 'null', '{"look":{"spot":"moon"}}']) {
      for (const key of Object.keys(kept)) kept[key] = damaged
      expect(openDrafts(settings()).past).toEqual([])
    }
  })
})
