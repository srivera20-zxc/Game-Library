import { expect, it } from 'vitest'
import { DEFAULT_PREFS, parsePrefs } from './prefs'
import { moveTab, parseTabs, placeAt, TAB_IDS, tabsToSave } from './tabs'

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

it('finds the place under the pointer', () => {
  expect([0, 60, 160, 900].map((x) => placeAt(x, [50, 150, 250]))).toEqual([0, 1, 2, 3])
})
