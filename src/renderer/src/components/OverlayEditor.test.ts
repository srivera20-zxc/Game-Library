import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CONTENTS, DEFAULT_GROUPS, DEFAULT_OVERLAY, showOnly } from '../../../shared/overlay'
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
it('says in one line how each part stands', () => {
  expect(page({ ...DEFAULT_OVERLAY, spot: 'bottomRight' })).toMatch(/FPS · LAT · GPU · CPU · RAM<.*13 px · background 60%<.*Bottom right<.*None yet<.*Ctrl \+ Shift \+ F9</s)
})
it('marks the set of numbers in use, and which groups show', () => {
  const html = page({ ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_GROUPS, CONTENTS['FPS only']!) })
  expect(html).toMatch(/aria-pressed="true"><span>FPS only/)
  expect(html).toMatch(/aria-label="Show Frame rate"[^>]*checked/)
  expect(html).not.toMatch(/aria-label="Show Memory"[^>]*checked/)
})
