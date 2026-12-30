import { expect, it } from 'vitest'
import type { Backup, SaveGame, SavePlace, SavesState } from '../../shared/saves'
import { ALL_BACKUPS, byDay, figuresOf, formatBytes, isEmpty, lossOf, patternsOf, readKeep, rowsOf, showBackups, showRows, standingText, usableIds } from './saves'

const NOW = new Date(2026, 11, 30, 15).getTime()
const HOUR = 3_600_000
const place = (more: Partial<SavePlace> = {}): SavePlace => ({ id: 'a', label: 'Saves', path: 'C:\\x', is: 'folder', from: 'name', on: true, files: 2, bytes: 5000, ...more })
const game = (id: string, more: Partial<SaveGame> = {}): SaveGame => ({ id, title: id, installed: true, on: true, places: [place()], ...more })
const backup = (gameId: string, hoursAgo: number, more: Partial<Backup> = {}): Backup => ({ id: `${gameId}${hoursAgo}`, gameId, title: gameId, at: NOW - hoursAgo * HOUR, kind: 'auto', bytes: 100, ...more })
const state = (games: SaveGame[], backups: Backup[]): SavesState => ({ seen: true, on: true, keep: 10, limitGb: 10, emulated: true, ignore: [], folder: { path: 'C:\\b', usual: true, standing: 'ready' }, games, backups, bytes: 0 })

it('says what each game needs, the urgent ones first', () => {
  const rows = rowsOf(state([
    game('Fine'), game('New'), game('Off', { on: false }), game('Later', { changed: true }), game('Broken', { failed: 'The drive is full.' }), game('Empty', { places: [] }), game('Online', { places: [], online: true }),
    game('Damaged'), game('Big', { places: [place({ on: false, problem: 'large' })] }), game('Lost', { places: [place({ from: 'own', files: 0, problem: 'missing' })] })
  ], [backup('Fine', 2), backup('Fine', 30), backup('Later', 30), backup('Damaged', 3, { damaged: 'x' }), backup('Gone', 100)]))
  const text = Object.fromEntries(rows.map((row) => [row.game.title, standingText(row, NOW)]))
  expect(text).toEqual({
    Fine: 'Backed up today, 13:00', New: 'Not backed up yet', Off: 'Backups are off', Later: 'Changed since the backup yesterday, 09:00', Broken: 'The drive is full.', Empty: 'No saves found', Online: 'Online game, nothing to back up',
    Damaged: 'Not backed up yet', Big: 'No saves found', Lost: 'Not there now', Gone: 'Backed up 4 days ago, 11:00'
  })
  expect(showRows(rows.filter((row) => !isEmpty(row)), 'all', 'attention', '').map((row) => row.game.title)).toEqual(['Broken', 'Lost', 'Damaged', 'New', 'Later', 'Fine', 'Gone', 'Off'])
  expect(showRows(rows, 'waiting', 'name', '').map((row) => row.game.title)).toEqual(['Damaged', 'Later', 'New'])
  expect(figuresOf(rows, state([], [backup('Fine', 2)]))).toMatchObject({ games: 8, saved: 3, attention: 2, last: NOW - 2 * HOUR })
})

it('takes only games that are on and have saves for all', () => {
  expect(usableIds(state([game('a'), game('b', { on: false }), game('c', { places: [place({ on: false })] })], []))).toEqual(['a'])
})

it('finds backups by game, kind and note', () => {
  const all = [backup('a', 1, { kind: 'hand', note: 'Before the BOSS', bytes: 5 }), backup('a', 20), backup('b', 2, { bytes: 900 })]
  expect(showBackups(all, ALL_BACKUPS, 'newest', 'boss')).toEqual([all[0]])
  expect(showBackups(all, { gameId: 'a', kind: 'auto' }, 'newest', '')).toEqual([all[1]])
  expect(showBackups(all, ALL_BACKUPS, 'largest', '')[0]).toBe(all[2])
  expect(byDay(showBackups(all, ALL_BACKUPS, 'newest', ''), NOW).map(([day, list]) => [day, list.length])).toEqual([['Today', 2], ['Yesterday', 1]])
})

it('takes any whole number of backups to keep, up to a thousand', () => {
  expect(['1', ' 7 ', '1000'].map(readKeep)).toEqual([1, 7, 1000])
  for (const wrong of ['', ' ', '0', '-3', '1001', '2.5', '1e3', 'ten', '1,000']) expect([wrong, readKeep(wrong)]).toEqual([wrong, undefined])
})

it('reads the files to leave out, and shows small sizes', () => {
  expect(patternsOf(' *.tmp,*.bak\n*.tmp, ')).toEqual(['*.tmp', '*.bak'])
  expect([0, 200, 5000, 3 * 1024 ** 2].map(formatBytes)).toEqual(['Empty', '1 KB', '5 KB', '3 MB'])
})

it('counts what a lower space limit deletes', () => {
  const GB = 1024 ** 3
  const one = (id: string, gameId: string, more: Partial<Backup> = {}): Backup => ({ id, gameId, title: gameId, at: 0, kind: 'auto', files: 1, bytes: GB, ...more })
  const now = { keep: 10, limitGb: 10, backups: [one('6', 'a'), one('5', 'b'), one('4', 'a'), one('3', 'b', { pinned: true }), one('2', 'b'), one('1', 'a')] }
  expect(lossOf(now, { limitGb: 0 })).toMatchObject({ backups: 0, isOver: false })
  expect(lossOf(now, { limitGb: 6 })).toMatchObject({ backups: 0, isOver: false })
  expect(lossOf(now, { limitGb: 5 })).toEqual({ backups: 1, games: 1, bytesLeft: 5 * GB, isOver: false })
  expect(lossOf(now, { limitGb: 4 })).toEqual({ backups: 2, games: 2, bytesLeft: 4 * GB, isOver: false })
  // Only the newest of each game and the pinned one are left.
  expect(lossOf(now, { limitGb: 2 })).toEqual({ backups: 3, games: 2, bytesLeft: 3 * GB, isOver: true })
})
