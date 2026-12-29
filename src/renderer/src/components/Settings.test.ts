import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Game, LibraryApi, LibrarySnapshot, StoreStatus } from '../../../shared/types'
import { Settings } from './Settings'
import { matches } from './SettingsParts'

const status = (over: Partial<StoreStatus>): StoreStatus => ({ store: 'steam', connection: 'connected', launcherInstalled: true, syncing: false, ...over })
const settings = { market: 'SE', language: 'en-us', hdrOffAfter: true, gameLengths: true }
const render = (...statuses: StoreStatus[]): string => renderWith({ statuses })
function renderWith(over: Partial<LibrarySnapshot>): string {
  const snapshot: LibrarySnapshot = { games: [], userData: {}, collections: [], statuses: [], settings, ...over }
  return renderToStaticMarkup(createElement(Settings, { api: {} as LibraryApi, snapshot, pending: new Set<string>(), now: 0, run: async () => true, theme: 'light', onChangelog: () => undefined, onUpdate: () => undefined }))
}

it('offers Disconnect while a key is saved, also when Steam rejected it', () => {
  expect(render(status({ connection: 'connected', accountName: 'Player' }))).toMatch(/Connected as Player.*Disconnect/s)
  expect(render(status({ connection: 'expired', accountName: 'Player' }))).toMatch(/no longer works.*Disconnect.*Add key/s)
  expect(render(status({ connection: 'disconnected' }))).not.toContain('Disconnect')
})
it('asks for the key in a password field and says what it is used for', () => {
  const html = render(status({ connection: 'disconnected' }))
  expect(html).toMatch(/<input type="password"/)
  expect(html).toMatch(/SteamID of the account that is signed in to Steam on this PC/)
  expect(html).toMatch(/stored encrypted on this PC, is sent only to Steam/)
})
it('has no sign-in for Epic or Game Pass', () => {
  const html = render(status({ store: 'epic', connection: 'not-required' }), status({ store: 'xbox', connection: 'not-required' }))
  expect(html).toContain('only as current as the launcher')
  expect(html).not.toMatch(/Disconnect|>Connect<|password/)
})

describe('Appearance', () => {
  const chosen = (html: string) => [...html.matchAll(/<input[^>]*>/g)].filter(([input]) => input.includes('type="radio"') && input.includes('checked')).map(([input]) => /value="(\w+)"/.exec(input)![1])
  it('comes first and says what is chosen, with Graphite until then', () => {
    expect(renderWith({}).indexOf('Appearance')).toBeLessThan(renderWith({}).indexOf('Stores'))
    expect(chosen(renderWith({}))).toEqual(['graphite', 'own', 'glow'])
    expect(chosen(renderWith({ settings: { ...settings, theme: 'system', accent: 'pink', coverEffect: 'off' } }))).toEqual(['system', 'pink', 'off'])
  })
  it('shows each theme in its own colours, and accents in the shade of the theme on screen', () => {
    const html = renderWith({ settings: { ...settings, accent: 'pink' } })
    expect(html).toContain('class="theme-picture" data-theme="ember" data-accent="pink"')
    expect(html).toContain('class="accent-dot" data-theme="light" data-accent="blue"')
  })
})

it('shows the cover animations on a cover from the library, but never on a hidden game', () => {
  const game = (id: string): Game => ({ id: `steam:${id}`, store: 'steam', storeGameId: id, title: id, access: 'owned', installed: false, coverUrl: `https://example.com/${id}.jpg` })
  const html = renderWith({ games: [game('1'), game('2')], userData: { 'steam:1': { hidden: true } } })
  expect(html).toContain('https://example.com/2.jpg')
  expect(html).not.toContain('https://example.com/1.jpg')
})

it('shows the tray switches, and those for Windows only in a copy that Windows can start', () => {
  const on = (html: string) => [...html.matchAll(/<input[^>]*role="switch"[^>]*>/g)].filter(([input]) => input.includes('checked')).map(([input]) => /id="(\w+)"/.exec(input)![1])
  expect(renderWith({})).not.toContain('Start with Windows')
  expect(on(renderWith({}))).toContain('closeToTray')
  expect(on(renderWith({}))).not.toContain('minimiseToTray')
  expect(on(renderWith({ startsWithWindows: false }))).not.toContain('startWithWindows')
  expect(on(renderWith({ startsWithWindows: true, settings: { ...settings, closeToTray: false } }))).toEqual(expect.arrayContaining(['startWithWindows', 'startInTray']))
  expect(on(renderWith({ settings: { ...settings, closeToTray: false } }))).not.toContain('closeToTray')
})

it('shows the version of the app', () => {
  expect(renderWith({ version: '1.2.3' })).toContain('version 1.2.3')
})

it('says what looking up lengths sends, and shows whether it is on', () => {
  const input = (html: string) => /<input[^>]*id="gameLengths"[^>]*>/.exec(html)?.[0]
  expect(renderWith({})).toContain('Steam gets only its own number for each game')
  expect(input(renderWith({}))).toContain('checked')
  expect(input(renderWith({ settings: { ...settings, gameLengths: false } }))).not.toContain('checked')
})

it('offers to delete counted hours only when there are any, and the switch is on unless turned off', () => {
  expect(renderWith({})).toMatch(/id="countPlaytime"[^>]*checked/)
  expect(renderWith({ settings: { ...settings, countPlaytime: false } })).not.toMatch(/id="countPlaytime"[^>]*checked/)
  expect(renderWith({ countedGames: 0 })).not.toContain('Delete counted hours')
  expect(renderWith({ countedGames: 1 })).toMatch(/counted for 1 game\..*Delete counted hours/s)
})

describe('HDR', () => {
  it('lists the games that use it, and only those', () => {
    const games = ['B', 'A', 'C'].map((title, i): Game => ({ id: `steam:${i}`, store: 'steam', storeGameId: String(i), title, installed: true, access: 'owned', addedAt: '2026-01-01T00:00:00Z' }))
    expect(renderWith({ games })).toContain('No games use HDR yet.')
    expect(renderWith({ games, userData: { 'steam:0': { hdr: true }, 'steam:1': { hdr: true }, 'steam:2': { favourite: true } } })).toMatch(/<dt>Games<\/dt><dd>A, B<\/dd>/)
    const html = renderWith({ games, userData: { 'steam:2': { hdr: false } }, collections: [{ name: 'Couch', hdr: true }, { name: 'Other' }] })
    expect(html).toMatch(/<dt>Collections<\/dt><dd>Couch<\/dd>.*<dt>Never for<\/dt><dd>C<\/dd>/)
  })
  it('says what is known about the main display, and nothing about support before that', () => {
    expect(renderWith({ hdr: { mainDisplay: 'off', turnedOn: false } })).toMatch(/HDR is off for your main monitor\.<\/p>/)
    expect(renderWith({ hdr: { mainDisplay: 'unsupported', turnedOn: false } })).toContain('does not support HDR')
    expect(renderWith({ hdr: { mainDisplay: 'on', turnedOn: true, problem: 'Not turned off.' } })).toMatch(/This app turned it on\..*role="alert">Not turned off\./s)
  })
})

describe('the categories', () => {
  const open = (html: string) => [...html.matchAll(/aria-expanded="(\w+)" aria-controls="(\w+)-body"/g)].filter(([, state]) => state === 'true').map(([, , id]) => id)
  it('are closed until the user opens them, and say how things stand', () => {
    const html = renderWith({ version: '1.2.3', statuses: [status({}), status({ store: 'epic', connection: 'not-required' })], settings: { ...settings, focusMode: true, hiddenStores: ['epic'] } })
    expect(open(html)).toEqual([])
    expect(html).toMatch(/1 of 2 on.*Focus mode on · HDR not used.*Counting.*Stays in the tray.*Version 1\.2\.3/s)
  })
  it('point at a store that needs the user', () => {
    expect(render(status({ connection: 'expired' }), status({ store: 'gog', lastError: 'No.' }))).toMatch(/category-summary warn">Steam, GOG need attention</)
  })
})

it('finds a setting by any of its words, in any order and without accents', () => {
  expect(matches('keys focus', 'Focus mode shortcut keybind keys')).toBe(true)
  expect(matches('Séries', 'series')).toBe(true)
  expect(matches('focus hdr', 'Focus mode')).toBe(false)
})
