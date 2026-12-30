import { describe, expect, it } from 'vitest'
import type { EmulatedGame, Emulator, EmulatorsState } from '../../shared/emulators'
import type { Game } from '../../shared/types'
import { collectionMembers } from '../../shared/collections'
import { haveGames } from './deals'
import { ALL_GAMES, countPlayed, findProblems, gameChoices, needText, showGames, standingOf, systemsInUse, systemsText } from './emulators'
import { storeLabel } from './format'
import { makeRoom } from './storage'

const emulator = (id: string, systems: string[], more: Partial<Emulator> = {}): Emulator => ({ id, name: id, file: `${id}.exe`, folder: 'D:\\E', systems, needs: [], ...more })
const game = (title: string, system: string, more: Partial<EmulatedGame> = {}): EmulatedGame => ({ id: `other:emu-${title}`, title, system, folder: 'f', file: `${title}.iso`, path: `D:\\G\\${title}.iso`, bytes: 10, addedAt: 1, ...more })
const state = (more: Partial<EmulatorsState>): EmulatorsState => ({ emulators: [], folders: [], games: [], systems: [], plays: {}, suggested: [], ...more })
const inLibrary = (title: string, more: Partial<Game> = {}): Game => ({ id: `other:emu-${title}`, store: 'emulator', storeGameId: `emu-${title}`, title, system: 'PlayStation 2', access: 'local', installed: true, kind: 'game', ...more })

describe('problems', () => {
  it('has none when all is well', () => {
    expect(findProblems(state({ emulators: [emulator('a', ['ps2'])], games: [game('One', 'ps2')] }))).toEqual([])
  })

  it('says what keeps games from starting, and nothing about emulators that no game needs', () => {
    const missing = { system: 'ps2', state: 'missing' as const, files: [] }
    const all = findProblems(state({
      emulators: [emulator('used', ['ps2'], { needs: [missing], files: { path: 'D:\\E\\bios' } }), emulator('unused', ['ps1'], { needs: [{ ...missing, system: 'ps1' }] }), emulator('away', ['gba'], { problem: 'gone' }), emulator('empty', [], { problem: 'cores' })],
      folders: [{ id: 'f', path: 'E:\\Games', system: 'ps2', watch: true, problem: 'gone' }, { id: 'g', path: 'D:\\Mix', system: 'mixed', watch: true, unsure: 2, cut: true }],
      games: [game('One', 'ps2'), game('Two', 'snes', { empty: true }), game('Out', 'nes', { leftOut: true })]
    }))
    expect(all.map(({ key }) => key)).toEqual(['lost:snes', 'need:used:ps2', 'gone:away', 'cores:empty', 'folder:f', 'unsure:g', 'cut:g', 'empty:other:emu-Two'])
    expect(all[1]!.text).toContain('D:\\E\\bios')
    expect(all.filter(({ mild }) => mild)).toHaveLength(2)
  })

  it('does not call an emulator broken for a file that it can do without', () => {
    expect([standingOf(emulator('a', ['ps1'], { needs: [{ system: 'ps1', state: 'optional', files: [] }] })), standingOf(emulator('a', ['ps1'], { needs: [{ system: 'ps1', state: 'wrong', files: [] }] })), standingOf(emulator('a', [], { problem: 'gone' }))]).toEqual(['ready', 'needs', 'gone'])
    expect(needText({ system: 'ps1', state: 'missing', files: [{ name: 'a.bin', state: 'missing' }, { name: 'b.bin', state: 'missing' }] }, 'D:\\bios')).toBe('Missing. It looks for a.bin or b.bin in D:\\bios')
  })
})

describe('the list of games', () => {
  const all = state({
    emulators: [emulator('a', ['ps2', 'snes']), emulator('b', ['snes'])], plays: { snes: 'b' },
    games: [game('Beta', 'ps2', { region: 'USA, Europe', languages: ['En'], bytes: 3 }), game('Älpha', 'snes', { region: 'Japan', bytes: 9, languages: ['Ja'] }), game('Gamma', 'gba', { bytes: 5 }), game('Delta', 'ps2', { leftOut: true })]
  })
  const show = (patch: Partial<typeof ALL_GAMES>) => showGames(all, { ...ALL_GAMES, ...patch }, new Map([['other:emu-Beta', inLibrary('Beta', { playtimeMinutes: 60 })]]), { 'other:emu-Gamma': { favourite: true } }).map(({ title }) => title)

  it('filters and sorts', () => {
    expect(show({})).toEqual(['Älpha', 'Beta', 'Gamma'])
    expect(show({ descending: true })).toEqual(['Gamma', 'Beta', 'Älpha'])
    expect(show({ sort: 'size', descending: true })).toEqual(['Älpha', 'Gamma', 'Beta'])
    expect(show({ sort: 'playtime', descending: true })[0]).toBe('Beta')
    expect([show({ search: 'super nintendo' }), show({ region: 'Europe' }), show({ language: 'Ja' }), show({ system: 'gba' }), show({ show: 'favourites' }), show({ show: 'out' }), show({ show: 'lost' })]).toEqual([['Älpha'], ['Beta'], ['Älpha'], ['Gamma'], ['Gamma'], ['Delta'], ['Gamma']])
    expect(gameChoices(all.games, 'region')).toEqual([['Europe', 1], ['Japan', 1], ['USA', 1]])
  })

  it('counts games for the emulator that starts them', () => {
    expect([...countPlayed(all)]).toEqual([['a', 1], ['b', 1]])
    expect(systemsInUse(all)).toEqual(['gba', 'ps2', 'snes'])
    expect(systemsText(all, ['nes', 'snes', 'gba', 'gb', 'gbc'], 2)).toBe('NES, Super Nintendo and 3 more')
  })
})

describe('the rest of the app', () => {
  const one = inLibrary('Example', { sizeBytes: 5e9, lastPlayedAt: '2020-01-01T00:00:00Z', playtimeMinutes: 10 })

  it('names the console, and does not take a console game for one that a store sells', () => {
    expect(storeLabel(one)).toBe('PlayStation 2')
    expect(haveGames({ games: [one], userData: {}, settings: { market: 'US', language: 'en-us', gameLengths: true } as never })({ title: 'Example' })).toBeUndefined()
  })

  it('puts them into collections by store, and never asks to uninstall them', () => {
    const collection = { name: 'Consoles', automatic: { match: 'all' as const, rules: [{ field: 'store' as const, anyOf: ['emulator' as const] }] } }
    expect([...collectionMembers([collection], [one], {}, Date.now()).get('Consoles')!]).toEqual([one.id])
    expect(JSON.stringify(makeRoom([{ game: one, stored: { letter: 'D', bytes: 5e9 } }], { [one.id]: { finished: true } }, new Set(), 'D', 1e9, Date.now()))).not.toContain(one.id)
  })
})
