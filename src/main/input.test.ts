import { describe, expect, it } from 'vitest'
import { DEFAULT_OVERLAY, layoutOf } from '../shared/overlay'
import { describeError } from './errors'
import { InvalidInput, readAction, readCollection, readCollectionName, readDealLink, readDealQuery, readGameAnswer, readGameNumbers, readIfChanged, readNexusChange, readNexusQuery, readPluginsChange, readSlug, readLeftoverId, readLeftoverIds, readModChange, readModId, readModLink, readModName, readModPlace, readWishChange, readGameId, readGameIds, readOverlayLook, readProgram, readSettingsPatch, readSteamApiKey, readStore, readUserDataChange } from './input'
import { NO_FILTERS } from '../shared/nexus'

const QUERY = { ...NO_FILTERS, from: 'all', sort: 'likes', page: 0 }

describe('input from the interface', () => {
  it('accepts and tidies valid values', () => {
    expect([readProgram("Baldur's Gate (x64).exe"), readGameAnswer('undo')]).toEqual(["Baldur's Gate (x64).exe", 'undo'])
    expect(readStore('epic')).toBe('epic')
    expect(readLeftoverIds(['0123456789abcdef0123', '0123456789abcdef0123'])).toEqual(['0123456789abcdef0123'])
    expect(readGameId('steam:570')).toBe('steam:570')
    expect([readModPlace('other'), readModName(' Better   Map '), readIfChanged(undefined), readIfChanged('keep')]).toEqual(['other', 'Better Map', undefined, 'keep'])
    expect(readModChange({ do: 'order', ids: ['0123456789ab'] })).toEqual({ do: 'order', ids: ['0123456789ab'] })
    expect(readModChange({ do: 'saveSet', name: 'Mine' })).toEqual({ do: 'saveSet', name: 'Mine' })
    expect(readNexusQuery({ ...QUERY, search: '  a\n b ', tags: ['x', 'x'], period: { of: 'added', days: 7 }, size: { max: 5 }, downloads: undefined })).toEqual({ ...QUERY, search: 'a b', tags: ['x'], period: { of: 'added', days: 7 }, size: { max: 5 } })
    expect(readModChange({ do: 'notes', id: '0123456789ab', text: ' a\r\nb\u0007 ' })).toEqual({ do: 'notes', id: '0123456789ab', text: 'a\nb' })
    expect(readModLink({ to: 'item', item: '123' })).toEqual({ to: 'item', item: '123' })
    expect(readAction('openFolder')).toBe('openFolder')
    expect(readCollectionName('  Co-op ')).toBe('Co-op')
    expect(readUserDataChange({ noFocus: true })).toEqual({ noFocus: true })
    expect(readUserDataChange({ favourite: false, finished: true, addToCollections: [' RPG '] })).toEqual({ favourite: false, finished: true, addToCollections: ['RPG'] })
    expect(readGameIds(['steam:1', 'epic:2', 'steam:1'])).toEqual(['steam:1', 'epic:2'])
    expect(readGameIds(Array.from({ length: 5000 }, (_, i) => `steam:${i}`))).toHaveLength(5000)
    expect(readCollection({ name: ' RPG ', automatic: { match: 'all', rules: [{ field: 'genre', anyOf: ['RPG'] }] } })).toEqual({
      name: 'RPG', automatic: { match: 'all', rules: [{ field: 'genre', anyOf: ['RPG'] }] }
    })
    expect(readCollection({ name: 'Mine', hdr: true })).toEqual({ name: 'Mine', hdr: true })
    expect(readSettingsPatch({ market: 'se', language: 'sv-SE' })).toEqual({ market: 'SE', language: 'sv-se' })
    expect(readSettingsPatch({ hdrOffAfter: false })).toEqual({ hdrOffAfter: false })
    expect(readSettingsPatch({ gameLengths: false })).toEqual({ gameLengths: false })
    expect(readSettingsPatch({ animatedArt: true, focusMode: true, focusShortcut: '', focusApps: [{ file: 'discord.exe', name: 'Discord' }] })).toEqual({ animatedArt: true, focusMode: true, focusShortcut: '', focusApps: [{ file: 'discord.exe', name: 'Discord' }] })
    expect(readCollection({ name: 'Short', automatic: { match: 'all', rules: [{ field: 'length', is: 'short' }] } }).automatic?.rules).toEqual([{ field: 'length', is: 'short' }])
    expect(readSettingsPatch({ startInTray: false, closeToTray: false, minimiseToTray: true })).toEqual({ startInTray: false, closeToTray: false, minimiseToTray: true })
    expect(readSettingsPatch({ gamePassCatalogue: false })).toEqual({ gamePassCatalogue: false })
    expect(readSettingsPatch({ controller: false })).toEqual({ controller: false })
    expect(readSettingsPatch({ countPlaytime: false })).toEqual({ countPlaytime: false })
    expect(readSettingsPatch({ overlayLayout: 'a-1' })).toEqual({ overlayLayout: 'a-1' })
    expect(readOverlayLook(DEFAULT_OVERLAY)).toEqual(layoutOf(DEFAULT_OVERLAY))
    expect(readSettingsPatch({ theme: 'system', accent: 'own' })).toEqual({ theme: 'system', accent: 'own' })
    expect(readSettingsPatch({ coverEffect: 'off' })).toEqual({ coverEffect: 'off' })
    expect(readUserDataChange({ hdr: true })).toEqual({ hdr: true })
    expect(readUserDataChange({ automations: { aaaaaaaaaaaa: true, bbbbbbbbbbbb: null } })).toEqual({ automations: { aaaaaaaaaaaa: true, bbbbbbbbbbbb: null } })
    expect(readCollection({ name: 'x', automations: ['aaaaaaaaaaaa', 'aaaaaaaaaaaa'] })).toEqual({ name: 'x', automations: ['aaaaaaaaaaaa'] })
    expect(readUserDataChange({ hdr: null, excludeFrom: [' RPG '], includeIn: ['Next'] })).toEqual({ hdr: null, excludeFrom: ['RPG'], includeIn: ['Next'] })
    expect([true, false, null].map((isGame) => readUserDataChange({ isGame }))).toEqual([{ isGame: true }, { isGame: false }, { isGame: null }])
    expect(readSteamApiKey(` ${'aB'.repeat(16)} `)).toBe('aB'.repeat(16))
  })

  it('accepts the region and currency for prices', () => {
    expect(readSettingsPatch({ deals: { market: 'SE', currency: 'EUR' } })).toEqual({ deals: { market: 'SE', currency: 'EUR' } })
    expect([{ pass: { gameId: '1', title: 'A', note: 'x' } }, { unpass: 'steam:1' }].map(readWishChange)).toEqual([{ pass: { gameId: '1', title: 'A' } }, { unpass: 'steam:1' }])
    expect(['7', undefined].map((appId) => readDealLink({ to: 'history', title: 'A'.repeat(150), appId }))).toEqual([{ to: 'history', title: 'A'.repeat(120), appId: '7' }, { to: 'history', title: 'A'.repeat(120) }])
    expect(readSettingsPatch({ deals: {} })).toEqual({ deals: {} })
  })

  it('accepts what the Deals page asks', () => {
    const query = { title: ' witcher ', shopId: '25', minDiscount: 75, topPrice: 10, sort: 'discount', page: 1 }
    expect(readDealQuery(query)).toEqual({ ...query, title: 'witcher' })
    expect(readDealQuery({ title: '', minDiscount: 0, topPrice: 0, sort: 'best', page: 0 })).toEqual({ title: '', minDiscount: 0, topPrice: 0, sort: 'best', page: 0 })
    expect(readGameNumbers({ steamAppId: '570' })).toEqual({ steamAppId: '570' })
    expect([{ to: 'deal', id: 'aB3+/'.repeat(8) + '=' }, { to: 'giveaway', page: 'a-game' }, { to: 'cheapshark' }].map(readDealLink)).toHaveLength(3)
    expect(readDealLink({ to: 'deal', id: 'aB3+/'.repeat(8), appId: '570' })).toEqual({ to: 'deal', id: 'aB3+/'.repeat(8), appId: '570' })
    expect(readWishChange({ add: { gameId: '1', title: 'A', steamAppId: '570', pictureUrl: 'http://x.example/a.jpg', note: 'x' } })).toEqual({ add: { gameId: '1', title: 'A', steamAppId: '570' } })
    expect([{ remove: 'steam:570' }, { target: null, of: 'game:1' }, { target: { cents: 999, market: 'SE' }, of: 'game:1' }].map(readWishChange)).toEqual([{ remove: 'steam:570' }, { target: null, of: 'game:1' }, { target: { cents: 999, market: 'SE' }, of: 'game:1' }])
  })

  it.each<[string, () => unknown]>([
    ['deal query', () => readDealQuery({ title: '', minDiscount: 10, topPrice: 0, sort: 'best', page: 0 })],
    ['currency without a rate', () => readSettingsPatch({ deals: { currency: 'XYZ' } })],
    ['region of prices', () => readSettingsPatch({ deals: { market: 'Sweden' } })],
    ['unknown choice for prices', () => readSettingsPatch({ deals: { key: 'x' } })],
    ['price history that is gone', () => readSettingsPatch({ deals: { keepPrices: false } })],
    ['history without a title', () => readDealLink({ to: 'history', appId: '7' })],
    ['history of an address', () => readDealLink({ to: 'history', title: 'A', appId: '7/../x' })],
    ['deal order', () => readDealQuery({ title: '', minDiscount: 0, topPrice: 0, sort: 'constructor', page: 0 })],
    ['deal page', () => readDealQuery({ title: '', minDiscount: 0, topPrice: 0, sort: 'best', page: 50 })],
    ['deal address', () => readDealLink({ to: 'deal', id: 'https://evil.example/' })],
    ['Steam number of a deal', () => readDealLink({ to: 'deal', id: 'aB3+/'.repeat(8), appId: '570//-dev' })],
    ['address instead of a place', () => readDealLink({ to: 'https://evil.example/' })],
    ['game without a number', () => readGameNumbers({})],
    ['path in place of a leftover', () => readLeftoverId('D:\\Games')],
    ['path among leftovers', () => readLeftoverIds(['0123456789abcdef0123', '..\\..\\0123456789abcd'])],
    ['no leftovers', () => readLeftoverIds([])],
    ['wish without a title', () => readWishChange({ add: { gameId: '1', title: '' } })],
    ['price below nothing', () => readWishChange({ target: { cents: -1 }, of: 'game:1' })],
    ['wish of no game', () => readWishChange({ remove: 'epic:x' })],
    ['store', () => readStore('itch')],
    ['inherited name as a store', () => readStore('constructor')],
    ['game id', () => readGameId('__proto__')],
    ['game id object', () => readGameId({ toString: () => 'steam:570' })],
    ['action', () => readAction('delete')],
    ['blank collection', () => readCollectionName('  ')],
    ['unknown field', () => readUserDataChange({ finished: true, title: 'x' })],
    ['wrong type', () => readUserDataChange({ hidden: 'yes' })],
    ['missing change', () => readUserDataChange(null)],
    ['empty change', () => readUserDataChange({})],
    ['list of names', () => readUserDataChange({ addToCollections: 'RPG' })],
    ['name in a list', () => readUserDataChange({ removeFromCollections: [''] })],
    ['empty selection', () => readGameIds([])],
    ['one bad id among many', () => readGameIds(['steam:1', 'itch:2'])],
    ['selection above 5,000', () => readGameIds(Array(5001).fill('steam:1'))],
    ['collection field', () => readCollection({ name: 'x', games: [] })],
    ['collection option', () => readCollection({ name: 'x', hdr: 'yes' })],
    ['automation of a collection', () => readCollection({ name: 'x', automations: ['../x'] })],
    ['automation of a game', () => readUserDataChange({ automations: { x: true } })],
    ['switch of an automation', () => readUserDataChange({ automations: { aaaaaaaaaaaa: 'on' } })],
    ['empty list of automations', () => readUserDataChange({ automations: {} })],
    ['collection list', () => readCollection([])],
    ['rule', () => readCollection({ name: 'x', automatic: { match: 'all', rules: [{ field: 'installed', is: 1 }] } })],
    ['number of rules', () => readCollection({ name: 'x', automatic: { match: 'all', rules: Array(21).fill({ field: 'installed', is: true }) } })],
    ['market', () => readSettingsPatch({ market: 'US&x=1' })],
    ['playtime switch', () => readSettingsPatch({ countPlaytime: 1 })],
    ['tray switch', () => readSettingsPatch({ closeToTray: 'no' })],
    ['HDR switch', () => readSettingsPatch({ hdrOffAfter: 'yes' })],
    ['length switch', () => readSettingsPatch({ gameLengths: 1 })],
    ['length rule', () => readCollection({ name: 'x', automatic: { match: 'all', rules: [{ field: 'length', is: 'tiny' }] } })],
    ['theme', () => readSettingsPatch({ theme: 'sepia' })],
    ['inherited name as a theme', () => readSettingsPatch({ theme: 'constructor' })],
    ['accent', () => readSettingsPatch({ accent: '#ff0000' })],
    ['cover animation', () => readSettingsPatch({ coverEffect: 'constructor' })],
    ['setting that is gone', () => readSettingsPatch({ hdrOnPlay: true })],
    ['HDR choice', () => readUserDataChange({ hdr: 'sometimes' })],
    ['word on whether it is a game', () => readUserDataChange({ isGame: 'yes' })],
    ['layout among good ones', () => readSettingsPatch({ overlayLayouts: [{ id: 'a', name: 'A', config: layoutOf(DEFAULT_OVERLAY) }, { id: 'b', name: 'B', config: {} }] })],
    ['list of layouts', () => readSettingsPatch({ overlayLayouts: {} })],
    ['layout in use', () => readSettingsPatch({ overlayLayout: 'no/id' })],
    ['look for the preview', () => readOverlayLook({ ...layoutOf(DEFAULT_OVERLAY), spot: 'moon' })],
    ['missing look for the preview', () => readOverlayLook(undefined)],
    ['program with a folder', () => readProgram('..\\Global.exe')],
    ['program that is another file', () => readProgram('Global')],
    ['program that is a device', () => readProgram('con.exe')],
    ['answer for a game', () => readGameAnswer('delete')],
    ['mod', () => readModId('..\\mods')],
    ['place for a mod', () => readModPlace('C:\\Windows')],
    ['name of a mod', () => readModName('  ')],
    ['change of mods', () => readModChange({ do: 'format' })],
    ['change of mods without an id', () => readModChange({ do: 'remove' })],
    ['order of mods', () => readModChange({ do: 'order', ids: ['../x'] })],
    ['several mods with a wrong one', () => readModChange({ do: 'switch', ids: ['0123456789ab', '..'], on: true })],
    ['colour', () => readModChange({ do: 'editCategory', name: 'x', colour: 'url(x)' })],
    ['long note', () => readModChange({ do: 'notes', id: '0123456789ab', text: 'x'.repeat(2001) })],
    ['found mod', () => readModChange({ do: 'found', id: '0123456789ab', how: 'format' })],
    ['plugin with a path', () => readPluginsChange({ do: 'save', at: 'none', plugins: [{ name: '..\\x.esp', on: true }] })],
    ['list of plugins', () => readPluginsChange({ do: 'save', at: 'C:', plugins: [] })],
    ['search', () => readNexusQuery({ ...QUERY, sort: 'constructor' })],
    ['size', () => readNexusQuery({ ...QUERY, size: { min: -1 } })],
    ['tags', () => readNexusQuery({ ...QUERY, tags: [{ value: 1 }] })],
    ['queue', () => readNexusChange({ do: 'queue', gameId: 'steam:1', items: [{ modId: '1', name: 'x' }] })],
    ['collection', () => readSlug('../x')],
    ['answer about changed files', () => readIfChanged('yes')],
    ['page about mods', () => readModLink({ to: 'https://example.com' })],
    ['item of the Workshop', () => readModLink({ to: 'item', item: '1/../2' })],
    ['key', () => readSteamApiKey('short')]
  ])('rejects a bad %s', (_name, read) => {
    expect(read).toThrow(InvalidInput)
  })
})

describe('error text', () => {
  it('keeps the message but not secrets', () => {
    expect(describeError(new Error('Steam answered 503'))).toBe('Steam answered 503')
    const text = describeError(
      new Error(`GET https://api.test/x?key=abc failed for 76561190000000000 a@b.test access_token=eyJshort Bearer xyz ${'f'.repeat(40)}`)
    )
    expect(text).not.toMatch(/abc|76561190000000000|a@b|eyJshort|xyz|ffff/)
    expect(describeError({ secret: 1 })).toBe('Unknown error.')
  })
})
