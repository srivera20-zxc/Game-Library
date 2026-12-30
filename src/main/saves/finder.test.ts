import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Game } from '../../shared/types'
import { makeFiles } from '../providers/testing'
import { findPlaces, indexHomes } from './finder'
import { fromPortable, portable, type Homes } from './homes'
import { readPlaceChoice, readSavesChange, readSavesLink, readTypedPath } from './input'

async function find(files: string[], game: Partial<Game>, expected = false) {
  const root = await realpath(await makeFiles(Object.fromEntries(['home/Documents/x', 'home/Saved Games/x', 'home/Local/x', 'home/Low/x', 'home/Roaming/x', 'Steam/x', ...files].map((path) => [path, path.endsWith('app.info') ? 'Maker\r\nBoat Two\r\n' : path.endsWith('.info') ? '{"clientId":"1234567890"}' : '']))))
  const homes: Homes = { Documents: join(root, 'home/Documents'), 'Saved Games': join(root, 'home/Saved Games'), LocalLow: join(root, 'home/Low'), LocalAppData: join(root, 'home/Local'), AppData: join(root, 'home/Roaming') }
  const one: Game = { id: 'steam:10', store: 'steam', storeGameId: '10', title: 'Boat Game', access: 'owned', installed: true, installPath: join(root, 'lib/BoatFolder'), ...game }
  return (await findPlaces(one, { homes, steamRoot: join(root, 'Steam'), ubisoftRoot: join(root, 'Ubi') }, await indexHomes(homes), expected)).map(({ key, from, is }) => (is === 'registry' ? key : `${from} ${key}`))
}

it('finds saves by what the stores, the engine and the names say', async () => {
  expect(await find(['Steam/userdata/7/10/remote/a', 'Steam/userdata/8/10/remote/a', 'Steam/userdata/7/config/localconfig.vdf', 'Steam/userdata/7/11/remote/a'], {})).toEqual(['steam Steam Cloud', 'steam Steam Cloud 2'])
  expect(await find(['lib/BoatFolder/BoatProject/Content/Paks/x', 'home/Local/BoatProject/Saved/SaveGames/a', 'home/Local/BoatProject/Saved/Logs/x'], {})).toEqual(['engine %LocalAppData%\\BoatProject\\Saved\\SaveGames'])
  expect(await find(['lib/BoatFolder/Boat_Data/app.info', 'home/Low/Maker/Boat Two/a'], {})).toEqual(['engine %LocalLow%\\Maker\\Boat Two', 'HKCU\\Software\\Maker\\Boat Two'])
  expect(await find(['home/Documents/My Games/Boat Game/a', 'home/Roaming/Maker/BoatFolder/a', 'home/Local/Boatyard/a', 'lib/BoatFolder/x'], {})).toEqual(['name %Documents%\\My Games\\Boat Game', 'name %AppData%\\Maker\\BoatFolder'])
  expect(await find(['lib/BoatFolder/data/Saves/a', 'lib/BoatFolder/bin/x'], {})).toEqual(['game %Game%\\data\\Saves'])
  expect(await find(['home/Roaming/EldenRing/1/a'], { title: 'ELDEN RING™', store: 'other', id: 'other:x' })).toEqual(['known %AppData%\\EldenRing'])
  expect(await find(['lib/BoatFolder/goggame-5.info', 'home/Local/GOG.com/Galaxy/Applications/1234567890/Storage/a'], { store: 'gog', storeGameId: '5' })).toEqual(['gog GOG Galaxy'])
  expect(await find(['Ubi/savegames/user/55/a'], { store: 'ubisoft', launch: { ubisoftId: '55' } })).toEqual(['ubisoft Ubisoft Connect'])
  expect(await find(['home/Local/Packages/Maker.Boat_abcdefghjkmnp/SystemAppData/wgs/a'], { store: 'xbox', launch: { packageFamilyName: 'Maker.Boat_abcdefghjkmnp' } })).toEqual(['xbox Xbox app'])
})

it('takes no folder of another program for one of a game', async () => {
  expect(await find(['home/Local/Discord/a', 'home/Local/Google/Boat Game/a', 'home/Local/Packages/Boat Game/a'], { title: 'Discord' })).toEqual([])
  expect(await find(['home/Roaming/War/a'], { title: 'War', installPath: 'C:\\none' })).toEqual([])
})

it('knows where the saves of a game will be before it was opened', async () => {
  expect(await find([], { storeGameId: '1245620' })).toEqual([])
  expect(await find([], { storeGameId: '1245620' }, true)).toEqual(['known %AppData%\\EldenRing'])
})

it('writes a place without the name of the user', () => {
  const homes: Homes = { Documents: 'D:\\OneDrive\\Documents', AppData: 'C:\\Users\\me\\AppData\\Roaming', UserProfile: 'C:\\Users\\me' }
  expect(portable('D:\\OneDrive\\Documents\\Boat', homes)).toBe('%Documents%\\Boat')
  expect(portable('C:\\Users\\me\\Boat', homes)).toBe('%UserProfile%\\Boat')
  expect(fromPortable('%AppData%\\Boat', homes)).toBe('C:\\Users\\me\\AppData\\Roaming\\Boat')
  expect(fromPortable('%LocalLow%\\Boat', homes)).toBeUndefined()
})

it('checks what the page sends', () => {
  for (const to of [0, 1, 7, 20, 1000]) expect(readSavesChange({ do: 'keep', to })).toEqual({ do: 'keep', to })
  expect(readSavesChange({ do: 'note', backup: 'aaaaaaaaaaaa', note: '  the \n boss ' })).toEqual({ do: 'note', backup: 'aaaaaaaaaaaa', note: 'the boss' })
  expect(readSavesChange({ do: 'note', backup: 'aaaaaaaaaaaa', note: ' ' })).toEqual({ do: 'note', backup: 'aaaaaaaaaaaa' })
  expect([readPlaceChoice('file'), readPlaceChoice({ path: 'x' }), readTypedPath(undefined)]).toEqual(['file', { path: 'x' }, undefined])
  for (const bad of ['folders', null, undefined, { path: 7 }, { path: 'x', is: 'file' }, { path: 'x'.repeat(20_000) }]) expect(() => readPlaceChoice(bad)).toThrow()
  expect(readSavesChange({ do: 'ignore', patterns: [' *.bak ', '*.bak', ''] })).toEqual({ do: 'ignore', patterns: ['*.bak'] })
  expect(readSavesLink({ to: 'place', id: 'gog:1', place: 'aaaaaaaaaaaa' })).toMatchObject({ to: 'place' })
  for (const bad of [{ do: 'keep', to: 1001 }, { do: 'keep', to: -1 }, { do: 'keep', to: 1.5 }, { do: 'keep', to: '7' }, { do: 'note', backup: '..', note: 'x' }, { do: 'note', backup: 'aaaaaaaaaaaa', note: 'x'.repeat(201) }, { do: 'ignore', patterns: ['*'] }, { do: 'game', id: 'x', on: true }, { do: 'place', id: 'gog:1', place: 'C:\\x', on: true }, { do: 'on' }, { do: 'folder', path: 'C:\\' }, null]) expect(() => readSavesChange(bad)).toThrow()
  expect(() => readSavesLink({ to: 'place', id: 'gog:1', place: '..' })).toThrow()
})
