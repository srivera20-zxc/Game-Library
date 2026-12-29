import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CONTENTS, DEFAULT_GROUPS, DEFAULT_LOOK, DEFAULT_OVERLAY, paintTitles, showOnly } from '../../../shared/overlay'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { OverlayEditor } from './OverlayEditor'

const page = (overlay = DEFAULT_OVERLAY, folds?: Record<string, boolean>) => {
  const snapshot = { settings: { overlay } } as LibrarySnapshot
  return renderToStaticMarkup(createElement(OverlayEditor, { api: {} as LibraryApi, snapshot, run: async () => true, folds }))
}
const open = (html: string) => [...html.matchAll(/aria-expanded="true" aria-controls="(\w+)-body"/g)].map(([, id]) => id)

it('opens only the numbers at first, and then what the user left open', () => {
  expect(open(page())).toEqual(['numbers'])
  expect(open(page(DEFAULT_OVERLAY, { 'overlay:numbers': false, 'overlay:look': true }))).toEqual(['look'])
})
it('makes every title and number in the preview a button with a name of its own, and one stop for Tab', () => {
  const html = page({ ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_GROUPS, CONTENTS.Everything!) })
  const buttons = html.match(/<span[^>]*role="button"[^>]*>/g)!
  const names = buttons.map((button) => /aria-label="([^"]*): go to its setting"/.exec(button)?.[1])
  // The time has no title.
  expect(names).toHaveLength(6 + 19)
  expect(new Set(names).size).toBe(names.length)
  expect(names).toEqual(expect.arrayContaining(['Graphics card group', 'GPU temperature', 'CPU temperature', '1% low', 'PC latency', 'Session playtime']))
  expect(buttons.filter((button) => button.includes('tabindex="0"'))).toHaveLength(1)
})
it('says in one line how each part stands', () => {
  expect(page({ ...DEFAULT_OVERLAY, spot: 'bottomRight' })).toMatch(/FPS · LAT · GPU · CPU · RAM<.*13 px · background 60%<.*Bottom right<.*None yet<.*Ctrl \+ Shift \+ F9</s)
})
it('marks the set of numbers in use, and which groups show', () => {
  const html = page({ ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_GROUPS, CONTENTS['FPS only']!) })
  expect(html).toMatch(/aria-pressed="true"><span>FPS only/)
  expect(html).toMatch(/aria-label="Show Frame rate"[^>]*checked/)
  expect(html).not.toMatch(/aria-label="Show Memory"[^>]*checked/)
})
it('marks the style and the colours in use, and none once a detail differs', () => {
  const marked = (overlay = DEFAULT_OVERLAY) => [...page(overlay).matchAll(/class="ov-look" aria-pressed="true">.*?<span>([^<]+)<\/span><\/button>/g)].map(([, name]) => name)
  expect(marked()).toEqual(['Glass', 'By group'])
  expect(marked({ ...DEFAULT_OVERLAY, groups: paintTitles(DEFAULT_GROUPS, false), look: { ...DEFAULT_LOOK, size: 20, opacity: 100, radius: 0 } })).toEqual(['Solid', 'All white'])
  expect(marked({ ...DEFAULT_OVERLAY, look: { ...DEFAULT_LOOK, opacity: 61, text: '#ff0000' } })).toEqual([])
})
