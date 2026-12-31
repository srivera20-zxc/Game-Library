import { expect, it } from 'vitest'
import { DEFAULT_PREFS, parsePrefs } from './prefs'
import { moveTab, parseTabs, placeAt, placeOfKey, TAB_IDS, tabsToSave } from './tabs'

const USUAL = [...TAB_IDS]

it('keeps the order of the user after a restart', () => {
  const order = moveTab(USUAL, 'saves', 1)
  expect(order).toEqual(['library', 'saves', 'deals', 'storage', 'mods', 'emulators', 'overlay'])
  expect(parsePrefs(JSON.stringify({ ...DEFAULT_PREFS, tabs: tabsToSave(order) })).tabs).toEqual(order)
  expect(moveTab(order, 'saves', 5)).toEqual(USUAL)
})

it('saves nothing for the usual order', () => {
  expect(tabsToSave(USUAL)).toBeUndefined()
  expect(parsePrefs('{}').tabs).toBeUndefined()
  expect(parsePrefs(JSON.stringify({ tabs: USUAL })).tabs).toBeUndefined()
  expect(parsePrefs('{"tabs":"deals"}').tabs).toBeUndefined()
})

it('puts a tab that came later behind the one that it usually follows', () => {
  expect(parseTabs(['overlay', 'deals', 'library', 'emulators', 'saves', 'storage'])).toEqual(['overlay', 'deals', 'library', 'emulators', 'saves', 'storage', 'mods'])
  expect(parseTabs(['saves', 'deals'])).toEqual(['library', 'saves', 'overlay', 'deals', 'storage', 'mods', 'emulators'])
})

it('leaves out what is not a tab, and what is there twice', () => {
  expect(parseTabs(['overlay', 'gone', 7, 'overlay', ...USUAL])).toEqual(['overlay', ...USUAL.slice(0, -1)])
})

it('reads Ctrl and a digit from the row and the number pad', () => {
  const press = (code: string, held = {}) => placeOfKey({ code, ctrlKey: true, altKey: false, metaKey: false, ...held })
  expect(['Digit1', 'Digit8', 'Numpad3', 'Digit9'].map((code) => press(code))).toEqual([0, 7, 2, 8])
  // Ctrl+0 is the size of the page.
  expect(['Digit0', 'Numpad0', 'KeyA', 'F1', 'NumpadAdd'].map((code) => press(code))).toEqual([undefined, undefined, undefined, undefined, undefined])
  expect(press('Digit2', { ctrlKey: false })).toBeUndefined()
  // AltGr+2 is @ on many keyboards.
  expect(press('Digit2', { altKey: true })).toBeUndefined()
})

it('finds the place under the pointer', () => {
  expect([0, 60, 160, 900].map((x) => placeAt(x, [50, 150, 250]))).toEqual([0, 1, 2, 3])
})
