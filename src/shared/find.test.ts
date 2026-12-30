import { expect, it } from 'vitest'
import { correct, rankTitles, searchTitles, spellOut, tellingWord } from './find'
import { KNOWN_TITLES } from './known-titles'

const first = (typed: string, titles: readonly string[] = KNOWN_TITLES) => rankTitles(typed, titles.map((title) => ({ title })))[0]?.item.title

it.each([
  ['eldin ring', 'ELDEN RING'], ['bauldurs gate', "Baldur's Gate 3"], ['cyberpnuk', 'Cyberpunk 2077'], ['stardew vally', 'Stardew Valley'], ['witcher wild hunt 3', 'The Witcher 3: Wild Hunt'],
  ['gta 5', 'Grand Theft Auto V'], ['gta5', 'Grand Theft Auto V'], ['re4', 'Resident Evil 4'], ['cod black ops', 'Call of Duty: Black Ops 6'], ['rdr2', 'Red Dead Redemption 2'], ['red dead 2', 'Red Dead Redemption 2'],
  ['hades 2', 'Hades II'], ['hades', 'Hades'], ['dark souls 3', 'Dark Souls III'], ['god of war ragnarok', 'God of War Ragnarök'], ['ratchet and clank', 'Ratchet & Clank: Rift Apart'], ['stalker 2', 'S.T.A.L.K.E.R. 2: Heart of Chornobyl'],
  ['tlou', 'The Last of Us Part I'], ['holow nite silksong', 'Hollow Knight: Silksong'], ['l4d2', 'Left 4 Dead 2'], ['witcher 3 goty', 'The Witcher 3: Wild Hunt'], ['star dew valley', 'Stardew Valley'], ['bg3', "Baldur's Gate 3"]
])('finds %s', (typed, title) => expect(first(typed)).toBe(title))

it('puts the same name first, then what starts with it, and extra content last', () => {
  const titles = ['Resident Evil 0 Costume Pack 4', 'Resident Evil 4 - Separate Ways', 'Resident Evil 4 Gold Edition', 'Resident Evil 4', 'Resident Evil 5', 'Evil West']
  const order = rankTitles('resident evil 4', titles.map((title) => ({ title }))).map(({ item }) => item.title)
  expect(order.slice(0, 3)).toEqual(['Resident Evil 4', 'Resident Evil 4 Gold Edition', 'Resident Evil 4 - Separate Ways'])
  expect(order).not.toContain('Evil West')
  expect(order.indexOf('Resident Evil 5') === -1 || order.indexOf('Resident Evil 5') > 2).toBe(true)
})

it('does not find what has nothing to do with it', () => {
  expect(rankTitles('gta 5', [{ title: 'The Bogtavern' }, { title: 'Seiga Kaku uses her amazing Taoist arts' }])).toEqual([])
  expect(rankTitles('quiet harbour', [{ title: 'Quarter to Three' }])).toEqual([])
  expect(rankTitles('  ', [{ title: 'Hades' }])).toEqual([])
})

it('puts typing errors right with the words of a known title, and leaves the rest alone', () => {
  expect([correct('eldin ring', KNOWN_TITLES), correct('bauldurs gate', KNOWN_TITLES), correct('witcher wild hunt 3', KNOWN_TITLES)]).toEqual(['ELDEN RING', "Baldur's Gate", 'Witcher 3 Wild Hunt'])
  expect([correct('hades', KNOWN_TITLES), correct('a game nobody knows', KNOWN_TITLES)]).toEqual([undefined, undefined])
  expect([spellOut('gta 5'), spellOut('re4'), spellOut('me'), spellOut('Hades')]).toEqual(['grand theft auto 5', 'resident evil 4', 'me', 'Hades'])
  expect(tellingWord('witcher 3 edition')).toBe('witcher')
})

it('narrows a list down by what fits as typed, and guesses only when nothing does', () => {
  const list = ['Hades', 'Hades II', 'Shades of Night'].map((title) => ({ title }))
  expect(searchTitles('hades', list)).toHaveLength(3)
  expect(searchTitles('haeds', list).map(({ title }) => title)).toEqual(['Hades', 'Hades II'])
  expect(searchTitles('', list)).toBe(list)
})
