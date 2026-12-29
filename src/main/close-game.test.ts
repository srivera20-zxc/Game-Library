import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Game } from '../shared/types'
import { closeGame } from './close-game'
import type { Helper, Process } from './hdr/helper'

const game = { id: 'epic:a', store: 'epic', storeGameId: 'a', title: 'Copper', installed: true, installPath: 'D:\\Copper' } as Game
let programs: Process[]
const helpers = { open: 0 }
const openHelper = (): Helper => {
  helpers.open++
  return { displays: async () => [], setHdr: async () => undefined, processes: async () => programs, close: () => void helpers.open-- }
}
const findFiles = async () => ({ folders: ['d:\\copper\\'], programs: ['copper.exe'] })
const send = vi.fn(async (_how: 'ask' | 'end', pids: number[]) => pids.length)
const close = async (force = false, files = findFiles as () => Promise<{ folders: string[]; programs: string[] }>) => {
  const result = closeGame(game, force, { openHelper, send, findFiles: files })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(helpers.open).toBe(0)
  return result
}

beforeEach(() => {
  vi.useFakeTimers()
  send.mockClear()
  programs = [{ pid: 40, name: 'copper.exe', path: 'D:\\Copper\\bin\\copper.exe' }, { pid: 41, name: 'copper.exe', path: 'E:\\Other\\copper.exe' }, { pid: 42, name: 'copper.exe' }]
})
afterEach(() => vi.useRealTimers())

it('asks only the programs in the folder of the game, and waits until they have closed', async () => {
  setTimeout(() => (programs = programs.slice(1)), 3_000)
  expect(await close()).toEqual({ ok: true })
  expect(send.mock.calls).toEqual([['ask', [40]]])
})

it('says so when the game stays open, and ends it only when told to', async () => {
  expect(await close()).toMatchObject({ ok: false, error: expect.stringContaining('still open') })
  send.mockImplementationOnce(async () => ((programs = []), 1))
  expect(await close(true)).toEqual({ ok: true })
  expect(send.mock.calls.map(([how]) => how)).toEqual(['ask', 'end'])
})

it('touches nothing when the game has closed, or when it cannot tell which program it is', async () => {
  expect(await close(true, async () => ({ folders: [], programs: ['copper.exe'] }))).toMatchObject({ ok: false })
  programs = programs.slice(1)
  expect(await close(true)).toEqual({ ok: true })
  expect(send).not.toHaveBeenCalled()
})

it('says so when there is no window to ask, or the helper fails', async () => {
  send.mockResolvedValueOnce(0)
  expect(await close()).toMatchObject({ ok: false, error: expect.stringContaining('no window') })
  send.mockRejectedValueOnce(new Error('blocked'))
  expect(await close()).toMatchObject({ ok: false, error: expect.stringContaining('could not close') })
})
