import { describe, expect, it } from 'vitest'
import { automationChoices, automationFor, fillPlaceholders, joinLine, sayWhy, splitLine, usualChoices } from './automations'
import type { Collection, Game } from './types'

const NOW = Date.parse('2026-06-01T00:00:00Z')
const game = (id: string, more: Partial<Game> = {}): Game => ({ id: `steam:${id}`, store: 'steam', storeGameId: id, title: id, access: 'owned', installed: true, ...more })
const A = 'aaaaaaaaaaaa'

describe('whether a game has an automation', () => {
  const collections: Collection[] = [
    { name: 'Installed', automatic: { match: 'all', rules: [{ field: 'installed', is: true }] }, automations: [A] },
    { name: 'Mine', automations: [A] },
    { name: 'Other' }
  ]
  it('is its own choice first, then all games, then its collections', () => {
    const one = game('1', { installed: false })
    expect(automationFor({ id: A }, one, collections, undefined, NOW)).toEqual({ on: false })
    expect(automationFor({ id: A }, one, collections, { collections: ['Mine'] }, NOW)).toEqual({ on: true, from: 'collection', collection: 'Mine' })
    expect(automationFor({ id: A }, one, collections, { collections: ['Mine'], automations: { [A]: false } }, NOW)).toEqual({ on: false, from: 'own' })
    expect(automationFor({ id: A, all: true }, one, collections, undefined, NOW)).toEqual({ on: true, from: 'all' })
    expect(automationFor({ id: A, all: true }, one, collections, { automations: { [A]: false } }, NOW)).toEqual({ on: false, from: 'own' })
    expect(automationFor({ id: 'bbbbbbbbbbbb' }, game('1'), collections, undefined, NOW)).toEqual({ on: false })
    expect(usualChoices({ id: A }, [game('1')], collections, { 'steam:1': { automations: { [A]: false } } }, NOW).get('steam:1')).toEqual({ on: true, from: 'collection', collection: 'Installed' })
  })
  it('leaves tools out of "all games", because they can stay open for days', () => {
    const tool = game('9', { kind: 'extra' })
    expect(automationFor({ id: A, all: true }, tool, [], undefined, NOW)).toEqual({ on: false })
    expect(automationFor({ id: A, all: true }, tool, [], { automations: { [A]: true } }, NOW)).toEqual({ on: true, from: 'own' })
  })
  it('is the same for many games at once', () => {
    const games = [game('1'), game('2', { installed: false })]
    expect([...automationChoices({ id: A }, games, collections, { 'steam:2': { automations: { [A]: true } } }, NOW)]).toEqual([['steam:1', { on: true, from: 'collection', collection: 'Installed' }], ['steam:2', { on: true, from: 'own' }]])
  })
})

describe('a line with arguments', () => {
  it('is taken apart at spaces, and quotation marks keep a part together', () => {
    expect(splitLine('  -a  "two words" x"y z"w "" ')).toEqual(['-a', 'two words', 'xy zw', ''])
    expect(splitLine('say """hi"" there"')).toEqual(['say', '"hi" there'])
    expect(splitLine('C:\\a\\ "C:\\b c\\"')).toEqual(['C:\\a\\', 'C:\\b c\\'])
    expect(splitLine('')).toEqual([])
    expect(splitLine('"open')).toBeUndefined()
  })
  it('comes back the same', () => {
    for (const args of [['a', 'b c', '', '"', '""', 'a"b', '"a b"', ' ', '\\"', '%TITLE%'], [], ['']]) expect(splitLine(joinLine(args))).toEqual(args)
  })
  it('gets what a game has, and each part stays one', () => {
    expect(fillPlaceholders(['%TITLE%', '-d=%FOLDER%', '%STORE%', '%PATH%'], { '%TITLE%': 'Two "words" %FOLDER%', '%FOLDER%': 'D:\\x y', '%STORE%': 'gog' })).toEqual(['Two "words" %FOLDER%', '-d=D:\\x y', 'gog', '%PATH%'])
  })
})

it('says in words why a step did not work', () => {
  expect([sayWhy({ result: 'failed', code: 3 }), sayWhy({ result: 'failed' }), sayWhy({ result: 'late', why: 'Still open.' }), sayWhy({ result: 'left', why: 'Gone.' })]).toEqual(['It ended with code 3.', 'It did not work.', 'It took longer than its time limit. Still open.', 'Gone.'])
})
